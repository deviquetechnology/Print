const express = require('express');
const QRCode = require('qrcode');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { istDateString } = require('../utils/time');
const { requireAuth, requireRole, loadShop, requireNotSuspended, requireActiveSubscription } = require('../middleware/auth');
const { Job } = require('../models');
const storage = require('../services/storage');
const { deleteJobFiles } = require('../services/cleanup');
const { publicShop } = require('./auth');
const { env } = require('../config/env');
const { imageUpload, verifyMagic } = require('../middleware/upload');
const P = require('../services/jobPricing');
const { jobChanged } = require('../services/realtime');

const router = express.Router();
router.use(requireAuth, requireRole('shopkeeper'), loadShop);

router.get('/me', asyncHandler(async (req, res) => {
  await req.shop.populate('currentPlan', 'name durationDays');
  res.json({ user: req.user, shop: publicShop(req.shop) });
}));

router.put('/profile', requireNotSuspended, validate(S.shopProfile), asyncHandler(async (req, res) => {
  Object.assign(req.shop, req.body);
  await req.shop.save();
  res.json({ shop: publicShop(req.shop) });
}));

router.get('/qr', requireNotSuspended, asyncHandler(async (req, res) => {
  const url = `${env.publicWebUrl}/s/${req.shop.slug}`;
  const opts = { errorCorrectionLevel: 'H', margin: 2, width: 1024, color: { dark: '#0B3D91', light: '#FFFFFF' } };
  const dataUrl = await QRCode.toDataURL(url, opts);
  const svg = await QRCode.toString(url, { ...opts, type: 'svg' });
  res.json({ url, dataUrl, svg, shopName: req.shop.name });
}));

// ---- Pricing, UPI and default print settings (Shop Settings page) ----
const settingsView = (shop) => {
  const p = shop.pricing?.toObject ? shop.pricing.toObject() : (shop.pricing || {});
  return {
    pricing: { ...p, upiQr: p.upiQr?.publicId ? { url: p.upiQr.url } : null, configured: P.pricingConfigured(p) },
    printDefaults: P.effectivePrint(shop.printDefaults, null),
  };
};

router.get('/settings', asyncHandler(async (req, res) => res.json(settingsView(req.shop))));

router.put('/pricing', requireNotSuspended, validate(S.shopPricing), asyncHandler(async (req, res) => {
  const { rates, ...rest } = req.body;
  Object.entries(rest).forEach(([k, v]) => req.shop.set(`pricing.${k}`, v));
  if (rates) {
    Object.entries(rates).forEach(([size, row]) => Object.entries(row || {}).forEach(([k, v]) => req.shop.set(`pricing.rates.${size}.${k}`, Math.round(v * 100) / 100)));
  }
  if (req.shop.pricing.acceptUpi && !req.shop.pricing.upiId) throw new HttpError(400, 'Set Your Shop UPI Id Before Turning On Online Payment', 'NO_UPI');
  if (req.shop.pricing.acceptUpi && !P.pricingConfigured(req.shop.pricing)) throw new HttpError(400, 'Fill Your Rate Card Before Turning On Online Payment', 'NO_RATES');
  await req.shop.save();
  res.json(settingsView(req.shop));
}));

router.post('/pricing/upi-qr', requireNotSuspended, imageUpload.single('qr'), verifyMagic, asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Please Choose A QR Image');
  const meta = await storage.upload({ buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype, folder: `shop-qr/${req.shop._id}`, isPrivate: false });
  const old = req.shop.pricing?.upiQr?.publicId ? { ...req.shop.pricing.upiQr.toObject() } : null;
  req.shop.set('pricing.upiQr', {
    url: meta.url, publicId: meta.publicId, storageProvider: meta.storageProvider, filePath: meta.filePath,
    resourceType: meta.resourceType, deliveryType: meta.deliveryType,
  });
  await req.shop.save();
  if (old) storage.destroy({ resourceType: 'image', deliveryType: 'upload', ...old }).catch(() => {});
  res.json(settingsView(req.shop));
}));

router.delete('/pricing/upi-qr', requireNotSuspended, asyncHandler(async (req, res) => {
  const old = req.shop.pricing?.upiQr?.publicId ? { ...req.shop.pricing.upiQr.toObject() } : null;
  req.shop.set('pricing.upiQr', undefined);
  await req.shop.save();
  if (old) storage.destroy({ resourceType: 'image', deliveryType: 'upload', ...old }).catch(() => {});
  res.json(settingsView(req.shop));
}));

router.put('/print-defaults', requireNotSuspended, validate(S.printSettings.partial()), asyncHandler(async (req, res) => {
  Object.entries(req.body).forEach(([k, v]) => req.shop.set(`printDefaults.${k}`, v));
  await req.shop.save();
  res.json(settingsView(req.shop));
}));

// ---- everything below needs an active subscription ----
router.use(requireNotSuspended, requireActiveSubscription);

const jobView = (j, shop) => {
  const o = j.toJSON ? j.toJSON() : j;
  delete o.accessKey;
  delete o.purgeAt;
  o.downloadable = !o.filesDeleted && new Date(o.expiresAt) > new Date() && !['expired', 'deleted'].includes(o.status);
  if (!o.downloadable && o.status !== 'deleted' && o.status !== 'expired' && new Date(o.expiresAt) <= new Date()) o.status = 'expired';
  o.files = (o.files || []).map((f) => ({
    _id: f._id, originalName: f.originalName, mimeType: f.mimeType, size: f.size, format: f.format, options: f.options,
    totalPages: f.totalPages ?? null, pagesEstimated: !!f.pagesEstimated, pages: f.pages ?? null, price: f.price ?? null,
    printSettings: f.printSettings || {}, // override only
    print: P.effectivePrint(shop?.printDefaults, f.printSettings), // what will actually be used
  }));
  const pay = o.payment || {};
  o.payment = { status: pay.status || 'none', utr: pay.utr || null, hasScreenshot: !!pay.screenshot?.publicId, claimedAt: pay.claimedAt, verifiedAt: pay.verifiedAt };
  return o;
};

router.get('/stats', asyncHandler(async (req, res) => {
  const today = istDateString();
  const [todayCount, pending, money] = await Promise.all([
    Job.countDocuments({ shop: req.shop._id, tokenDate: today }),
    Job.countDocuments({ shop: req.shop._id, status: 'pending', expiresAt: { $gt: new Date() } }),
    Job.aggregate([
      { $match: { shop: req.shop._id, tokenDate: today, status: { $ne: 'deleted' }, amount: { $gt: 0 } } },
      { $group: { _id: { $eq: ['$payment.status', 'verified'] }, total: { $sum: '$amount' } } },
    ]),
  ]);
  const sum = (v) => Math.round((money.find((m) => m._id === v)?.total || 0) * 100) / 100;
  // earningsToday = payments the shop verified today (by token date); dueToday = priced but not verified yet
  res.json({ today: todayCount, pending, earningsToday: sum(true), dueToday: sum(false), pricingOn: P.pricingConfigured(req.shop.pricing) });
}));

router.get('/jobs', asyncHandler(async (req, res) => {
  const filter = { shop: req.shop._id, status: { $ne: 'deleted' } };
  const view = String(req.query.view || 'active');
  const now = new Date();
  if (view === 'active') {
    filter.status = { $in: ['pending', 'printed'] };
    filter.expiresAt = { $gt: now };
  } else if (['pending', 'printed', 'done'].includes(view)) {
    filter.status = view;
    filter.expiresAt = { $gt: now };
  } else if (view === 'expired') {
    filter.$or = [{ status: 'expired' }, { expiresAt: { $lte: now } }];
  }
  if (req.query.since) {
    const d = new Date(String(req.query.since));
    if (!Number.isNaN(d.getTime())) filter.createdAt = { $gt: d };
  }
  const limit = Math.min(200, Number(req.query.limit) || 100);
  const jobs = await Job.find(filter).sort({ createdAt: -1 }).limit(limit);
  res.json({ jobs: jobs.map((j) => jobView(j, req.shop)), serverTime: now });
}));

async function getJob(req) {
  const job = await Job.findOne({ _id: req.params.id, shop: req.shop._id });
  if (!job || job.status === 'deleted') throw new HttpError(404, 'Job Not Found', 'NOT_FOUND');
  return job;
}

router.get('/jobs/:id', asyncHandler(async (req, res) => {
  res.json({ job: jobView(await getJob(req), req.shop) });
}));

router.patch('/jobs/:id/status', validate(S.z.object({ status: S.z.enum(['pending', 'printed', 'done']) })), asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.isDownloadable() && req.body.status !== 'done') throw new HttpError(410, 'Job Has Expired', 'EXPIRED');
  job.status = req.body.status;
  if (job.status === 'printed') job.printedAt = new Date();
  if (job.status === 'done') job.doneAt = new Date();
  await job.save();
  jobChanged(job, 'status'); // customer sees "Printed, collect now" instantly
  res.json({ job: jobView(job, req.shop) });
}));

// Shopkeeper edits one file's print options / formatting. Price is recalculated on the server.
router.patch('/jobs/:id/files/:fileId', validate(S.jobFileEdit), asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.isDownloadable()) throw new HttpError(410, 'Job Has Expired', 'EXPIRED');
  const file = job.files.id(req.params.fileId);
  if (!file) throw new HttpError(404, 'File Not Found', 'NOT_FOUND');
  const { options = {}, printSettings } = req.body;
  Object.entries(options).forEach(([k, v]) => { file.options[k] = v; });
  if (file.totalPages && !file.pagesEstimated && file.options.pageRange && P.pagesInRange(file.totalPages, file.options.pageRange) === 0) {
    throw new HttpError(400, `Page Range Is Outside The Document (${file.totalPages} Pages)`, 'BAD_OPTIONS');
  }
  if (printSettings) Object.entries(printSettings).forEach(([k, v]) => { file.printSettings[k] = v === undefined ? null : v; });
  const before = job.amount;
  const { amount, partial } = P.priceFiles(job.files, req.shop.pricing);
  if (!job.amountManual) { // a hand-typed final amount is kept
    job.amount = amount;
    job.pricePartial = partial;
  }
  if (job.amount > 0 && job.payment.status === 'none') job.payment.status = 'unpaid';
  if (!(job.amount > 0) && job.payment.status === 'unpaid') job.payment.status = 'none';
  job.markModified('files');
  await job.save();
  if (before !== job.amount) jobChanged(job, 'price');
  res.json({ job: jobView(job, req.shop), priceChanged: before !== job.amount });
}));

// Shopkeeper verifies a customer payment (or marks unpaid / pay at shop)
router.patch('/jobs/:id/payment', validate(S.jobPaymentStatus), asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!(job.amount > 0) && req.body.status !== 'unpaid') throw new HttpError(400, 'This Job Has No Price', 'NO_AMOUNT');
  job.payment.status = req.body.status;
  job.payment.verifiedAt = req.body.status === 'verified' ? new Date() : undefined;
  await job.save();
  jobChanged(job, 'payment');
  res.json({ job: jobView(job, req.shop) });
}));

// Shopkeeper sets the final amount by hand (e.g. Word file, binding, discount). null = back to rate card.
router.patch('/jobs/:id/amount', validate(S.jobAmount), asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (job.payment.status === 'verified') throw new HttpError(409, 'Payment Already Verified. Undo It First.', 'ALREADY_VERIFIED');
  if (req.body.amount === null) {
    const { amount, partial } = P.priceFiles(job.files, req.shop.pricing);
    job.amount = amount;
    job.pricePartial = partial;
    job.amountManual = false;
  } else {
    job.amount = Math.round(req.body.amount * 100) / 100;
    job.pricePartial = false;
    job.amountManual = true;
  }
  if (job.amount > 0 && job.payment.status === 'none') job.payment.status = 'unpaid';
  if (!(job.amount > 0) && job.payment.status === 'unpaid') job.payment.status = 'none';
  await job.save();
  jobChanged(job, 'price');
  res.json({ job: jobView(job, req.shop) });
}));

router.get('/jobs/:id/payment-screenshot', asyncHandler(async (req, res) => {
  const job = await getJob(req);
  const shot = job.payment?.screenshot;
  if (!shot?.publicId || job.filesDeleted) throw new HttpError(404, 'Screenshot Not Found', 'NOT_FOUND');
  const stream = await storage.download(shot);
  res.setHeader('Content-Type', shot.mimeType || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, no-store');
  stream.on('error', (e) => res.destroy(e));
  stream.pipe(res);
}));

router.delete('/jobs/:id', asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.filesDeleted) {
    const ok = await deleteJobFiles(job);
    job.filesDeleted = ok; // if not ok, cron retries (status deleted keeps it hidden + undownloadable)
  }
  job.status = 'deleted';
  await job.save();
  jobChanged(job, 'status');
  res.json({ ok: true });
}));

// Streams the private file. Expired files can never be downloaded.
router.get('/jobs/:id/files/:fileId', asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.isDownloadable()) throw new HttpError(410, 'File Has Expired And Was Deleted', 'EXPIRED');
  const file = job.files.id(req.params.fileId);
  if (!file) throw new HttpError(404, 'File Not Found', 'NOT_FOUND');
  const stream = await storage.download(file);
  const disposition = req.query.download ? 'attachment' : 'inline';
  const safeName = file.originalName.replace(/[^\w.\- ()]/g, '_');
  res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  stream.on('error', (e) => { console.error('[download]', e.message); res.destroy(e); });
  stream.pipe(res);
}));

module.exports = router;

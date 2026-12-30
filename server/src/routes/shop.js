const express = require('express');
const { touchShopActivity } = require('../services/shopHealth');
const QRCode = require('qrcode');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const crypto = require('crypto');
const { istDateString, addHours, addDays } = require('../utils/time');
const { requireAuth, requireRole, loadShop, requireNotSuspended, requireActiveSubscription } = require('../middleware/auth');
const { Job, Counter, Setting, Referral } = require('../models');
const storage = require('../services/storage');
const { deleteJobFiles } = require('../services/cleanup');
const { publicShop } = require('./auth');
const { env } = require('../config/env');
const { imageUpload, jobUpload, verifyMagic, cleanupTemp } = require('../middleware/upload');
const P = require('../services/jobPricing');
const { jobChanged, emitToShop } = require('../services/realtime');
const push = require('../services/push');
const { countPagesPooled } = require('../services/pagePool');
const { ensureReferralCode } = require('../services/referrals');

const router = express.Router();
router.use(requireAuth, requireRole('shopkeeper'), loadShop);

router.get('/me', asyncHandler(async (req, res) => {
  await req.shop.populate('currentPlan', 'name durationDays');
  const settings = await Setting.getPayment();
  res.json({ user: req.user, shop: { ...publicShop(req.shop), referralEnabled: settings.referralEnabled } });
}));

router.get('/referrals', asyncHandler(async (req, res) => {
  const settings = await Setting.getPayment();
  if (!settings.referralEnabled) throw new HttpError(404, 'Referrals Are Not Available', 'REFERRALS_DISABLED');
  const code = await ensureReferralCode(req.shop);
  const referrals = await Referral.find({ referrer: req.shop._id })
    .sort({ createdAt: -1 }).limit(100).populate('referred', 'name city createdAt').lean();
  res.json({
    code,
    offerText: settings.referralOfferText,
    rewardDays: settings.referralRewardDays,
    referrals,
  });
}));

router.put('/profile', requireNotSuspended, validate(S.shopProfile), asyncHandler(async (req, res) => {
  const { ownerName, ...shopFields } = req.body;
  Object.assign(req.shop, shopFields);
  await req.shop.save();
  if (ownerName && ownerName !== req.user.name) {
    req.user.name = ownerName;
    await req.user.save();
  }
  res.json({ user: req.user, shop: publicShop(req.shop) });
}));

// This device gets "New Job" notifications even when the dashboard tab is closed / screen locked
router.post('/push', asyncHandler(async (req, res) => {
  const ok = await push.save({ subscription: req.body?.subscription, shop: req.shop._id, days: 60 });
  res.json({ ok });
}));
router.post('/push/test', asyncHandler(async (req, res) => {
  await push.pushToShop(req.shop._id, { title: 'Alerts Are On ✅', body: 'New Print Jobs Will Ring Here, Even With The Screen Locked.', url: '/dashboard', tag: 'test' });
  res.json({ ok: true });
}));

// QR images only depend on the shop URL: render once (~100 ms CPU) and keep a small in-memory cache
const qrCache = new Map();
async function shopQr(url) {
  if (qrCache.has(url)) return qrCache.get(url);
  const opts = { errorCorrectionLevel: 'H', margin: 2, width: 1024, color: { dark: '#0B3D91', light: '#FFFFFF' } };
  const [dataUrl, svg] = await Promise.all([QRCode.toDataURL(url, opts), QRCode.toString(url, { ...opts, type: 'svg' })]);
  const v = { dataUrl, svg };
  qrCache.set(url, v);
  if (qrCache.size > 500) qrCache.delete(qrCache.keys().next().value);
  return v;
}

router.get('/qr', requireNotSuspended, asyncHandler(async (req, res) => {
  const url = `${env.publicWebUrl}/s/${req.shop.slug}`;
  const { dataUrl, svg } = await shopQr(url);
  res.set('Cache-Control', 'private, max-age=3600');
  res.json({ url, dataUrl, svg, shopName: req.shop.name });
}));

// ---- Pricing, UPI and default print settings (Shop Settings page) ----
const settingsView = (shop) => {
  const p = shop.pricing?.toObject ? shop.pricing.toObject() : (shop.pricing || {});
  return {
    pricing: { ...p, upiQr: p.upiQr?.publicId ? { url: p.upiQr.url } : null, configured: P.pricingConfigured(p) },
    printDefaults: P.effectivePrint(shop.printDefaults, null),
    // Bug #11: walk-in page uses the same limits as the customer QR page
    limits: { maxFileMb: env.maxFileMb, maxFiles: env.maxFilesPerJob },
  };
};

router.get('/settings', asyncHandler(async (req, res) => res.json(settingsView(req.shop))));

router.put('/pricing', requireNotSuspended, validate(S.shopPricing), asyncHandler(async (req, res) => {
  const { rates, payMethods, services, ...rest } = req.body;
  if (services) req.shop.set('pricing.services', services.map((x) => ({ ...x, price: Math.round(x.price * 100) / 100 })));
  Object.entries(rest).forEach(([k, v]) => req.shop.set(`pricing.${k}`, v));
  if (payMethods) Object.entries(payMethods).forEach(([k, v]) => req.shop.set(`pricing.payMethods.${k}`, v));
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

// ---- Shop open / closed / busy + wait time (customer QR page shows it) ----
const { computeStatus } = require('../services/openStatus');
const availabilityView = async (shop) => {
  const pending = await Job.countDocuments({ shop: shop._id, status: 'pending', expiresAt: { $gt: new Date() } });
  const a = shop.availability?.toObject ? shop.availability.toObject() : (shop.availability || {});
  return { settings: a, status: computeStatus(shop, pending) };
};
router.get('/availability', asyncHandler(async (req, res) => res.json(await availabilityView(req.shop))));
router.put('/availability', requireNotSuspended, validate(S.shopAvailability), asyncHandler(async (req, res) => {
  const { manual, manualMinutes, show, hours, ...rest } = req.body;
  if (manual !== undefined) {
    req.shop.set('availability.manual', manual);
    req.shop.set('availability.manualUntil', manual !== 'auto' && manualMinutes ? addHours(new Date(), manualMinutes / 60) : null);
  }
  if (hours) req.shop.set('availability.hours', hours);
  if (show) Object.entries(show).forEach(([k, v]) => req.shop.set(`availability.show.${k}`, v));
  Object.entries(rest).forEach(([k, v]) => req.shop.set(`availability.${k}`, v));
  await req.shop.save();
  const view = await availabilityView(req.shop);
  emitToShop(req.shop._id, 'shop:availability', { status: view.status }); // other open dashboards update
  res.json(view);
}));

// ---- Earnings Report (daily / monthly, PDF / Excel). Works with an expired plan too: it is the shop's own data. ----
const earnings = require('../services/earnings');
router.get('/reports/earnings', requireNotSuspended, validate(S.earningsReport, 'query'), asyncHandler(async (req, res) => {
  const q = req.validatedQuery;
  res.json(await earnings.buildReport(req.shop._id, { ...q, withJobs: req.query.jobs === '1' }));
}));
router.get('/reports/earnings/export.:format(xlsx|pdf)', requireNotSuspended, validate(S.earningsReport, 'query'), asyncHandler(async (req, res) => {
  const r = await earnings.buildReport(req.shop._id, { ...req.validatedQuery, withJobs: true });
  const isPdf = req.params.format === 'pdf';
  const buf = isPdf ? await earnings.buildPdf(req.shop, r) : await earnings.buildXlsx(req.shop, r);
  res.setHeader('Content-Type', isPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${earnings.fileBase(req.shop, r)}.${req.params.format}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(Buffer.from(buf));
}));

// ---- everything below needs an active subscription ----
router.use(requireNotSuspended, requireActiveSubscription);

// Shopkeeper-created walk-in order: files are private and use the same retention, price and print pipeline.
router.post('/jobs/manual', cleanupTemp, jobUpload.array('files', env.maxFilesPerJob), verifyMagic, validate(S.jobCreate), asyncHandler(async (req, res) => {
  const files = req.files || [];
  if (!files.length) throw new HttpError(400, 'Please Select At Least One File', 'NO_FILES');
  let rawOptions;
  try { rawOptions = JSON.parse(req.body.options || '[]'); }
  catch { throw new HttpError(400, 'Invalid Print Options', 'BAD_OPTIONS'); }
  if (!Array.isArray(rawOptions)) rawOptions = [];
  const options = files.map((_file, i) => {
    const parsed = S.printOptions.safeParse(rawOptions[i] || {});
    if (!parsed.success) throw new HttpError(400, `File ${i + 1}: ${parsed.error.issues[0].message}`, 'BAD_OPTIONS');
    return parsed.data;
  });

  const counted = [];
  for (const [i, file] of files.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const pages = await countPagesPooled(file);
    if (pages.totalPages && !pages.estimated && options[i].pageRange && P.pagesInRange(pages.totalPages, options[i].pageRange) === 0) {
      throw new HttpError(400, `File ${i + 1}: Page Range Is Outside The Document (${pages.totalPages} Pages)`, 'BAD_OPTIONS');
    }
    counted.push(pages);
  }

  const uploaded = [];
  try {
    for (const [i, file] of files.entries()) {
      // eslint-disable-next-line no-await-in-loop
      const meta = await storage.upload({ filePath: file.path, buffer: file.buffer, originalName: file.originalname, mimeType: file.mimetype, folder: `jobs/${req.shop._id}`, isPrivate: true });
      uploaded.push({ ...meta, originalName: file.originalname.slice(0, 200), mimeType: file.mimetype, size: file.size, options: options[i], totalPages: counted[i].totalPages, pagesEstimated: counted[i].estimated });
    }
  } catch (error) {
    await Promise.allSettled(uploaded.map((file) => storage.destroy(file)));
    throw new HttpError(502, 'Upload Failed. Please Try Again.', 'STORAGE_ERROR');
  }

  const now = new Date();
  const retention = env.fileRetentionMinutes / 60; // walk-in files: same 15 minute auto delete
  const tokenDate = istDateString(now);
  const accessKey = crypto.randomBytes(16).toString('hex');
  // walk-in: the shopkeeper may also add services that are hidden from customers
  const services = P.buildServices(P.parseServicesField(req.body.services), req.shop.pricing, { allowInactive: true });
  const { amount, partial } = P.priceFiles(uploaded, req.shop.pricing, services);
  let job;
  try {
    const token = await Counter.next(`token:${req.shop._id}:${tokenDate}`, addDays(now, 3));
    job = await Job.create({
      shop: req.shop._id, token, tokenDate, accessKey, origin: 'shop',
      customerName: req.body.customerName || 'Walk-In Customer', customerPhone: req.body.customerPhone || '', note: req.body.note || '',
      files: uploaded, services, amount, pricePartial: partial, payment: { status: amount > 0 ? 'unpaid' : 'none' },
      retentionHours: retention, expiresAt: addHours(now, retention), purgeAt: addDays(addHours(now, retention), env.jobRecordRetentionDays),
    });
  } catch (error) {
    await Promise.allSettled(uploaded.map((file) => storage.destroy(file)));
    throw error;
  }
  touchShopActivity(req.shop._id, 'shop', job.createdAt); // shop health (admin churn list)
  emitToShop(req.shop._id, 'job:new', { jobId: String(job._id), token: job.token, files: job.files.length, customerName: job.customerName, amount: job.amount ?? null, createdAt: job.createdAt });
  push.pushToShop(req.shop._id, { title: `Walk-In Job #${job.token}`, body: `${job.files.length} File${job.files.length === 1 ? '' : 's'}`, url: '/dashboard', tag: `new-${job._id}`, sound: true });
  res.status(201).json({ job: jobView(job, req.shop) });
}));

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
  o.payment = { status: pay.status || 'none', utr: pay.utr || null, hasScreenshot: !!pay.screenshot?.publicId, claimedAt: pay.claimedAt, verifiedAt: pay.verifiedAt, method: pay.method || null };
  return o;
};

// Fields the dashboard never needs (jobView strips them anyway): skip them in the query
const JOB_LIST_FIELDS = '-accessKey -purgeAt -idempotencyKey -files.publicId -files.filePath -files.url -files.storageProvider -files.resourceType -files.deliveryType'
  + ' -payment.screenshot.filePath -payment.screenshot.storageProvider -payment.screenshot.resourceType -payment.screenshot.deliveryType -payment.screenshot.format -payment.screenshot.mimeType';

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
  // lean + projection: plain objects (no mongoose documents) and none of the storage / secret fields
  const jobs = await Job.find(filter).sort({ createdAt: -1 }).limit(limit).select(JOB_LIST_FIELDS).lean();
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
  jobChanged(job, 'status', { slug: req.shop.slug }); // customer sees "Printed, collect now" instantly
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
  const { amount, partial } = P.priceFiles(job.files, req.shop.pricing, job.services);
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

// Shopkeeper adds / changes / removes extra services on a job (lamination, binding...). Price recalculated on the server.
router.put('/jobs/:id/services', validate(S.jobServices), asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (['deleted'].includes(job.status)) throw new HttpError(410, 'Job Was Deleted', 'EXPIRED');
  if (job.payment.status === 'verified') throw new HttpError(409, 'Payment Already Verified. Undo It First.', 'ALREADY_VERIFIED');
  const wanted = req.body.services.filter((x) => x.qty > 0);
  const old = new Map((job.services || []).map((x) => [x.key, x]));
  const fresh = new Map(P.buildServices(wanted, req.shop.pricing, { allowInactive: true }).map((x) => [x.key, x]));
  // keep a line the shop no longer offers (or its old rate) as long as it is still asked for
  job.services = wanted.map(({ key, qty }) => {
    const base = fresh.get(key) || old.get(key);
    if (!base) throw new HttpError(400, 'Service Not Found In Your Rate Card', 'BAD_SERVICE');
    const keepRate = old.get(key)?.unitPrice;
    const unitPrice = keepRate !== undefined && keepRate !== null ? keepRate : base.unitPrice;
    return { key, name: base.name, unit: base.unit, qty: Math.min(500, qty), unitPrice, price: Math.round(qty * unitPrice * 100) / 100 };
  });
  const before = job.amount;
  if (!job.amountManual) {
    const { amount, partial } = P.priceFiles(job.files, req.shop.pricing, job.services);
    job.amount = amount;
    job.pricePartial = partial;
  }
  if (job.amount > 0 && job.payment.status === 'none') job.payment.status = 'unpaid';
  if (!(job.amount > 0) && job.payment.status === 'unpaid') job.payment.status = 'none';
  job.markModified('services');
  await job.save();
  if (before !== job.amount) jobChanged(job, 'price');
  res.json({ job: jobView(job, req.shop), priceChanged: before !== job.amount });
}));

router.delete('/jobs/:id/files/:fileId', asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.isDownloadable()) throw new HttpError(410, 'Job Has Expired', 'EXPIRED');
  const file = job.files.id(req.params.fileId);
  if (!file) throw new HttpError(404, 'File Not Found', 'NOT_FOUND');

  if (job.files.length === 1) {
    const ok = await deleteJobFiles(job);
    job.filesDeleted = ok;
    job.status = 'deleted';
    await job.save();
    jobChanged(job, 'status');
    return res.json({ ok: true, jobDeleted: true });
  }

  await storage.destroy(file);
  job.files.pull(file._id);
  if (!job.amountManual) {
    const { amount, partial } = P.priceFiles(job.files, req.shop.pricing, job.services);
    job.amount = amount;
    job.pricePartial = partial;
  }
  if (job.amount > 0 && job.payment.status === 'none') job.payment.status = 'unpaid';
  if (!(job.amount > 0) && job.payment.status === 'unpaid') job.payment.status = 'none';
  job.markModified('files');
  await job.save();
  jobChanged(job, 'file');
  res.json({ ok: true, jobDeleted: false, job: jobView(job, req.shop) });
}));

// Shopkeeper verifies a customer payment (or marks unpaid / pay at shop)
router.patch('/jobs/:id/payment', validate(S.jobPaymentStatus), asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!(job.amount > 0) && req.body.status !== 'unpaid') throw new HttpError(400, 'This Job Has No Price', 'NO_AMOUNT');
  job.payment.status = req.body.status;
  job.payment.verifiedAt = req.body.status === 'verified' ? new Date() : undefined;
  // UPI vs cash for the earnings report. No choice sent: a UTR from the customer means UPI, else cash at the counter.
  job.payment.method = req.body.status === 'verified' ? (req.body.method || (job.payment.utr ? 'upi' : 'cash')) : null;
  await job.save();
  jobChanged(job, 'payment');
  res.json({ job: jobView(job, req.shop) });
}));

// Shopkeeper sets the final amount by hand (e.g. Word file, binding, discount). null = back to rate card.
router.patch('/jobs/:id/amount', validate(S.jobAmount), asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (job.payment.status === 'verified') throw new HttpError(409, 'Payment Already Verified. Undo It First.', 'ALREADY_VERIFIED');
  if (req.body.amount === null) {
    const { amount, partial } = P.priceFiles(job.files, req.shop.pricing, job.services);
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

// Word / ODT / RTF -> PDF with LibreOffice, so the shop can print Word files from the browser.
// Needs LibreOffice on the server (see server/Dockerfile). Answers 501 when it is not installed.
const { convertBuffer } = require('../services/wordToPdf');
router.get('/jobs/:id/files/:fileId/pdf', asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.isDownloadable()) throw new HttpError(410, 'File Has Expired And Was Deleted', 'EXPIRED');
  const file = job.files.id(req.params.fileId);
  if (!file) throw new HttpError(404, 'File Not Found', 'NOT_FOUND');
  if (!/\.(docx?|odt|rtf)$/i.test(file.originalName)) throw new HttpError(400, 'Only Word Files Can Be Converted', 'BAD_TYPE');
  const p = (async () => {
    const stream = await storage.download(file);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    const ext = (/\.[a-z]+$/i.exec(file.originalName) || ['.docx'])[0].toLowerCase();
    return convertBuffer(Buffer.concat(chunks), ext);
  })();
  let pdf;
  try { pdf = await p; } catch (e) {
    if (e.code === 'ENOENT') throw new HttpError(501, 'Word To PDF Is Not Set Up On This Server', 'NO_CONVERTER');
    throw new HttpError(500, 'Could Not Convert This Word File', 'CONVERT_FAILED');
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
}));

module.exports = router;

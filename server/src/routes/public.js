const express = require('express');
const crypto = require('crypto');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { istDateString, addHours, addDays } = require('../utils/time');
const { uploadLimiter } = require('../middleware/rateLimit');
const QRCode = require('qrcode');
const { jobUpload, imageUpload, verifyMagic } = require('../middleware/upload');
const P = require('../services/jobPricing');
const { Shop, Plan, Job, Counter, Setting } = require('../models');
const storage = require('../services/storage');
const { env } = require('../config/env');

const router = express.Router();

router.get('/plans', asyncHandler(async (_req, res) => {
  const plans = await Plan.find({ active: true }).sort({ sortOrder: 1, priceInr: 1 }).lean();
  res.json({ plans });
}));

router.get('/contact', asyncHandler(async (_req, res) => {
  const s = await Setting.getPayment();
  res.json({ supportPhone: s.supportPhone, supportEmail: s.supportEmail });
}));

async function findShop(slug) {
  const shop = await Shop.findOne({ slug: String(slug).toLowerCase() });
  if (!shop) throw new HttpError(404, 'Shop Not Found', 'SHOP_NOT_FOUND');
  return shop;
}

router.get('/shops/:slug', asyncHandler(async (req, res) => {
  const shop = await findShop(req.params.slug);
  res.json({
    shop: { name: shop.name, slug: shop.slug, city: shop.city, address: shop.address, phone: shop.phone },
    active: shop.isAcceptingJobs(),
    limits: { maxFileMb: env.maxFileMb, maxFiles: env.maxFilesPerJob, retentionHours: [1, 6, 12, 24] },
    pricing: P.publicPricing(shop),
  });
}));

// Block upload BEFORE files are buffered/uploaded when the shop is not active
const shopMustBeActive = asyncHandler(async (req, _res, next) => {
  const shop = await findShop(req.params.slug);
  if (!shop.isAcceptingJobs()) throw new HttpError(403, 'Shop Not Active. Please Contact The Shop.', 'SHOP_NOT_ACTIVE');
  req.shop = shop;
  next();
});

router.post(
  '/shops/:slug/jobs',
  uploadLimiter,
  shopMustBeActive,
  jobUpload.array('files', env.maxFilesPerJob),
  verifyMagic,
  validate(S.jobCreate),
  asyncHandler(async (req, res) => {
    const files = req.files || [];
    if (!files.length) throw new HttpError(400, 'Please Select At Least One File', 'NO_FILES');

    let rawOptions;
    try {
      rawOptions = JSON.parse(req.body.options || '[]');
    } catch {
      throw new HttpError(400, 'Invalid Print Options', 'BAD_OPTIONS');
    }
    if (!Array.isArray(rawOptions)) rawOptions = [];
    const options = files.map((_f, i) => {
      const r = S.printOptions.safeParse(rawOptions[i] || {});
      if (!r.success) throw new HttpError(400, `File ${i + 1}: ${r.error.issues[0].message}`, 'BAD_OPTIONS');
      return r.data;
    });

    // Count pages on the server (never trust the client) and check the page range
    const counts = [];
    for (const [i, f] of files.entries()) {
      // eslint-disable-next-line no-await-in-loop
      const c = await P.countPages(f.buffer, f.mimetype, f.originalname);
      if (c.totalPages && !c.estimated && options[i].pageRange && P.pagesInRange(c.totalPages, options[i].pageRange) === 0) {
        throw new HttpError(400, `File ${i + 1}: Page Range Is Outside The Document (${c.totalPages} Pages)`, 'BAD_OPTIONS');
      }
      counts.push(c);
    }

    const uploaded = [];
    try {
      for (const [i, f] of files.entries()) {
        // eslint-disable-next-line no-await-in-loop
        const meta = await storage.upload({
          buffer: f.buffer, originalName: f.originalname, mimeType: f.mimetype, folder: `jobs/${req.shop._id}`, isPrivate: true,
        });
        uploaded.push({
          ...meta, originalName: f.originalname.slice(0, 200), mimeType: f.mimetype, size: f.size, options: options[i],
          totalPages: counts[i].totalPages, pagesEstimated: counts[i].estimated,
        });
      }
    } catch (e) {
      await Promise.allSettled(uploaded.map((u) => storage.destroy(u)));
      throw new HttpError(502, 'Upload Failed. Please Try Again.', 'STORAGE_ERROR');
    }

    const now = new Date();
    const retention = Math.min(24, req.body.retentionHours || 24);
    const expiresAt = addHours(now, retention);
    const tokenDate = istDateString(now);
    const token = await Counter.next(`token:${req.shop._id}:${tokenDate}`, addDays(now, 3));
    const accessKey = crypto.randomBytes(16).toString('hex');
    const { amount, partial } = P.priceFiles(uploaded, req.shop.pricing);

    let job;
    try {
      job = await Job.create({
        shop: req.shop._id,
        token,
        tokenDate,
        accessKey,
        customerName: req.body.customerName,
        customerPhone: req.body.customerPhone,
        note: req.body.note,
        files: uploaded,
        amount,
        pricePartial: partial,
        payment: { status: amount > 0 ? 'unpaid' : 'none' },
        retentionHours: retention,
        expiresAt,
        purgeAt: addDays(expiresAt, env.jobRecordRetentionDays),
      });
    } catch (e) {
      await Promise.allSettled(uploaded.map((u) => storage.destroy(u)));
      throw e;
    }

    res.status(201).json({
      jobId: job._id,
      token: job.token,
      accessKey,
      expiresAt: job.expiresAt,
      shopName: req.shop.name,
      files: job.files.length,
      ...(await customerPriceView(req.shop, job)),
    });
  })
);

/** What the customer may see about price + payment for a job */
async function customerPriceView(shop, job, { withQr = false } = {}) {
  const pub = P.publicPricing(shop);
  const out = {
    showPrice: pub.showPrice,
    amount: pub.showPrice || pub.acceptUpi ? job.amount : null,
    pricePartial: pub.showPrice ? job.pricePartial : false,
    breakdown: pub.showPrice ? job.files.map((f) => ({ name: f.originalName, pages: f.pages, pagesEstimated: f.pagesEstimated, copies: f.options.copies, price: f.price })) : [],
    payment: { status: job.payment?.status || 'none', utr: job.payment?.utr || null, online: false },
  };
  // Online UPI only when the shop turned it on and the full amount is known
  if (pub.acceptUpi && job.amount > 0 && !job.pricePartial) {
    const params = P.upiParams(shop, job);
    const link = P.upiLink(params);
    out.payment.online = true;
    out.payment.upi = { ...params, link, shopQrUrl: shop.pricing?.upiQr?.url || null };
    if (withQr) out.payment.upi.qrDataUrl = await QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: '#0B3D91', light: '#FFFFFF' } });
  }
  return out;
}

async function findCustomerJob(id, key) {
  const job = await Job.findById(id).select('+accessKey').populate('shop');
  const k = String(key || '');
  const ok = job && job.shop && /^[a-f0-9]{32}$/.test(k) && crypto.timingSafeEqual(Buffer.from(job.accessKey), Buffer.from(k));
  if (!ok) throw new HttpError(404, 'Order Not Found', 'NOT_FOUND');
  return job;
}

// Customer checks status of own order (needs the accessKey returned at upload)
router.get('/jobs/:id', asyncHandler(async (req, res) => {
  const job = await findCustomerJob(req.params.id, req.query.key);
  const status = job.status !== 'deleted' && job.expiresAt <= new Date() ? 'expired' : job.status;
  res.json({
    token: job.token, status, expiresAt: job.expiresAt, shop: { name: job.shop.name, slug: job.shop.slug }, files: job.files.length, createdAt: job.createdAt,
    ...(await customerPriceView(job.shop, job, { withQr: true })),
  });
}));

// Customer: "I Have Paid" (UTR + optional screenshot) or "Pay At Shop". Never marks verified.
router.post('/jobs/:id/payment', uploadLimiter, imageUpload.single('screenshot'), verifyMagic, validate(S.customerPayment), asyncHandler(async (req, res) => {
  const job = await findCustomerJob(req.params.id, req.body.key);
  if (!job.isDownloadable()) throw new HttpError(410, 'Order Has Expired', 'EXPIRED');
  if (!(job.amount > 0)) throw new HttpError(400, 'Nothing To Pay For This Order', 'NO_AMOUNT');
  if (job.payment?.status === 'verified') throw new HttpError(409, 'Payment Already Verified By Shop', 'ALREADY_VERIFIED');
  if (req.body.method === 'shop') {
    job.payment.status = 'at_shop';
  } else {
    const view = await customerPriceView(job.shop, job);
    if (!view.payment.online) throw new HttpError(400, 'Online Payment Is Not Available. Please Pay At Shop.', 'UPI_OFF');
    if (!req.body.utr) throw new HttpError(400, 'Please Enter The UTR / Transaction Id', 'NO_UTR');
    const utr = req.body.utr.toUpperCase();
    const dup = await Job.exists({ _id: { $ne: job._id }, shop: job.shop._id, 'payment.utr': utr, 'payment.status': { $in: ['claimed', 'verified'] } });
    if (dup) throw new HttpError(409, 'This UTR Is Already Used For Another Order', 'DUPLICATE_UTR');
    if (req.file) {
      const meta = await storage.upload({ buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype, folder: `job-payments/${job.shop._id}`, isPrivate: true });
      if (job.payment.screenshot?.publicId) storage.destroy(job.payment.screenshot).catch(() => {});
      job.payment.screenshot = { publicId: meta.publicId, resourceType: meta.resourceType, deliveryType: meta.deliveryType, format: meta.format, mimeType: req.file.mimetype };
    }
    job.payment.status = 'claimed';
    job.payment.utr = utr;
    job.payment.claimedAt = new Date();
  }
  await job.save();
  res.json({ ok: true, payment: { status: job.payment.status, utr: job.payment.utr || null } });
}));

// Dev only: serves public files (UPI QR) when STORAGE_DRIVER=local
router.get('/media/:id', asyncHandler(async (req, res) => {
  if (storage.driverName() === 'cloudinary') throw new HttpError(404, 'Not Found');
  const id = req.params.id;
  const s = await Setting.getPayment();
  if (s.upiQr?.publicId !== id && !(await Shop.exists({ 'pricing.upiQr.publicId': id }))) throw new HttpError(404, 'Not Found');
  const stream = await storage.download({ publicId: id });
  res.type(id.split('.').pop());
  stream.pipe(res);
}));

module.exports = router;

const express = require('express');
const crypto = require('crypto');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { istDateString, addHours, addDays } = require('../utils/time');
const { uploadLimiter } = require('../middleware/rateLimit');
const { jobUpload, verifyMagic } = require('../middleware/upload');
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

    const uploaded = [];
    try {
      for (const [i, f] of files.entries()) {
        // eslint-disable-next-line no-await-in-loop
        const meta = await storage.upload({
          buffer: f.buffer, originalName: f.originalname, mimeType: f.mimetype, folder: `jobs/${req.shop._id}`, isPrivate: true,
        });
        uploaded.push({ ...meta, originalName: f.originalname.slice(0, 200), mimeType: f.mimetype, size: f.size, options: options[i] });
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
    });
  })
);

// Customer checks status of own order (needs the accessKey returned at upload)
router.get('/jobs/:id', asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id).select('+accessKey').populate('shop', 'name slug');
  const key = String(req.query.key || '');
  const ok = job && key.length === 32 && crypto.timingSafeEqual(Buffer.from(job.accessKey), Buffer.from(key.padEnd(32).slice(0, 32)));
  if (!ok) throw new HttpError(404, 'Order Not Found', 'NOT_FOUND');
  const status = job.status !== 'deleted' && job.expiresAt <= new Date() ? 'expired' : job.status;
  res.json({ token: job.token, status, expiresAt: job.expiresAt, shop: job.shop, files: job.files.length, createdAt: job.createdAt });
}));

// Dev only: serves public files (UPI QR) when STORAGE_DRIVER=local
router.get('/media/:id', asyncHandler(async (req, res) => {
  if (storage.driverName() === 'cloudinary') throw new HttpError(404, 'Not Found');
  const id = req.params.id;
  const s = await Setting.getPayment();
  if (s.upiQr?.publicId !== id) throw new HttpError(404, 'Not Found');
  const stream = await storage.download({ publicId: id });
  res.type(id.split('.').pop());
  stream.pipe(res);
}));

module.exports = router;

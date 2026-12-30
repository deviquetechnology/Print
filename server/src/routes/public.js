const express = require('express');
const { touchShopActivity } = require('../services/shopHealth');
const crypto = require('crypto');
const fs = require('fs');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { istDateString, addHours, addDays } = require('../utils/time');
const { uploadLimiter, customerPayIpLimiter } = require('../middleware/rateLimit');
const QRCode = require('qrcode');
const { jobUpload, screenshotUpload, verifyMagic, cleanupTemp } = require('../middleware/upload');
const P = require('../services/jobPricing');
const { Shop, Plan, Job, Counter, Setting, UploadLock } = require('../models');
const { getReferralSettings } = require('../services/referrals');
const storage = require('../services/storage');
const { env } = require('../config/env');
const { emitToShop } = require('../services/realtime');
const push = require('../services/push');

const router = express.Router();

router.get('/plans', asyncHandler(async (_req, res) => {
  const plans = await Plan.find({ active: true }).sort({ sortOrder: 1, priceInr: 1 }).lean();
  res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=600'); // landing page pricing
  res.json({ plans });
}));

router.get('/contact', asyncHandler(async (_req, res) => {
  const s = await Setting.getPayment();
  res.json({ supportPhone: s.supportPhone, supportEmail: s.supportEmail });
}));

router.get('/referrals', asyncHandler(async (_req, res) => {
  const referral = await getReferralSettings();
  res.set('Cache-Control', 'no-store');
  res.json({ enabled: referral.enabled, offerText: referral.offerText });
}));

async function findShop(slug) {
  const shop = await Shop.findOne({ slug: String(slug).toLowerCase() });
  if (!shop) throw new HttpError(404, 'Shop Not Found', 'SHOP_NOT_FOUND');
  return shop;
}

const { computeStatus, publicStatus } = require('../services/openStatus');
// jobs waiting to be printed (wait time + busy). Cheap indexed count.
const pendingCount = (shopId) => Job.countDocuments({ shop: shopId, status: 'pending', expiresAt: { $gt: new Date() } });

router.get('/shops/:slug', asyncHandler(async (req, res) => {
  const shop = await findShop(req.params.slug);
  // short browser cache + ETag (304 on repeat visits); the server re-prices every upload anyway
  res.set('Cache-Control', 'public, max-age=10, stale-while-revalidate=20'); // open / busy status stays fresh
  res.json({
    shop: { name: shop.name, slug: shop.slug, city: shop.city, address: shop.address, phone: shop.phone },
    active: shop.isAcceptingJobs(),
    availability: shop.isAcceptingJobs() ? publicStatus(computeStatus(shop, await pendingCount(shop._id))) : null,
    limits: { maxFileMb: env.maxFileMb, maxFiles: env.maxFilesPerJob, retentionHours: [env.fileRetentionMinutes / 60], retentionMinutes: env.fileRetentionMinutes },
    pricing: P.publicPricing(shop),
  });
}));

// Block upload BEFORE files are buffered/uploaded when the shop is not active
const shopMustBeActive = asyncHandler(async (req, _res, next) => {
  const shop = await findShop(req.params.slug);
  if (!shop.isAcceptingJobs()) throw new HttpError(403, 'Shop Not Active. Please Contact The Shop.', 'SHOP_NOT_ACTIVE');
  const st = computeStatus(shop, 0);
  if (!st.acceptsUploads) throw new HttpError(403, `Shop Is Closed Now.${st.opensLabel ? ` Opens ${st.opensLabel}.` : ''} Please Upload When The Shop Is Open.`, 'SHOP_CLOSED');
  req.shop = shop;
  next();
});

// PDF page counting runs in worker threads with a timeout (services/pagePool.js)
const { countPagesPooled: countPagesLimited } = require('../services/pagePool');

async function jobCreatedView(shop, job, accessKey) {
  return {
    jobId: job._id,
    token: job.token,
    accessKey,
    expiresAt: job.expiresAt,
    shopName: shop.name,
    files: job.files.length,
    ...(await customerPriceView(shop, job)),
  };
}

const IDEM_RX = /^[A-Za-z0-9_-]{16,80}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Idempotency-Key header: the same key (double click, retry after timeout) returns the SAME job.
 * Runs BEFORE multer, so a duplicate never uploads files to storage a second time.
 */
const idempotency = asyncHandler(async (req, res, next) => {
  const key = req.get('Idempotency-Key');
  if (!key) return next(); // old clients still work
  if (!IDEM_RX.test(key)) throw new HttpError(400, 'Invalid Idempotency-Key', 'BAD_IDEMPOTENCY_KEY');
  const lockId = `${req.shop._id}:${key}`;
  try {
    await UploadLock.create({ _id: lockId, expireAt: addDays(new Date(), 2) });
    req.uploadLockId = lockId;
    // first request failed -> release the key so a retry can run again
    const release = () => UploadLock.deleteOne({ _id: lockId, job: null }).catch(() => {});
    res.on('finish', () => { if (res.statusCode >= 400) release(); });
    // phone lost network before the files were fully received -> nothing was created
    res.on('close', () => { if (!req.complete) release(); });
    return next();
  } catch (e) {
    if (e.code !== 11000) throw e;
  }
  // Duplicate: do not read the files, wait for the first request to finish
  req.resume();
  for (let i = 0; i < 120; i += 1) { // up to ~60s
    // eslint-disable-next-line no-await-in-loop
    const lock = await UploadLock.findById(lockId).lean();
    if (!lock) throw new HttpError(409, 'Previous Attempt Failed. Retrying…', 'IDEMPOTENCY_RETRY');
    if (!lock.job && Date.now() - new Date(lock.createdAt).getTime() > 10 * 60 * 1000) {
      // stuck claim (server restarted mid upload) -> free it
      // eslint-disable-next-line no-await-in-loop
      await UploadLock.deleteOne({ _id: lockId, job: null });
      throw new HttpError(409, 'Previous Attempt Failed. Retrying…', 'IDEMPOTENCY_RETRY');
    }
    if (lock.job) {
      // eslint-disable-next-line no-await-in-loop
      const job = await Job.findOne({ _id: lock.job, shop: req.shop._id }).select('+accessKey');
      if (!job) throw new HttpError(409, 'Previous Attempt Failed. Retrying…', 'IDEMPOTENCY_RETRY');
      res.set('Idempotent-Replay', 'true');
      // eslint-disable-next-line no-await-in-loop
      return res.status(200).json(await jobCreatedView(req.shop, job, job.accessKey));
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(500);
  }
  throw new HttpError(409, 'Upload Still In Progress. Please Wait…', 'IDEMPOTENCY_IN_PROGRESS');
});

router.post(
  '/shops/:slug/jobs',
  uploadLimiter,
  shopMustBeActive,
  idempotency,
  cleanupTemp,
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
      const c = await countPagesLimited(f);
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
          filePath: f.path, buffer: f.buffer, originalName: f.originalname, mimeType: f.mimetype, folder: `jobs/${req.shop._id}`, isPrivate: true,
        });
        uploaded.push({
          ...meta, originalName: f.originalname.slice(0, 200), mimeType: f.mimetype, size: f.size, options: options[i],
          totalPages: counts[i].totalPages, pagesEstimated: counts[i].estimated,
        });
      }
    } catch (e) {
      console.error('[upload] storage failed', e.message);
      await Promise.allSettled(uploaded.map((u) => storage.destroy(u)));
      const message = env.storageDriver === 'imagekit' && e.status === 403
        ? 'ImageKit Rejected The Upload (403). Verify The Active Private Key And Account Permissions.'
        : 'Upload Failed. Please Try Again.';
      throw new HttpError(502, message, 'STORAGE_ERROR');
    }

    const now = new Date();
    const retention = env.fileRetentionMinutes / 60; // fixed: customer files auto delete after 15 minutes
    const expiresAt = addHours(now, retention);
    const tokenDate = istDateString(now);
    const accessKey = crypto.randomBytes(16).toString('hex');
    const services = P.buildServices(P.parseServicesField(req.body.services), req.shop.pricing);
    const { amount, partial } = P.priceFiles(uploaded, req.shop.pricing, services);
    const idemKey = req.uploadLockId ? req.get('Idempotency-Key') : undefined;

    let job;
    try {
      const token = await Counter.next(`token:${req.shop._id}:${tokenDate}`, addDays(now, 3));
      job = await Job.create({
        shop: req.shop._id,
        token,
        tokenDate,
        accessKey,
        idempotencyKey: idemKey,
        customerName: req.body.customerName,
        customerPhone: req.body.customerPhone,
        note: req.body.note,
        files: uploaded,
        services,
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
    if (req.uploadLockId) await UploadLock.updateOne({ _id: req.uploadLockId }, { $set: { job: job._id } });
    touchShopActivity(req.shop._id, 'customer', job.createdAt); // shop health (admin churn list)
    // live: ring the shop dashboard at once (polling stays as a fallback)
    emitToShop(req.shop._id, 'job:new', {
      jobId: String(job._id), token: job.token, files: job.files.length, customerName: job.customerName || '', amount: job.amount ?? null, createdAt: job.createdAt,
    });
    push.pushToShop(req.shop._id, {
      title: `New Print Job #${job.token}`,
      body: `${job.files.length} File${job.files.length > 1 ? 's' : ''}${job.customerName ? ` · ${job.customerName}` : ''}`,
      url: '/dashboard', tag: `new-${job._id}`, sound: true,
    });

    res.status(201).json(await jobCreatedView(req.shop, job, accessKey));
  })
);

/** What the customer may see about price + payment for a job */
async function customerPriceView(shop, job, { withQr = false } = {}) {
  const pub = P.publicPricing(shop);
  const pay = job.payment?.status || 'none';
  // Shop chose "Show Payment After Print": hide price + Pay until the job is printed / done
  // Shop chose "Do Not Show Bill To Customer": no amount, no Pay box
  if (!pub.showBill) {
    return { showPrice: false, amount: null, pricePartial: false, breakdown: [], paymentWhen: pub.paymentWhen, showBill: false, payMethods: pub.payMethods, payment: { status: pay, utr: null, online: false, hidden: true } };
  }
  const waitForPrint = pub.paymentWhen === 'after_print' && !['printed', 'done'].includes(job.status) && !['claimed', 'verified'].includes(pay);
  if (waitForPrint) {
    return { showPrice: false, amount: null, pricePartial: false, breakdown: [], paymentWhen: pub.paymentWhen, payment: { status: pay, utr: null, online: false, afterPrint: true } };
  }
  const manual = !!job.amountManual;
  const out = {
    // after print the bill is always shown (that is the point of "pay after print")
    showPrice: pub.showPrice || (manual && job.amount > 0) || (pub.paymentWhen === 'after_print' && job.amount > 0),
    paymentWhen: pub.paymentWhen,
    showBill: true,
    payMethods: pub.payMethods,
    upiMerchant: pub.upiMerchant,
    amount: pub.showPrice || pub.acceptUpi || manual || pub.paymentWhen === 'after_print' ? job.amount : null,
    pricePartial: pub.showPrice && !manual ? job.pricePartial : false,
    breakdown: pub.showPrice && !manual ? job.files.map((f) => ({ name: f.originalName, pages: f.pages, pagesEstimated: f.pagesEstimated, copies: f.options.copies, price: f.price })) : [],
    // extra services always listed (so the customer sees what was asked for); price only when prices are shown
    services: (job.services || []).map((s) => ({ name: s.name, unit: s.unit, qty: s.qty, ...(pub.showPrice && !manual ? { unitPrice: s.unitPrice, price: s.price } : {}) })),
    payment: { status: job.payment?.status || 'none', utr: job.payment?.utr || null, online: false },
  };
  // Online UPI only when the shop turned it on and the full amount is known
  if (pub.acceptUpi && job.amount > 0 && !job.pricePartial) {
    const params = P.upiParams(shop, job);
    const link = P.upiLink(params);
    out.payment.online = true;
    out.payment.upi = { ...params, link, shopQrUrl: pub.payMethods.shopQr ? (shop.pricing?.upiQr?.url || null) : null };
    if (withQr && pub.payMethods.qr) out.payment.upi.qrDataUrl = await QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: '#0B3D91', light: '#FFFFFF' } });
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
router.post('/jobs/:id/payment', customerPayIpLimiter, uploadLimiter, cleanupTemp, screenshotUpload.single('screenshot'), verifyMagic, validate(S.customerPayment), asyncHandler(async (req, res) => {
  const job = await findCustomerJob(req.params.id, req.body.key);
  if (!job.isDownloadable()) throw new HttpError(410, 'Order Has Expired', 'EXPIRED');
  if (!(job.amount > 0)) throw new HttpError(400, 'Nothing To Pay For This Order', 'NO_AMOUNT');
  if (job.payment?.status === 'verified') throw new HttpError(409, 'Payment Already Verified By Shop', 'ALREADY_VERIFIED');
  if (req.body.method === 'shop') {
    if (P.publicPricing(job.shop).payMethods.cash === false) throw new HttpError(400, 'This Shop Takes Online Payment Only', 'CASH_OFF');
    job.payment.status = 'at_shop';
  } else {
    const view = await customerPriceView(job.shop, job);
    if (view.payment.afterPrint) throw new HttpError(400, 'Payment Opens After Your Files Are Printed', 'PAY_AFTER_PRINT');
    if (!view.payment.online) throw new HttpError(400, 'Online Payment Is Not Available. Please Pay At Shop.', 'UPI_OFF');
    if (!req.body.utr) throw new HttpError(400, 'Please Enter The UTR / Transaction Id', 'NO_UTR');
    const utr = req.body.utr.toUpperCase();
    const dup = await Job.exists({ _id: { $ne: job._id }, shop: job.shop._id, 'payment.utr': utr, 'payment.status': { $in: ['claimed', 'verified'] } });
    if (dup) throw new HttpError(409, 'This UTR Is Already Used For Another Order', 'DUPLICATE_UTR');
    if (req.file) {
      const meta = await storage.upload({ filePath: req.file.path, originalName: req.file.originalname, mimeType: req.file.mimetype, folder: `job-payments/${job.shop._id}`, isPrivate: true });
      if (job.payment.screenshot?.publicId) storage.destroy(job.payment.screenshot).catch(() => {});
      job.payment.screenshot = {
        publicId: meta.publicId, storageProvider: meta.storageProvider, filePath: meta.filePath,
        resourceType: meta.resourceType, deliveryType: meta.deliveryType, format: meta.format, mimeType: req.file.mimetype,
      };
    }
    job.payment.status = 'claimed';
    job.payment.utr = utr;
    job.payment.claimedAt = new Date();
  }
  await job.save();
  emitToShop(job.shop._id, 'job:updated', { jobId: String(job._id), token: job.token, what: 'payment', payment: job.payment.status, amount: job.amount, utr: job.payment.utr || null });
  push.pushToShop(job.shop._id, {
    title: job.payment.status === 'claimed' ? `Token #${job.token}: Customer Paid ₹${job.amount}` : `Token #${job.token}: Will Pay At Counter`,
    body: job.payment.status === 'claimed' ? `UTR ${job.payment.utr}. Please Verify.` : 'Collect At The Counter.',
    url: '/dashboard', tag: `pay-${job._id}`,
  });
  res.json({ ok: true, payment: { status: job.payment.status, utr: job.payment.utr || null } });
}));

// Web Push public key (customer + shop pages subscribe with it)
router.get('/push-key', (_req, res) => res.json({ enabled: push.enabled(), publicKey: push.publicKey() }));

// Customer: "Notify Me When Printed" (works with the phone locked). Needs the order access key.
router.post('/jobs/:id/push', uploadLimiter, asyncHandler(async (req, res) => {
  const job = await findCustomerJob(req.params.id, req.body?.key);
  const ok = await push.save({ subscription: req.body?.subscription, job: job._id, days: 2 });
  res.json({ ok });
}));

// Dev only: serves public files (UPI QR) when STORAGE_DRIVER=local
router.get('/media/:id', asyncHandler(async (req, res) => {
  if (!['local', 'memory'].includes(storage.driverName())) throw new HttpError(404, 'Not Found');
  const id = req.params.id;
  const s = await Setting.getPayment();
  if (s.upiQr?.publicId !== id && !(await Shop.exists({ 'pricing.upiQr.publicId': id }))) throw new HttpError(404, 'Not Found');
  const stream = await storage.download({ publicId: id, storageProvider: storage.driverName() });
  res.type(id.split('.').pop());
  stream.pipe(res);
}));

module.exports = router;

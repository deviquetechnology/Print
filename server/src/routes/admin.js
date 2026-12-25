const express = require('express');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError, escapeRegex } = require('../utils/http');
const { activationCode } = require('../utils/codes');
const { istDateString } = require('../utils/time');
const { requireAuth, requireRole } = require('../middleware/auth');
const { imageUpload, verifyMagic } = require('../middleware/upload');
const { Shop, User, Plan, Coupon, ActivationCode, Payment, Subscription, Job, Setting } = require('../models');
const { addSubscription, adjustSubscription, subscriptionStatus } = require('../services/subscription');
const { uniqueSlug } = require('./auth');
const { deleteJobFiles } = require('../services/cleanup');
const { completePayment } = require('../services/payments');
const storage = require('../services/storage');

const router = express.Router();
router.use(requireAuth, requireRole('superadmin'));

const page = (req) => {
  const p = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  return { p, limit, skip: (p - 1) * limit };
};

// ---------------- Stats ----------------
router.get('/stats', asyncHandler(async (_req, res) => {
  const now = new Date();
  const [shops, activeSubs, revenueAgg, jobsToday, pendingPayments, suspended] = await Promise.all([
    Shop.countDocuments(),
    Shop.countDocuments({ subscriptionEndsAt: { $gt: now }, status: 'active' }),
    Payment.aggregate([{ $match: { status: 'paid' } }, { $group: { _id: '$method', total: { $sum: '$amount' }, count: { $sum: 1 } } }]),
    Job.countDocuments({ tokenDate: istDateString(now) }),
    Payment.countDocuments({ status: 'pending' }),
    Shop.countDocuments({ status: 'suspended' }),
  ]);
  const revenue = revenueAgg.reduce((s, r) => s + r.total, 0);
  res.json({ shops, activeSubs, revenue: Math.round(revenue * 100) / 100, revenueByMethod: revenueAgg, jobsToday, pendingPayments, suspended });
}));

// ---------------- Shops ----------------
router.get('/shops', asyncHandler(async (req, res) => {
  const { p, limit, skip } = page(req);
  const filter = {};
  const q = String(req.query.q || '').trim();
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    const owners = await User.find({ $or: [{ email: rx }, { name: rx }, { phone: rx }] }).select('_id');
    filter.$or = [{ name: rx }, { slug: rx }, { city: rx }, { phone: rx }, { owner: { $in: owners.map((o) => o._id) } }];
  }
  const now = new Date();
  if (req.query.status === 'suspended') filter.status = 'suspended';
  if (req.query.status === 'active') { filter.status = 'active'; filter.subscriptionEndsAt = { $gt: now }; }
  if (req.query.status === 'expired') filter.$and = [{ $or: [{ subscriptionEndsAt: null }, { subscriptionEndsAt: { $lte: now } }] }];
  const [items, total] = await Promise.all([
    Shop.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('owner', 'name email phone').populate('currentPlan', 'name').lean(),
    Shop.countDocuments(filter),
  ]);
  res.json({ items: items.map((s) => ({ ...s, subscription: subscriptionStatus(s) })), total, page: p, limit });
}));

router.get('/shops/:id', asyncHandler(async (req, res) => {
  const shop = await Shop.findById(req.params.id).populate('owner', 'name email phone lastLoginAt').populate('currentPlan', 'name');
  if (!shop) throw new HttpError(404, 'Shop Not Found');
  const [subscriptions, payments, jobsTotal, jobsToday] = await Promise.all([
    Subscription.find({ shop: shop._id }).sort({ createdAt: -1 }).limit(50).populate('plan', 'name').lean(),
    Payment.find({ shop: shop._id }).sort({ createdAt: -1 }).limit(50).select('-razorpaySignature').lean(),
    Job.countDocuments({ shop: shop._id }),
    Job.countDocuments({ shop: shop._id, tokenDate: istDateString() }),
  ]);
  res.json({ shop: { ...shop.toJSON(), subscription: subscriptionStatus(shop) }, subscriptions, payments, jobsTotal, jobsToday });
}));

router.patch('/shops/:id/status', validate(S.z.object({ status: S.z.enum(['active', 'suspended']) })), asyncHandler(async (req, res) => {
  const shop = await Shop.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
  if (!shop) throw new HttpError(404, 'Shop Not Found');
  res.json({ shop });
}));

router.post('/shops/:id/extend', validate(S.extend), asyncHandler(async (req, res) => {
  if (!(await Shop.exists({ _id: req.params.id }))) throw new HttpError(404, 'Shop Not Found');
  const { shop, subscription } = await addSubscription({
    shopId: req.params.id, days: req.body.days, source: 'admin', note: req.body.note || `Manual extend ${req.body.days} days`, createdBy: req.user._id,
  });
  res.json({ subscription, status: subscriptionStatus(shop) });
}));

// Add (+N) or remove (-N) membership days. Removing never goes below now (then it is expired).
router.post('/shops/:id/adjust', validate(S.adjustDays), asyncHandler(async (req, res) => {
  if (!(await Shop.exists({ _id: req.params.id }))) throw new HttpError(404, 'Shop Not Found');
  const r = await adjustSubscription({ shopId: req.params.id, days: req.body.days, note: req.body.note, createdBy: req.user._id });
  res.json({ subscription: r.subscription, status: subscriptionStatus(r.shop) });
}));

// Superadmin adds a shop manually (owner login + shop, optional plan)
router.post('/shops', validate(S.adminCreateShop), asyncHandler(async (req, res) => {
  const { ownerName, shopName, email, phone, password, city, address, planId } = req.body;
  if (await User.exists({ email })) throw new HttpError(409, 'Email Already Registered', 'EMAIL_TAKEN');
  const plan = planId ? await Plan.findById(planId) : null;
  if (planId && !plan) throw new HttpError(404, 'Plan Not Found');
  const user = new User({ name: ownerName, email, phone, role: 'shopkeeper' });
  await user.setPassword(password);
  const shop = new Shop({ name: shopName, slug: await uniqueSlug(shopName), owner: user._id, phone, city, address });
  user.shop = shop._id;
  await user.save();
  try {
    await shop.save();
  } catch (e) {
    await User.deleteOne({ _id: user._id });
    throw e;
  }
  let status = subscriptionStatus(shop);
  if (plan) {
    const r = await addSubscription({ shopId: shop._id, plan, days: plan.durationDays, source: 'admin', note: `Added by superadmin with plan: ${plan.name}`, createdBy: req.user._id });
    status = subscriptionStatus(r.shop);
  }
  res.status(201).json({ shop: { _id: shop._id, name: shop.name, slug: shop.slug, subscription: status }, owner: { _id: user._id, email: user.email } });
}));

// Delete a shop account: shop, owner login, jobs + their files, QR image. Payment records are kept but anonymised.
router.delete('/shops/:id', asyncHandler(async (req, res) => {
  const shop = await Shop.findById(req.params.id);
  if (!shop) throw new HttpError(404, 'Shop Not Found');
  if (String(req.query.confirm || '') !== shop.slug) throw new HttpError(400, 'Confirmation Does Not Match The Shop Link', 'CONFIRM_MISMATCH');
  const jobs = await Job.find({ shop: shop._id });
  let fileErrors = 0;
  for (const job of jobs) {
    // eslint-disable-next-line no-await-in-loop
    if (!job.filesDeleted || job.payment?.screenshot?.publicId) { const ok = await deleteJobFiles(job); if (!ok) fileErrors += 1; }
  }
  if (shop.pricing?.upiQr?.publicId) await storage.destroy({ resourceType: 'image', deliveryType: 'upload', ...shop.pricing.upiQr.toObject() }).catch(() => { fileErrors += 1; });
  const pays = await Payment.find({ shop: shop._id, 'screenshot.publicId': { $exists: true } });
  for (const p of pays) {
    // eslint-disable-next-line no-await-in-loop
    await storage.destroy(p.screenshot).catch(() => { fileErrors += 1; });
  }
  const label = `Deleted Shop #${String(shop._id).slice(-6)}`;
  const payRes = await Payment.updateMany({ shop: shop._id }, { $set: { shopDeleted: true, shopLabel: label }, $unset: { screenshot: 1 } });
  const [jobsDel] = await Promise.all([
    Job.deleteMany({ shop: shop._id }),
    Subscription.deleteMany({ shop: shop._id }),
    User.deleteMany({ $or: [{ _id: shop.owner }, { shop: shop._id }], role: 'shopkeeper' }),
  ]);
  await Shop.deleteOne({ _id: shop._id });
  res.json({ ok: true, deleted: { jobs: jobsDel.deletedCount, paymentsKept: payRes.modifiedCount }, fileErrors });
}));

router.post('/shops/:id/assign-plan', validate(S.assignPlan), asyncHandler(async (req, res) => {
  const plan = await Plan.findById(req.body.planId);
  if (!plan) throw new HttpError(404, 'Plan Not Found');
  if (!(await Shop.exists({ _id: req.params.id }))) throw new HttpError(404, 'Shop Not Found');
  const { shop, subscription } = await addSubscription({
    shopId: req.params.id, plan, days: plan.durationDays, source: 'admin', note: req.body.note || `Plan assigned: ${plan.name}`, createdBy: req.user._id,
  });
  res.json({ subscription, status: subscriptionStatus(shop) });
}));

// ---------------- Plans ----------------
router.get('/plans', asyncHandler(async (_req, res) => {
  res.json({ plans: await Plan.find().sort({ sortOrder: 1, priceInr: 1 }).lean() });
}));
router.post('/plans', validate(S.plan), asyncHandler(async (req, res) => {
  res.status(201).json({ plan: await Plan.create(req.body) });
}));
router.put('/plans/:id', validate(S.plan.partial()), asyncHandler(async (req, res) => {
  const plan = await Plan.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
  if (!plan) throw new HttpError(404, 'Plan Not Found');
  res.json({ plan });
}));
router.delete('/plans/:id', asyncHandler(async (req, res) => {
  // Plans in use are disabled instead of deleted to keep history intact
  const used = await Promise.all([Subscription.exists({ plan: req.params.id }), Payment.exists({ plan: req.params.id }), ActivationCode.exists({ plan: req.params.id })]);
  if (used.some(Boolean)) {
    await Plan.findByIdAndUpdate(req.params.id, { active: false });
    return res.json({ ok: true, disabled: true });
  }
  await Plan.findByIdAndDelete(req.params.id);
  return res.json({ ok: true, deleted: true });
}));

// ---------------- Coupons ----------------
router.get('/coupons', asyncHandler(async (_req, res) => {
  res.json({ coupons: await Coupon.find().sort({ createdAt: -1 }).lean() });
}));
router.post('/coupons', validate(S.coupon), asyncHandler(async (req, res) => {
  res.status(201).json({ coupon: await Coupon.create(req.body) });
}));
router.put('/coupons/:id', validate(S.coupon.partial()), asyncHandler(async (req, res) => {
  const coupon = await Coupon.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
  if (!coupon) throw new HttpError(404, 'Coupon Not Found');
  res.json({ coupon });
}));
router.delete('/coupons/:id', asyncHandler(async (req, res) => {
  await Coupon.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
}));

// ---------------- Activation codes ----------------
function codeFilter(req) {
  const f = {};
  if (req.query.batch) f.batch = String(req.query.batch);
  if (req.query.plan && /^[a-f0-9]{24}$/i.test(String(req.query.plan))) f.plan = String(req.query.plan);
  if (req.query.q) f.code = new RegExp(escapeRegex(String(req.query.q).toUpperCase()));
  if (req.query.status === 'unused') f.usedCount = 0;
  if (req.query.status === 'used') f.usedCount = { $gt: 0 };
  return f;
}

router.get('/codes', asyncHandler(async (req, res) => {
  const { p, limit, skip } = page(req);
  const f = codeFilter(req);
  const [items, total] = await Promise.all([
    ActivationCode.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('plan', 'name durationDays').populate('redemptions.shop', 'name slug').lean(),
    ActivationCode.countDocuments(f),
  ]);
  res.json({ items, total, page: p, limit });
}));

router.post('/codes/generate', validate(S.codeGenerate), asyncHandler(async (req, res) => {
  const plan = await Plan.findById(req.body.planId);
  if (!plan) throw new HttpError(404, 'Plan Not Found');
  const batch = `B${Date.now().toString(36).toUpperCase()}`;
  const docs = [];
  const seen = new Set();
  while (docs.length < req.body.count) {
    const code = activationCode(req.body.prefix);
    if (!seen.has(code)) {
      seen.add(code);
      docs.push({ code, plan: plan._id, maxUses: req.body.maxUses, expiresAt: req.body.expiresAt, note: req.body.note, batch, createdBy: req.user._id });
    }
  }
  const created = await ActivationCode.insertMany(docs, { ordered: false });
  res.status(201).json({ batch, count: created.length, codes: created.map((c) => c.code) });
}));

router.get('/codes/export.csv', asyncHandler(async (req, res) => {
  const items = await ActivationCode.find(codeFilter(req)).sort({ createdAt: -1 }).limit(20000).populate('plan', 'name durationDays').lean();
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // CSV injection guard
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const rows = [['Code', 'Plan', 'Days', 'Max Uses', 'Used', 'Expires At', 'Active', 'Batch', 'Note', 'Created At']];
  items.forEach((c) => rows.push([c.code, c.plan?.name, c.plan?.durationDays, c.maxUses, c.usedCount, c.expiresAt ? new Date(c.expiresAt).toISOString() : '', c.active ? 'Yes' : 'No', c.batch, c.note, new Date(c.createdAt).toISOString()]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="activation-codes-${Date.now()}.csv"`);
  res.send(`\uFEFF${rows.map((r) => r.map(esc).join(',')).join('\n')}`);
}));

router.patch('/codes/:id', validate(S.z.object({ active: S.z.boolean() })), asyncHandler(async (req, res) => {
  const code = await ActivationCode.findByIdAndUpdate(req.params.id, { active: req.body.active }, { new: true });
  if (!code) throw new HttpError(404, 'Code Not Found');
  res.json({ code });
}));

// ---------------- Payments ----------------
router.get('/payments', asyncHandler(async (req, res) => {
  const { p, limit, skip } = page(req);
  const f = {};
  if (req.query.status) f.status = String(req.query.status);
  else f.status = { $ne: 'created' };
  if (req.query.method) f.method = String(req.query.method);
  const [items, total] = await Promise.all([
    Payment.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('shop', 'name slug phone').populate('reviewedBy', 'name').select('-razorpaySignature').lean(),
    Payment.countDocuments(f),
  ]);
  res.json({ items: items.map((i) => ({ ...i, hasScreenshot: !!i.screenshot?.publicId, screenshot: undefined })), total, page: p, limit });
}));

router.get('/payments/:id/screenshot', asyncHandler(async (req, res) => {
  const pay = await Payment.findById(req.params.id);
  if (!pay || !pay.screenshot?.publicId) throw new HttpError(404, 'Screenshot Not Found');
  const stream = await storage.download(pay.screenshot);
  res.setHeader('Content-Type', pay.screenshot.mimeType || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, no-store');
  stream.pipe(res);
}));

router.post('/payments/:id/approve', asyncHandler(async (req, res) => {
  const pay = await Payment.findById(req.params.id);
  if (!pay) throw new HttpError(404, 'Payment Not Found');
  if (pay.method !== 'upi' || pay.status !== 'pending') throw new HttpError(400, 'Only Pending UPI Payments Can Be Approved');
  const r = await completePayment({ _id: pay._id, status: 'pending' }, { reviewedBy: req.user._id, reviewedAt: new Date() });
  if (r.alreadyDone) throw new HttpError(409, 'Already Approved');
  res.json({ ok: true, payment: r.payment, status: r.shop ? subscriptionStatus(r.shop) : null });
}));

router.post('/payments/:id/reject', validate(S.reject), asyncHandler(async (req, res) => {
  const pay = await Payment.findOneAndUpdate(
    { _id: req.params.id, method: 'upi', status: 'pending' },
    { $set: { status: 'rejected', rejectReason: req.body.reason, reviewedBy: req.user._id, reviewedAt: new Date() } },
    { new: true }
  );
  if (!pay) throw new HttpError(400, 'Only Pending UPI Payments Can Be Rejected');
  res.json({ ok: true, payment: pay });
}));

// ---------------- Settings ----------------
router.get('/settings', asyncHandler(async (_req, res) => {
  const s = await Setting.getPayment();
  res.json({
    settings: s,
    env: {
      razorpayKeysPresent: !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      razorpayWebhookSecretPresent: !!process.env.RAZORPAY_WEBHOOK_SECRET,
      storage: storage.driverName(),
    },
  });
}));

router.put('/settings', validate(S.settings), asyncHandler(async (req, res) => {
  const s = await Setting.getPayment();
  Object.assign(s, req.body);
  if (s.upiEnabled && !s.upiId) throw new HttpError(400, 'Set A UPI Id Before Enabling UPI');
  await s.save();
  res.json({ settings: s });
}));

router.post('/settings/upi-qr', imageUpload.single('qr'), verifyMagic, asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Please Choose A QR Image');
  const s = await Setting.getPayment();
  const meta = await storage.upload({ buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype, folder: 'settings', isPrivate: false });
  const old = s.upiQr?.publicId ? { ...s.upiQr.toObject() } : null;
  s.upiQr = {
    url: meta.url, publicId: meta.publicId, storageProvider: meta.storageProvider, filePath: meta.filePath,
    resourceType: meta.resourceType, deliveryType: meta.deliveryType,
  };
  await s.save();
  if (old) storage.destroy({ resourceType: 'image', deliveryType: 'upload', ...old }).catch(() => {});
  res.json({ settings: s });
}));

module.exports = router;

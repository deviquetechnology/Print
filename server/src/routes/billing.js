const express = require('express');
const { callExternal } = require('../services/resilience');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { requireAuth, requireRole, loadShop, requireNotSuspended } = require('../middleware/auth');
const { paymentLimiter } = require('../middleware/rateLimit');
const { imageUpload, verifyMagic } = require('../middleware/upload');
const { Plan, Payment, Setting, ActivationCode, Subscription, Shop } = require('../models');
const { quote, reserveCoupon } = require('../services/pricing');
const { addSubscription, subscriptionStatus } = require('../services/subscription');
const { razorpay, verifyCheckoutSignature, completePayment } = require('../services/payments');
const storage = require('../services/storage');
const { env } = require('../config/env');

const router = express.Router();
router.use(requireAuth, requireRole('shopkeeper'), loadShop, requireNotSuspended);

async function enabledMethods() {
  const s = await Setting.getPayment();
  return {
    settings: s,
    methods: {
      razorpay: !!(s.razorpayEnabled && env.razorpay.keyId && env.razorpay.keySecret),
      upi: !!(s.upiEnabled && s.upiId),
      code: !!s.codeEnabled,
    },
  };
}

const quoteView = (q) => ({
  plan: { id: q.plan._id, name: q.plan.name, durationDays: q.plan.durationDays },
  original: q.original, discount: q.discount, amount: q.amount,
  coupon: q.coupon ? { code: q.coupon.code, percent: q.coupon.percent } : null,
});

router.get('/options', asyncHandler(async (req, res) => {
  const { settings, methods } = await enabledMethods();
  const plans = await Plan.find({ active: true }).sort({ sortOrder: 1, priceInr: 1 }).lean();
  res.json({
    methods,
    upi: methods.upi ? { upiId: settings.upiId, payeeName: settings.upiPayeeName, qrUrl: settings.upiQr?.url || null } : null,
    razorpayKeyId: methods.razorpay ? env.razorpay.keyId : null,
    plans,
    trialAvailable: !req.shop.trialUsed,
    subscription: subscriptionStatus(req.shop),
    support: { phone: settings.supportPhone, email: settings.supportEmail },
  });
}));

router.post('/quote', validate(S.quote), asyncHandler(async (req, res) => {
  res.json(quoteView(await quote(req.body.planId, req.body.couponCode, req.shop._id)));
}));

router.post('/trial', validate(S.z.object({ planId: S.objectId })), asyncHandler(async (req, res) => {
  const plan = await Plan.findOne({ _id: req.body.planId, active: true, trialDays: { $gt: 0 } });
  if (!plan) throw new HttpError(400, 'This Plan Has No Free Trial', 'NO_TRIAL');
  const claimed = await Shop.findOneAndUpdate({ _id: req.shop._id, trialUsed: false }, { $set: { trialUsed: true } });
  if (!claimed) throw new HttpError(400, 'Free Trial Already Used', 'TRIAL_USED');
  const { shop } = await addSubscription({ shopId: req.shop._id, plan, days: plan.trialDays, source: 'trial', note: `Trial of ${plan.name}` });
  res.json({ ok: true, subscription: subscriptionStatus(shop) });
}));

function newPaymentDoc(req, q, method, status) {
  return {
    shop: req.shop._id, plan: q.plan._id,
    planSnapshot: { name: q.plan.name, priceInr: q.plan.priceInr, durationDays: q.plan.durationDays },
    method, status, originalAmount: q.original, discountAmount: q.discount, amount: q.amount,
    couponCode: q.coupon ? q.coupon.code : null,
  };
}

// 100% coupon -> nothing to pay, activate directly
async function activateFree(req, q) {
  if (q.coupon) await reserveCoupon(q.coupon.code, req.shop._id);
  const payment = await Payment.create(newPaymentDoc(req, q, 'coupon', 'created'));
  const r = await completePayment({ _id: payment._id });
  return { activated: true, subscription: subscriptionStatus(r.shop) };
}

router.post('/razorpay/order', paymentLimiter, validate(S.quote), asyncHandler(async (req, res) => {
  const q = await quote(req.body.planId, req.body.couponCode, req.shop._id);
  if (q.amount === 0) return res.json(await activateFree(req, q));
  const { methods } = await enabledMethods();
  if (!methods.razorpay) throw new HttpError(400, 'Online Payment Is Not Available Right Now', 'METHOD_DISABLED');
  if (q.amount < 1) throw new HttpError(400, 'Minimum Online Payment Is ₹1', 'AMOUNT_TOO_LOW');
  const payment = await Payment.create(newPaymentDoc(req, q, 'razorpay', 'created'));
  let order;
  try {
    // breaker: if Razorpay is down, fail in ms with a clear message instead of hanging
    order = await callExternal('razorpay', () => razorpay().orders.create({
      amount: Math.round(q.amount * 100), // paise
      currency: 'INR',
      receipt: String(payment._id),
      notes: { paymentId: String(payment._id), shopId: String(req.shop._id), plan: q.plan.name },
    }), { timeout: 15000, retries: 1 });
  } catch (e) {
    await Payment.updateOne({ _id: payment._id }, { $set: { status: 'failed' } });
    console.error('[razorpay] order create failed', e.message);
    throw new HttpError(503, 'Payment Gateway Is Busy. Please Try Again In A Minute Or Use UPI.', 'GATEWAY_DOWN');
  }
  payment.razorpayOrderId = order.id;
  await payment.save();
  return res.json({
    keyId: env.razorpay.keyId,
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
    paymentId: payment._id,
    quote: quoteView(q),
    prefill: { name: req.user.name, email: req.user.email, contact: req.user.phone || req.shop.phone || '' },
    shopName: req.shop.name,
  });
}));

router.post('/razorpay/verify', paymentLimiter, validate(S.razorpayVerify), asyncHandler(async (req, res) => {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body;
  const payment = await Payment.findOne({ razorpayOrderId: orderId, shop: req.shop._id });
  if (!payment) throw new HttpError(404, 'Payment Not Found', 'NOT_FOUND');
  if (!verifyCheckoutSignature(orderId, paymentId, signature)) {
    throw new HttpError(400, 'Payment Verification Failed', 'BAD_SIGNATURE');
  }
  const r = await completePayment(
    { _id: payment._id },
    { razorpayPaymentId: paymentId, razorpaySignature: signature }
  );
  if (!r.shop && !r.alreadyDone) throw new HttpError(409, 'Payment Could Not Be Applied. Please Contact Support.', 'NOT_APPLIED');
  const shop = r.shop || (await Shop.findById(req.shop._id));
  res.json({ ok: true, subscription: subscriptionStatus(shop) });
}));

router.post(
  '/upi',
  paymentLimiter,
  imageUpload.single('screenshot'),
  verifyMagic,
  validate(S.upiPayment),
  asyncHandler(async (req, res) => {
    const { methods } = await enabledMethods();
    if (!methods.upi) throw new HttpError(400, 'UPI Payment Is Not Available Right Now', 'METHOD_DISABLED');
    if (!req.file) throw new HttpError(400, 'Please Upload Payment Screenshot', 'NO_SCREENSHOT');
    const q = await quote(req.body.planId, req.body.couponCode, req.shop._id);
    if (q.amount === 0) return res.json(await activateFree(req, q));
    const utr = req.body.utr.toUpperCase();
    if (await Payment.exists({ utr, status: { $in: ['pending', 'paid'] } })) {
      throw new HttpError(409, 'This UTR Is Already Submitted', 'DUPLICATE_UTR');
    }
    const meta = await storage.upload({
      buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype,
      folder: `payments/${req.shop._id}`, isPrivate: true,
    });
    try {
      const payment = await Payment.create({
        ...newPaymentDoc(req, q, 'upi', 'pending'),
        utr,
        screenshot: {
          publicId: meta.publicId, storageProvider: meta.storageProvider, filePath: meta.filePath,
          resourceType: meta.resourceType, deliveryType: meta.deliveryType, format: meta.format, mimeType: req.file.mimetype,
        },
      });
      require('../services/realtime').emitToAdmin('payment:new', { id: String(payment._id), shopName: req.shop.name, amount: payment.amount });
      return res.status(201).json({ ok: true, payment: { id: payment._id, status: payment.status, amount: payment.amount } });
    } catch (e) {
      await storage.destroy(meta).catch(() => {});
      throw e;
    }
  })
);

router.post('/redeem', paymentLimiter, validate(S.redeem), asyncHandler(async (req, res) => {
  const { methods } = await enabledMethods();
  if (!methods.code) throw new HttpError(400, 'Activation Codes Are Not Available Right Now', 'METHOD_DISABLED');
  const now = new Date();
  // Atomic claim: active, not expired, uses left, and not already used by this shop
  const code = await ActivationCode.findOneAndUpdate(
    {
      code: req.body.code,
      active: true,
      $and: [
        { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
        { $expr: { $lt: ['$usedCount', '$maxUses'] } },
      ],
      'redemptions.shop': { $ne: req.shop._id },
    },
    { $inc: { usedCount: 1 }, $push: { redemptions: { shop: req.shop._id, at: now } } },
    { new: true }
  );
  if (!code) {
    const exists = await ActivationCode.findOne({ code: req.body.code });
    let msg = 'Invalid Activation Code';
    if (exists) {
      if (exists.redemptions.some((r) => String(r.shop) === String(req.shop._id))) msg = 'You Already Used This Code';
      else if (!exists.active) msg = 'Code Is Disabled';
      else if (exists.expiresAt && exists.expiresAt <= now) msg = 'Code Has Expired';
      else msg = 'Code Already Used';
    }
    throw new HttpError(400, msg, 'BAD_CODE');
  }
  const plan = await Plan.findById(code.plan);
  if (!plan) throw new HttpError(400, 'Plan For This Code No Longer Exists', 'BAD_CODE');
  const { shop } = await addSubscription({ shopId: req.shop._id, plan, days: plan.durationDays, source: 'code', activationCode: code.code });
  res.json({ ok: true, plan: { name: plan.name, durationDays: plan.durationDays }, subscription: subscriptionStatus(shop) });
}));

router.get('/history', asyncHandler(async (req, res) => {
  const [payments, subscriptions] = await Promise.all([
    Payment.find({ shop: req.shop._id, status: { $ne: 'created' } }).sort({ createdAt: -1 }).limit(50)
      .select('-razorpaySignature -screenshot').lean(),
    Subscription.find({ shop: req.shop._id }).sort({ createdAt: -1 }).limit(50).populate('plan', 'name').lean(),
  ]);
  res.json({ payments, subscriptions });
}));

module.exports = router;

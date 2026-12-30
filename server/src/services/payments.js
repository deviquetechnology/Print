const crypto = require('crypto');
const mongoose = require('mongoose');
const Razorpay = require('razorpay');
const { env } = require('../config/env');
const { Payment, Plan } = require('../models');
const { addSubscription } = require('./subscription');
const { consumeCoupon } = require('./pricing');

let rzp = null;
function razorpay() {
  if (!env.razorpay.keyId || !env.razorpay.keySecret) return null;
  if (!rzp) rzp = new Razorpay({ key_id: env.razorpay.keyId, key_secret: env.razorpay.keySecret });
  return rzp;
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function verifyCheckoutSignature(orderId, paymentId, signature) {
  if (!env.razorpay.keySecret) return false;
  const expected = crypto.createHmac('sha256', env.razorpay.keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  return safeEqualHex(expected, signature);
}

function verifyWebhookSignature(rawBody, signature) {
  if (!env.razorpay.webhookSecret) return false;
  const expected = crypto.createHmac('sha256', env.razorpay.webhookSecret).update(rawBody).digest('hex');
  return safeEqualHex(expected, signature);
}

/**
 * Marks a payment as paid and adds the subscription in ONE transaction: both happen or neither does.
 * A Razorpay payment marked "failed" (first attempt declined, or 24h cleanup) can still be completed,
 * because every Razorpay caller has already verified the signature.
 */
async function completePayment(paymentFilter, extra = {}) {
  const run = async (session) => {
    const { status: _ignored, ...filter } = paymentFilter;
    const payment = await Payment.findOneAndUpdate(
      { ...filter, $or: [{ status: { $in: ['created', 'pending'] } }, { method: 'razorpay', status: 'failed' }] },
      { $set: { status: 'paid', paidAt: new Date(), ...extra } },
      { new: true, session }
    );
    if (!payment) return null;
    let days = payment.planSnapshot?.durationDays; // what the shop actually bought
    if (!days) days = (await Plan.findById(payment.plan).session(session))?.durationDays;
    const { subscription, shop } = await addSubscription({
      shopId: payment.shop, plan: payment.plan, days, source: payment.method,
      payment: payment._id, createdBy: extra.reviewedBy || null, session,
    });
    payment.subscription = subscription._id;
    await payment.save({ session });
    return { payment, subscription, shop, alreadyDone: false };
  };

  const result = await inTransaction(run);
  if (!result) {
    const existing = await Payment.findOne(paymentFilter);
    return { payment: existing, alreadyDone: existing?.status === 'paid' };
  }
  // outside the transaction: a counter error must never undo a paid plan
  if (result.payment.method !== 'coupon') await consumeCoupon(result.payment.couponCode).catch((e) => console.error('[coupon]', e.message));
  return result;
}

async function inTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let out;
    await session.withTransaction(async () => { out = await fn(session); });
    return out;
  } catch (e) {
    // a single local MongoDB (no replica set) has no transactions. Atlas always has them.
    if (e.code === 20 && !env.isProd) return fn(null);
    throw e;
  } finally {
    await session.endSession();
  }
}

module.exports = { razorpay, verifyCheckoutSignature, verifyWebhookSignature, completePayment };

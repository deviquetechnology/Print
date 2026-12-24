const crypto = require('crypto');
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
 * Marks a payment as paid exactly once (idempotent) and starts / stacks the subscription.
 * Used by Razorpay verify, Razorpay webhook and superadmin approve of manual UPI.
 */
async function completePayment(paymentFilter, extra = {}) {
  const payment = await Payment.findOneAndUpdate(
    { ...paymentFilter, status: { $in: ['created', 'pending'] } },
    { $set: { status: 'paid', paidAt: new Date(), ...extra } },
    { new: true }
  );
  if (!payment) {
    const existing = await Payment.findOne(paymentFilter);
    return { payment: existing, alreadyDone: existing?.status === 'paid' };
  }
  const plan = await Plan.findById(payment.plan);
  const days = plan ? plan.durationDays : payment.planSnapshot.durationDays;
  const { subscription, shop } = await addSubscription({
    shopId: payment.shop,
    plan: payment.plan,
    days,
    source: payment.method,
    payment: payment._id,
    createdBy: extra.reviewedBy || null,
  });
  payment.subscription = subscription._id;
  await payment.save();
  await consumeCoupon(payment.couponCode);
  return { payment, subscription, shop, alreadyDone: false };
}

module.exports = { razorpay, verifyCheckoutSignature, verifyWebhookSignature, completePayment };

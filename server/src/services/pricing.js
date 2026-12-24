const { Plan, Coupon } = require('../models');
const { HttpError } = require('../utils/http');

/**
 * Server side price calculation. The client only sends planId + couponCode,
 * the amount is ALWAYS computed here.
 */
async function quote(planId, couponCode) {
  const plan = await Plan.findOne({ _id: planId, active: true });
  if (!plan) throw new HttpError(404, 'Plan Not Found Or Disabled', 'PLAN_NOT_FOUND');
  const original = Math.round(plan.priceInr * 100) / 100;
  let coupon = null;
  let discount = 0;
  if (couponCode) {
    coupon = await Coupon.findOne({ code: String(couponCode).trim().toUpperCase() });
    if (!coupon) throw new HttpError(400, 'Invalid Coupon Code', 'BAD_COUPON');
    const problem = coupon.isUsable();
    if (problem) throw new HttpError(400, problem, 'BAD_COUPON');
    discount = Math.round(original * coupon.percent) / 100; // 2 decimal INR
  }
  const amount = Math.max(0, Math.round((original - discount) * 100) / 100);
  return { plan, coupon, original, discount, amount };
}

// Count a coupon use once a payment is actually completed
async function consumeCoupon(code) {
  if (!code) return;
  await Coupon.updateOne({ code }, { $inc: { usedCount: 1 } });
}

module.exports = { quote, consumeCoupon };

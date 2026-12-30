const { Plan, Coupon, CouponUse, Payment } = require('../models');
const { HttpError } = require('../utils/http');

/**
 * Server side price calculation. The client only sends planId + couponCode,
 * the amount is ALWAYS computed here.
 */
async function quote(planId, couponCode, shopId) {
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
    // a 100% coupon works once per shop; discount coupons can be reused as before
    if (shopId && coupon.percent === 100 && (await couponUsedByShop(coupon.code, shopId))) throw COUPON_USED();
    discount = Math.round(original * coupon.percent) / 100; // 2 decimal INR
  }
  const amount = Math.max(0, Math.round((original - discount) * 100) / 100);
  return { plan, coupon, original, discount, amount };
}

const COUPON_USED = () => new HttpError(400, 'You Have Already Used This Coupon', 'BAD_COUPON');
const useId = (code, shopId) => `${code}:${shopId}`;

async function couponUsedByShop(code, shopId) {
  return !!(await CouponUse.exists({ _id: useId(code, shopId) }))
    || !!(await Payment.exists({ shop: shopId, couponCode: code, status: { $in: ['pending', 'paid'] } }));
}

// Free (100%) activation: take the use BEFORE giving the plan, so it cannot be repeated or oversold
async function reserveCoupon(code, shopId) {
  try {
    await CouponUse.create({ _id: useId(code, shopId), code, shop: shopId });
  } catch (e) {
    if (e.code === 11000) throw COUPON_USED();
    throw e;
  }
  const ok = await Coupon.findOneAndUpdate(
    { code, $or: [{ maxUses: 0 }, { $expr: { $lt: ['$usedCount', '$maxUses'] } }] },
    { $inc: { usedCount: 1 } }
  );
  if (!ok) {
    await CouponUse.deleteOne({ _id: useId(code, shopId) });
    throw new HttpError(400, 'Coupon Usage Limit Reached', 'BAD_COUPON');
  }
}

// Count a discount coupon once its payment is completed (free ones are counted by reserveCoupon)
async function consumeCoupon(code) {
  if (!code) return;
  await Coupon.updateOne({ code }, { $inc: { usedCount: 1 } });
}

module.exports = { quote, consumeCoupon, reserveCoupon };

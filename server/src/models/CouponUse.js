const mongoose = require('mongoose');

// One row per shop per coupon. The _id makes a second use impossible, even with parallel requests.
const couponUseSchema = new mongoose.Schema(
  { _id: String, code: { type: String, required: true }, shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true } },
  { timestamps: true }
);

module.exports = mongoose.model('CouponUse', couponUseSchema);

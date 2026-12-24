const mongoose = require('mongoose');

const couponSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    percent: { type: Number, required: true, min: 1, max: 100 },
    maxUses: { type: Number, default: 0, min: 0 }, // 0 = unlimited
    usedCount: { type: Number, default: 0 },
    validTill: { type: Date, default: null },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

couponSchema.methods.isUsable = function isUsable(now = new Date()) {
  if (!this.active) return 'Coupon Is Not Active';
  if (this.validTill && this.validTill < now) return 'Coupon Has Expired';
  if (this.maxUses > 0 && this.usedCount >= this.maxUses) return 'Coupon Usage Limit Reached';
  return null;
};

module.exports = mongoose.model('Coupon', couponSchema);

const mongoose = require('mongoose');

// History of every period added to a shop (stacked on top of each other)
const subscriptionSchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    plan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan', default: null },
    source: { type: String, enum: ['razorpay', 'upi', 'code', 'admin', 'trial', 'coupon', 'referral'], required: true },
    days: { type: Number, required: true },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', default: null },
    referral: { type: mongoose.Schema.Types.ObjectId, ref: 'Referral', unique: true, sparse: true },
    activationCode: { type: String, default: null },
    note: { type: String, maxlength: 300 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Subscription', subscriptionSchema);

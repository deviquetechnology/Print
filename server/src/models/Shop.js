const mongoose = require('mongoose');

const shopSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    phone: { type: String, trim: true, maxlength: 15 },
    address: { type: String, trim: true, maxlength: 250 },
    city: { type: String, trim: true, maxlength: 60 },
    // active = allowed by superadmin, suspended = blocked by superadmin
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },
    subscriptionEndsAt: { type: Date, default: null },
    currentPlan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan', default: null },
    trialUsed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

shopSchema.methods.hasActiveSubscription = function hasActiveSubscription(now = new Date()) {
  return !!(this.subscriptionEndsAt && this.subscriptionEndsAt > now);
};
shopSchema.methods.isAcceptingJobs = function isAcceptingJobs(now = new Date()) {
  return this.status === 'active' && this.hasActiveSubscription(now);
};

module.exports = mongoose.model('Shop', shopSchema);

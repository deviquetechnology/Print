const mongoose = require('mongoose');

const referralSchema = new mongoose.Schema(
  {
    referrer: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    referred: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true },
    code: { type: String, required: true, uppercase: true },
    status: { type: String, enum: ['pending', 'processing', 'approved', 'rejected'], default: 'pending', index: true },
    processingAt: { type: Date, default: null },
    rewardDays: { type: Number, min: 1, max: 3650, required: true },
    offerText: { type: String, trim: true, maxlength: 500, default: '' },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
    rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    rejectedAt: { type: Date, default: null },
    rejectReason: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { timestamps: true }
);

referralSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Referral', referralSchema);

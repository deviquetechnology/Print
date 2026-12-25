const mongoose = require('mongoose');

const activationCodeSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    plan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan', required: true },
    maxUses: { type: Number, default: 1, min: 1 },
    usedCount: { type: Number, default: 0 },
    expiresAt: { type: Date, default: null },
    active: { type: Boolean, default: true },
    batch: { type: String, index: true },
    note: { type: String, maxlength: 200 },
    redemptions: [
      {
        shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop' },
        at: { type: Date, default: Date.now },
      },
    ],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

activationCodeSchema.index({ createdAt: -1 }); // admin codes list, newest first

module.exports = mongoose.model('ActivationCode', activationCodeSchema);

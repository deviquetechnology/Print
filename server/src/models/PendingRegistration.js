const mongoose = require('mongoose');

const pendingRegistrationSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true },
    shopName: { type: String, required: true },
    phone: { type: String, default: '' },
    city: { type: String, default: '' },
    address: { type: String, default: '' },
    referralCode: { type: String, trim: true, uppercase: true, default: '' },
    // agreements ticked on the register form: [{ id, version }]
    agreements: [{ _id: false, id: { type: mongoose.Schema.Types.ObjectId, ref: 'Agreement' }, version: Number }],
    passwordHash: { type: String, required: true, select: false },
    otpHash: { type: String, required: true, select: false },
    attempts: { type: Number, default: 0 },
    sendCount: { type: Number, default: 1 },
    sendWindowStartedAt: { type: Date, required: true },
    lastSentAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true }
);

pendingRegistrationSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('PendingRegistration', pendingRegistrationSchema);

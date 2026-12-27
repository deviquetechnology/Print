const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true, maxlength: 15 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['superadmin', 'shopkeeper'], required: true },
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop' },
    active: { type: Boolean, default: true },
    emailVerifiedAt: Date,
    lastLoginAt: Date,
    // bumped on password change / admin logout-all: every older JWT stops working
    tokenVersion: { type: Number, default: 0 },
    activeSessionId: { type: String, select: false, default: null },
    lastLoginDevice: {
      ip: { type: String, maxlength: 64, default: '' },
      browser: { type: String, maxlength: 80, default: 'Unknown browser' },
      device: { type: String, maxlength: 80, default: 'Unknown device' },
      location: { type: String, maxlength: 120, default: 'Location unavailable' },
      userAgent: { type: String, maxlength: 300, default: '' },
      at: Date,
    },
  },
  { timestamps: true }
);

userSchema.methods.setPassword = async function setPassword(plain) {
  this.passwordHash = await bcrypt.hash(plain, 12);
};
userSchema.methods.checkPassword = function checkPassword(plain) {
  return bcrypt.compare(plain, this.passwordHash);
};
userSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.passwordHash;
    delete ret.__v;
    delete ret.tokenVersion;
    delete ret.activeSessionId;
    return ret;
  },
});

module.exports = mongoose.model('User', userSchema);

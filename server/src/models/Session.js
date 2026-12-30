const mongoose = require('mongoose');

// One row per login (every device / browser). The raw session id lives only inside the JWT;
// here we keep its SHA-256 so a database leak can not be used to forge a session.
const sessionSchema = new mongoose.Schema({
  sidHash: { type: String, required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  role: { type: String, enum: ['superadmin', 'shopkeeper'], required: true },
  shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', default: null },
  method: { type: String, enum: ['password', 'google', 'otp', 'register', 'password_change'], default: 'password' },
  ip: { type: String, maxlength: 64, default: '' },
  lastIp: { type: String, maxlength: 64, default: '' },
  browser: { type: String, maxlength: 60, default: 'Unknown browser' },
  browserVersion: { type: String, maxlength: 20, default: '' },
  os: { type: String, maxlength: 40, default: 'Unknown OS' },
  deviceType: { type: String, enum: ['desktop', 'mobile', 'tablet', 'unknown'], default: 'unknown' },
  device: { type: String, maxlength: 80, default: 'Unknown device' },
  location: { type: String, maxlength: 120, default: 'Location unavailable' },
  userAgent: { type: String, maxlength: 300, default: '' },
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
  // set when the session stops working
  endedAt: { type: Date, default: null },
  endReason: { type: String, enum: [null, 'logout', 'replaced', 'revoked', 'revoked_all', 'password_changed', 'password_reset', 'suspended', 'expired'], default: null },
  endedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  endNote: { type: String, maxlength: 200, default: '' },
  // Mongo TTL: removed automatically 30 days after it ended / expired
  purgeAt: { type: Date, required: true },
}, { versionKey: false });

sessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ endedAt: 1, lastSeenAt: -1 });
sessionSchema.index({ user: 1, endedAt: 1 });

module.exports = mongoose.model('Session', sessionSchema);

const mongoose = require('mongoose');

// Security / admin audit trail shown on Super Admin -> Sessions & Activity. Kept 90 days.
const ACTIONS = [
  'login', 'login_failed', 'login_otp_sent', 'logout', 'register',
  'session_replaced', 'session_revoked', 'sessions_revoked_all',
  'password_changed', 'password_reset',
  'shop_suspended', 'shop_activated',
];

const activitySchema = new mongoose.Schema({
  action: { type: String, enum: ACTIONS, required: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorRole: { type: String, default: '' },
  target: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', default: null },
  session: { type: mongoose.Schema.Types.ObjectId, ref: 'Session', default: null },
  ip: { type: String, maxlength: 64, default: '' },
  device: { type: String, maxlength: 120, default: '' },
  note: { type: String, maxlength: 240, default: '' },
  createdAt: { type: Date, default: Date.now, expires: 90 * 24 * 3600 },
}, { versionKey: false });

activitySchema.index({ createdAt: -1 });
activitySchema.index({ target: 1, createdAt: -1 });
activitySchema.index({ action: 1, createdAt: -1 });

module.exports = mongoose.model('ActivityLog', activitySchema);
module.exports.ACTIONS = ACTIONS;

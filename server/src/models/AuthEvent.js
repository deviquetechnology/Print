const mongoose = require('mongoose');

const authEventSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['login', 'logout'], required: true },
  ip: { type: String, maxlength: 64, default: '' },
  createdAt: { type: Date, default: Date.now, expires: 172800 },
}, { versionKey: false });

authEventSchema.index({ user: 1, type: 1, createdAt: -1 });
module.exports = mongoose.model('AuthEvent', authEventSchema);

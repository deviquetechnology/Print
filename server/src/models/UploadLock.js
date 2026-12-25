const mongoose = require('mongoose');

// One row per (shop, Idempotency-Key). Insert = claim; job set when the upload finished.
const uploadLockSchema = new mongoose.Schema({
  _id: String, // `${shopId}:${key}`
  job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', default: null },
  expireAt: { type: Date, required: true },
}, { timestamps: true });
uploadLockSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('UploadLock', uploadLockSchema);

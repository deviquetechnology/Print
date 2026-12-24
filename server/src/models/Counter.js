const mongoose = require('mongoose');

// Atomic counters, e.g. daily token number per shop
const counterSchema = new mongoose.Schema({
  _id: String,
  seq: { type: Number, default: 0 },
  expireAt: { type: Date },
});
counterSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

counterSchema.statics.next = async function next(key, expireAt) {
  const doc = await this.findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 }, $setOnInsert: { expireAt } },
    { upsert: true, new: true }
  );
  return doc.seq;
};

module.exports = mongoose.model('Counter', counterSchema);

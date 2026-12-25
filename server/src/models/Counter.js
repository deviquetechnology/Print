const mongoose = require('mongoose');

// Atomic counters, e.g. daily token number per shop
const counterSchema = new mongoose.Schema({
  _id: String,
  seq: { type: Number, default: 0 },
  expireAt: { type: Date },
});
counterSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

// $inc is atomic -> every caller gets a different number. Two parallel FIRST upserts of the same
// key can raise E11000 on _id; the loser simply retries (the doc exists then).
counterSchema.statics.next = async function next(key, expireAt) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const doc = await this.findOneAndUpdate(
        { _id: key },
        { $inc: { seq: 1 }, $setOnInsert: { expireAt } },
        { upsert: true, new: true }
      );
      return doc.seq;
    } catch (e) {
      if (e.code !== 11000 || attempt >= 3) throw e;
    }
  }
};

module.exports = mongoose.model('Counter', counterSchema);

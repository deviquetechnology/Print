const mongoose = require('mongoose');

const planSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    priceInr: { type: Number, required: true, min: 0 },
    durationDays: { type: Number, required: true, min: 1, max: 3650 },
    features: { type: String, default: '', maxlength: 2000 }, // one feature per line
    trialDays: { type: Number, default: 0, min: 0, max: 90 },
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Plan', planSchema);

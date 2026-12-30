const mongoose = require('mongoose');

/**
 * One line per job for the shop's Earnings Report (daily / monthly, PDF / Excel).
 * Job records are purged a few days after their files expire, so the report reads these lines instead.
 * No files, no phone number, no screenshots: only what the report needs.
 */
const earningEntrySchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, unique: true },
    day: { type: String, required: true }, // YYYY-MM-DD (IST, same as the job token date)
    token: Number,
    origin: { type: String, enum: ['customer', 'shop'], default: 'customer' },
    customerName: { type: String, default: '' },
    jobAt: Date, // when the job came in
    files: { type: Number, default: 0 },
    bwPages: { type: Number, default: 0 }, // printed pages (sides) x copies
    colorPages: { type: Number, default: 0 },
    pagesUnknown: { type: Boolean, default: false }, // some file had no page count (.doc)
    bwAmount: { type: Number, default: 0 }, // rate card price of B&W files
    colorAmount: { type: Number, default: 0 }, // rate card price of colour files
    servicesAmount: { type: Number, default: 0 }, // lamination, binding...
    amount: { type: Number, default: 0 }, // final bill (incl. a hand-typed amount)
    payStatus: { type: String, default: 'none' }, // none | unpaid | claimed | verified | at_shop
    payMethod: { type: String, enum: ['upi', 'cash', null], default: null }, // only when verified
    paidAt: Date,
    deleted: { type: Boolean, default: false }, // job deleted by the shop
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true }
);

earningEntrySchema.index({ shop: 1, day: 1 });
earningEntrySchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('EarningEntry', earningEntrySchema);

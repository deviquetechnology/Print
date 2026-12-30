const mongoose = require('mongoose');

const fileSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true },
    storageProvider: String,
    filePath: String,
    resourceType: { type: String, default: 'raw' }, // image | raw
    deliveryType: { type: String, default: 'private' },
    format: String,
    originalName: { type: String, required: true },
    mimeType: String,
    size: Number,
    options: {
      copies: { type: Number, default: 1, min: 1, max: 500 },
      color: { type: String, enum: ['bw', 'color'], default: 'bw' },
      sides: { type: String, enum: ['single', 'double'], default: 'single' },
      pageRange: { type: String, default: '' }, // '' = all pages, e.g. "1-3,5"
      paperSize: { type: String, enum: ['A4', 'A3', 'A5', 'Letter', 'Legal'], default: 'A4' },
    },
    // Per-file print formatting override set by the shopkeeper (null = use shop default)
    printSettings: {
      fontSize: { type: Number, default: null },
      lineHeight: { type: Number, default: null },
      margin: { type: String, enum: ['none', 'narrow', 'normal', 'wide', null], default: null },
      scale: { type: String, enum: ['fit', 'actual', 'custom', null], default: null },
      customScale: { type: Number, default: null },
      orientation: { type: String, enum: ['auto', 'portrait', 'landscape', null], default: null },
    },
    totalPages: { type: Number, default: null }, // pages in the document (null = unknown, e.g. .doc)
    pagesEstimated: { type: Boolean, default: false }, // true for .docx / .txt (estimate)
    pages: { type: Number, default: null }, // pages to print after page range
    price: { type: Number, default: null }, // INR for this file (pages x copies x rate), server computed
  },
  { _id: true }
);

const jobSchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    origin: { type: String, enum: ['customer', 'shop'], default: 'customer', index: true },
    token: { type: Number, required: true }, // daily token per shop, e.g. 7
    tokenDate: { type: String, required: true }, // YYYY-MM-DD (IST)
    accessKey: { type: String, required: true, select: false }, // lets customer check status
    idempotencyKey: { type: String, select: false }, // client key: retries / double clicks create only 1 job
    customerName: { type: String, trim: true, maxlength: 60, default: '' },
    customerPhone: { type: String, trim: true, maxlength: 15, default: '' },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    files: { type: [fileSchema], validate: (v) => v.length > 0 },
    status: {
      type: String,
      enum: ['pending', 'printed', 'done', 'expired', 'deleted'],
      default: 'pending',
      index: true,
    },
    // hours the files are kept (0.25 = 15 minutes). Old jobs may have 1 / 1.5 / 6 / 12 / 24
    retentionHours: { type: Number, min: 0.05, max: 24, default: 0.25 },
    expiresAt: { type: Date, required: true, index: true },
    filesDeleted: { type: Boolean, default: false, index: true },
    // Price is always computed on the server from the shop's rate card
    amount: { type: Number, default: null }, // INR total of priced files (null = pricing off)
    pricePartial: { type: Boolean, default: false }, // some file (e.g. .doc) priced at shop
    amountManual: { type: Boolean, default: false }, // true = shopkeeper typed the final amount by hand
    // Extra services from the shop's catalogue (lamination, binding, spiral, photo prints, passport photos...)
    services: {
      type: [{
        _id: false,
        key: String,
        name: String,
        unit: String,
        qty: { type: Number, min: 1, max: 500 },
        unitPrice: Number, // rate when added (server side)
        price: Number, // qty x unitPrice
      }],
      default: [],
    },
    payment: {
      // none = nothing to pay / pricing off, unpaid, claimed = customer says paid (UTR), verified = shop checked, at_shop = will pay at counter
      status: { type: String, enum: ['none', 'unpaid', 'claimed', 'verified', 'at_shop'], default: 'none', index: true },
      utr: { type: String, trim: true, default: null },
      screenshot: { publicId: String, storageProvider: String, filePath: String, resourceType: String, deliveryType: String, format: String, mimeType: String },
      claimedAt: Date,
      verifiedAt: Date,
      // how the shop got the money when it verified: upi | cash (null = not paid yet / old job)
      method: { type: String, enum: ['upi', 'cash', null], default: null },
    },
    printedAt: Date,
    doneAt: Date,
    // Mongo TTL: record auto-removed some days after files expire
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true }
);

jobSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
jobSchema.index({ shop: 1, createdAt: -1 });
jobSchema.index({ shop: 1, tokenDate: 1, token: 1 }, { unique: true });
jobSchema.index({ shop: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
jobSchema.index({ shop: 1, status: 1, expiresAt: 1 }); // dashboard lists
jobSchema.index({ shop: 1, status: 1, createdAt: -1 }); // dashboard lists sorted newest first (status tabs)
jobSchema.index({ expiresAt: 1, filesDeleted: 1 }); // cleanup cron

jobSchema.methods.isDownloadable = function isDownloadable(now = new Date()) {
  return !this.filesDeleted && this.expiresAt > now && !['expired', 'deleted'].includes(this.status);
};

// Earnings report: every saved job is copied into a small ledger line (EarningEntry) that outlives the job purge.
// Lazy require avoids a load cycle (services/earnings needs this model).
jobSchema.post('save', (doc) => {
  require('../services/earnings').syncJob(doc).catch((e) => console.error('[earnings] sync failed', e.message));
});

module.exports = mongoose.model('Job', jobSchema);

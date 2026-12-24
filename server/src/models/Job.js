const mongoose = require('mongoose');

const fileSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true },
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
  },
  { _id: true }
);

const jobSchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    token: { type: Number, required: true }, // daily token per shop, e.g. 7
    tokenDate: { type: String, required: true }, // YYYY-MM-DD (IST)
    accessKey: { type: String, required: true, select: false }, // lets customer check status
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
    retentionHours: { type: Number, enum: [1, 6, 12, 24], default: 24 },
    expiresAt: { type: Date, required: true, index: true },
    filesDeleted: { type: Boolean, default: false, index: true },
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

jobSchema.methods.isDownloadable = function isDownloadable(now = new Date()) {
  return !this.filesDeleted && this.expiresAt > now && !['expired', 'deleted'].includes(this.status);
};

module.exports = mongoose.model('Job', jobSchema);

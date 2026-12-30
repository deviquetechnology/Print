const mongoose = require('mongoose');

/**
 * Agreement / policy text shown on the Register page (Terms, Privacy, Acceptable Use ...).
 * Super Admin can create, edit, activate / deactivate and delete them.
 * Editing the title or text publishes a NEW version: every shop must accept it again
 * (old acceptance records are never changed).
 */
const agreementSchema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 80 },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    content: { type: String, required: true, maxlength: 50000 },
    version: { type: Number, default: 1, min: 1 },
    active: { type: Boolean, default: true },
    required: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    publishedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

agreementSchema.index({ active: 1, sortOrder: 1 });

module.exports = mongoose.model('Agreement', agreementSchema);

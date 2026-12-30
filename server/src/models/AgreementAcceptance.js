const mongoose = require('mongoose');

// Immutable record: which account accepted which agreement version, when, from where.
const agreementAcceptanceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    agreement: { type: mongoose.Schema.Types.ObjectId, ref: 'Agreement', required: true },
    slug: { type: String, required: true },
    title: { type: String, required: true },
    version: { type: Number, required: true },
    ip: { type: String, maxlength: 64, default: '' },
    userAgent: { type: String, maxlength: 300, default: '' },
    acceptedAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

agreementAcceptanceSchema.index({ user: 1, agreement: 1, version: 1 }, { unique: true });
agreementAcceptanceSchema.index({ agreement: 1 });

module.exports = mongoose.model('AgreementAcceptance', agreementAcceptanceSchema);

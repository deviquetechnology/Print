const mongoose = require('mongoose');

// Singleton document holding payment method settings (key = 'payment')
const settingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    razorpayEnabled: { type: Boolean, default: false },
    upiEnabled: { type: Boolean, default: false },
    codeEnabled: { type: Boolean, default: true },
    referralEnabled: { type: Boolean, default: false },
    referralRewardDays: { type: Number, min: 1, max: 3650, default: 7 },
    referralOfferText: { type: String, trim: true, maxlength: 500, default: 'Refer another print shop and earn free subscription days after admin verification.' },
    upiId: { type: String, trim: true, default: '' },
    upiPayeeName: { type: String, trim: true, default: 'Devique Technology' },
    upiQr: {
      url: String,
      publicId: String,
      storageProvider: String,
      filePath: String,
      resourceType: String,
      deliveryType: String,
    },
    supportPhone: { type: String, default: '' },
    supportEmail: { type: String, default: 'info@deviquetechnology.in' },
  },
  { timestamps: true }
);

settingSchema.statics.getPayment = async function getPayment() {
  let s = await this.findOne({ key: 'payment' });
  if (!s) s = await this.create({ key: 'payment' });
  return s;
};

module.exports = mongoose.model('Setting', settingSchema);

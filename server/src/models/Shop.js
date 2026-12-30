const mongoose = require('mongoose');

const shopSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    phone: { type: String, trim: true, maxlength: 15 },
    address: { type: String, trim: true, maxlength: 250 },
    city: { type: String, trim: true, maxlength: 60 },
    // active = allowed by superadmin, suspended = blocked by superadmin
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },
    suspendedAt: { type: Date, default: null },
    suspendedReason: { type: String, trim: true, maxlength: 240, default: '' },
    suspendedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    subscriptionEndsAt: { type: Date, default: null },
    currentPlan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan', default: null },
    trialUsed: { type: Boolean, default: false },
    // Customer pricing + UPI payment, controlled by the shopkeeper
    pricing: {
      showPrice: { type: Boolean, default: false },
      acceptUpi: { type: Boolean, default: false },
      // when the customer sees the price + Pay button: right after upload, or only after the shop prints
      paymentWhen: { type: String, enum: ['upload', 'after_print'], default: 'upload' },
      // false = customer never sees the bill / Pay box (shop collects its own way)
      showBill: { type: Boolean, default: true },
      // which ways to pay the customer sees (shopkeeper's choice)
      payMethods: {
        upiApp: { type: Boolean, default: true }, // "Pay With GPay / PhonePe / Paytm" buttons (amount pre-filled)
        qr: { type: Boolean, default: true }, // QR with the exact amount + Download QR
        shopQr: { type: Boolean, default: true }, // shop's own printed UPI QR image
        cash: { type: Boolean, default: true }, // "Pay At Counter"
      },
      mode: { type: String, enum: ['simple', 'perSize'], default: 'simple' },
      // INR per printed page (per side). simple mode uses only A4 + otherSizeExtra
      rates: {
        A4: { bwSingle: { type: Number, default: 0 }, bwDouble: { type: Number, default: 0 }, colorSingle: { type: Number, default: 0 }, colorDouble: { type: Number, default: 0 } },
        A3: { bwSingle: { type: Number, default: 0 }, bwDouble: { type: Number, default: 0 }, colorSingle: { type: Number, default: 0 }, colorDouble: { type: Number, default: 0 } },
        Legal: { bwSingle: { type: Number, default: 0 }, bwDouble: { type: Number, default: 0 }, colorSingle: { type: Number, default: 0 }, colorDouble: { type: Number, default: 0 } },
        Letter: { bwSingle: { type: Number, default: 0 }, bwDouble: { type: Number, default: 0 }, colorSingle: { type: Number, default: 0 }, colorDouble: { type: Number, default: 0 } },
      },
      otherSizeExtra: { type: Number, default: 0 }, // simple mode: extra per page for A3 / Legal / Letter
      upiId: { type: String, trim: true, default: '' },
      upiPayeeName: { type: String, trim: true, default: '' },
      // true only for a BUSINESS / merchant UPI id (PhonePe Business, GPay for Business, Paytm Business, bank merchant QR).
      // Personal UPI ids get the "This payment may be risky" warning + decline when opened from a website with an amount.
      upiMerchant: { type: Boolean, default: false },
      upiQr: { url: String, publicId: String, storageProvider: String, filePath: String, resourceType: String, deliveryType: String },
    },
    // Default print formatting (shopkeeper never has to touch these)
    printDefaults: {
      fontSize: { type: Number, default: 12 },
      lineHeight: { type: Number, default: 1.5 },
      margin: { type: String, enum: ['none', 'narrow', 'normal', 'wide'], default: 'normal' },
      scale: { type: String, enum: ['fit', 'actual', 'custom'], default: 'fit' },
      customScale: { type: Number, default: 100 },
      orientation: { type: String, enum: ['auto', 'portrait', 'landscape'], default: 'auto' },
    },
  },
  { timestamps: true }
);

// admin shop list (newest first, status filters) and stats counts
shopSchema.index({ createdAt: -1 });
shopSchema.index({ status: 1, subscriptionEndsAt: 1 });

shopSchema.methods.hasActiveSubscription = function hasActiveSubscription(now = new Date()) {
  return !!(this.subscriptionEndsAt && this.subscriptionEndsAt > now);
};
shopSchema.methods.isAcceptingJobs = function isAcceptingJobs(now = new Date()) {
  return this.status === 'active' && this.hasActiveSubscription(now);
};

module.exports = mongoose.model('Shop', shopSchema);

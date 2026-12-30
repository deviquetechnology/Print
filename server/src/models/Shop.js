const mongoose = require('mongoose');

const shopSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    referralCode: { type: String, trim: true, uppercase: true, unique: true, sparse: true },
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
    // Shop health (admin churn dashboard). Job records are purged a few days after expiry,
    // so the last activity is kept here on the shop itself.
    lastJobAt: { type: Date, default: null }, // any job (customer QR upload or walk-in)
    lastCustomerJobAt: { type: Date, default: null }, // customer QR upload only
    jobsLifetime: { type: Number, default: 0 }, // counted from this version on (+ backfill of jobs still stored)
    followUp: {
      // last call / follow-up by the superadmin
      outcome: { type: String, enum: [null, 'reached', 'no_answer', 'call_back', 'will_use', 'not_interested', 'issue'], default: null },
      note: { type: String, trim: true, maxlength: 500, default: '' },
      at: { type: Date, default: null },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      byName: { type: String, trim: true, maxlength: 80, default: '' },
      // hidden from the "Inactive" call list till this date (unless the shop becomes active again)
      snoozedUntil: { type: Date, default: null },
    },
    followUpLog: {
      type: [{
        _id: false,
        outcome: String,
        note: { type: String, maxlength: 500 },
        at: Date,
        byName: { type: String, maxlength: 80 },
      }],
      default: [],
    },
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
      // Services catalogue: lamination, binding, spiral, photo prints, passport photos + the shop's own
      services: {
        type: [{
          _id: false,
          key: { type: String, trim: true, maxlength: 40, required: true }, // stable id, e.g. lamination / custom-x7k2
          name: { type: String, trim: true, maxlength: 60, required: true },
          unit: { type: String, trim: true, maxlength: 30, default: '' }, // e.g. Per Sheet, Per Book, Set Of 8
          price: { type: Number, min: 0, max: 100000, default: 0 },
          active: { type: Boolean, default: true }, // shown to customers on the upload page
        }],
        default: [],
      },
      upiId: { type: String, trim: true, default: '' },
      upiPayeeName: { type: String, trim: true, default: '' },
      // true only for a BUSINESS / merchant UPI id (PhonePe Business, GPay for Business, Paytm Business, bank merchant QR).
      // Personal UPI ids get the "This payment may be risky" warning + decline when opened from a website with an amount.
      upiMerchant: { type: Boolean, default: false },
      // 4 digit Merchant Category Code of the business UPI id. App button is shown only when this is saved.
      upiMcc: { type: String, trim: true, default: '' },
      upiQr: { url: String, publicId: String, storageProvider: String, filePath: String, resourceType: String, deliveryType: String },
    },
    // Open / closed / busy status + "~10 min wait" on the customer QR page (shopkeeper: Shop Timing page)
    availability: {
      manual: { type: String, enum: ['auto', 'open', 'closed'], default: 'auto' }, // auto = follow the weekly timing
      manualUntil: { type: Date, default: null }, // manual open / close goes back to auto at this time (null = till changed)
      useHours: { type: Boolean, default: false }, // false = open all the time (unless closed by hand)
      // 7 days, index 0 = Sunday. Times HH:MM in IST. close <= open = open past midnight. open === close = 24 hours.
      hours: {
        type: [{ _id: false, closed: { type: Boolean, default: false }, open: { type: String, default: '09:00' }, close: { type: String, default: '21:00' } }],
        default: () => Array.from({ length: 7 }, (_x, d) => ({ closed: d === 0, open: '09:00', close: '21:00' })),
      },
      busy: { type: String, enum: ['auto', 'on', 'off'], default: 'auto' }, // auto = busy when many jobs are waiting
      busyAtJobs: { type: Number, min: 1, max: 200, default: 5 },
      waitMode: { type: String, enum: ['auto', 'manual', 'off'], default: 'auto' }, // auto = waiting jobs x minutes per job
      waitMinutes: { type: Number, min: 0, max: 600, default: 10 }, // manual wait
      minutesPerJob: { type: Number, min: 0.5, max: 60, default: 2 },
      acceptWhenClosed: { type: Boolean, default: false }, // let customers upload while closed
      note: { type: String, trim: true, maxlength: 140, default: '' }, // e.g. "Lunch Break, Back At 2 PM"
      // what the customer QR page shows
      show: {
        status: { type: Boolean, default: true }, // Open / Closed badge + today's open / close time
        busy: { type: Boolean, default: true }, // "Busy" tag
        wait: { type: Boolean, default: true }, // "~10 Min Wait"
        hours: { type: Boolean, default: false }, // full weekly timing
      },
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
shopSchema.index({ lastJobAt: 1 }); // shop health: inactive shops

shopSchema.methods.hasActiveSubscription = function hasActiveSubscription(now = new Date()) {
  return !!(this.subscriptionEndsAt && this.subscriptionEndsAt > now);
};
shopSchema.methods.isAcceptingJobs = function isAcceptingJobs(now = new Date()) {
  return this.status === 'active' && this.hasActiveSubscription(now);
};

module.exports = mongoose.model('Shop', shopSchema);

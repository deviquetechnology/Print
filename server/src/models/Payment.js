const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    plan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan', required: true },
    planSnapshot: { name: String, priceInr: Number, durationDays: Number },
    method: { type: String, enum: ['razorpay', 'upi', 'coupon'], required: true },
    originalAmount: { type: Number, required: true }, // INR
    discountAmount: { type: Number, default: 0 },
    amount: { type: Number, required: true }, // INR actually payable
    couponCode: { type: String, default: null },
    // created = razorpay order made, pending = manual UPI waiting review
    status: { type: String, enum: ['created', 'pending', 'paid', 'rejected', 'failed'], required: true, index: true },
    razorpayOrderId: { type: String, index: true, sparse: true },
    razorpayPaymentId: String,
    razorpaySignature: String,
    utr: { type: String, trim: true },
    screenshot: {
      publicId: String,
      storageProvider: String,
      filePath: String,
      resourceType: String,
      deliveryType: String,
      format: String,
      mimeType: String,
    },
    rejectReason: { type: String, maxlength: 300 },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    paidAt: Date,
    subscription: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription' },
    // Set when the superadmin deletes the shop: the record is kept for accounts, personal data removed
    shopDeleted: { type: Boolean, default: false },
    shopLabel: { type: String, default: null },
  },
  { timestamps: true }
);

// admin payments list (status filter, newest first) and shop payment history
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ shop: 1, createdAt: -1 });

// One UTR can only be used once (ignores rejected ones)
paymentSchema.index(
  { utr: 1 },
  { unique: true, partialFilterExpression: { utr: { $type: 'string' }, status: { $in: ['pending', 'paid'] } } }
);

module.exports = mongoose.model('Payment', paymentSchema);

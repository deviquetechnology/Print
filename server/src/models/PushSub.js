const mongoose = require('mongoose');

// One browser / phone that allowed notifications. Shop devices get "new job", customers get "printed".
const pushSubSchema = new mongoose.Schema(
  {
    endpoint: { type: String, required: true, maxlength: 1000, index: true },
    keys: { p256dh: { type: String, required: true, maxlength: 200 }, auth: { type: String, required: true, maxlength: 100 } },
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', index: true }, // shopkeeper device
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', index: true }, // customer device (one order)
    expireAt: { type: Date, required: true },
  },
  { timestamps: true }
);
pushSubSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
// same phone can follow several orders; same shop device subscribes once
pushSubSchema.index({ endpoint: 1, shop: 1, job: 1 }, { unique: true });

module.exports = mongoose.model('PushSub', pushSubSchema);

const mongoose = require('mongoose');

const attachmentSchema = new mongoose.Schema({
  publicId: { type: String, required: true },
  storageProvider: { type: String, required: true },
  filePath: String,
  resourceType: String,
  deliveryType: String,
  fileName: { type: String, required: true, maxlength: 180 },
  mimeType: { type: String, required: true, maxlength: 100 },
  size: { type: Number, required: true, max: 10 * 1024 * 1024 },
}, { _id: true });

const messageSchema = new mongoose.Schema({
  sender: { type: String, enum: ['shopkeeper', 'admin', 'system'], required: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  text: { type: String, trim: true, maxlength: 3000, default: '' },
  attachments: { type: [attachmentSchema], default: [] },
  createdAt: { type: Date, default: Date.now },
}, { _id: true });

const threadSchema = new mongoose.Schema({
  shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true, index: true },
  status: { type: String, enum: ['open', 'closed'], default: 'open', index: true },
  messages: { type: [messageSchema], default: [] },
  lastMessageAt: { type: Date, default: Date.now, index: true },
  unreadForAdmin: { type: Number, default: 0 },
  unreadForShop: { type: Number, default: 0 },
  lastReadByAdminAt: Date,
  purgeAt: { type: Date, default: null, index: true },
}, { timestamps: true });

threadSchema.index({ status: 1, lastMessageAt: -1 });
module.exports = mongoose.model('SupportThread', threadSchema);

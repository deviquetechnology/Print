const express = require('express');
const { asyncHandler, HttpError } = require('../utils/http');
const { requireAuth, requireRole } = require('../middleware/auth');
const { supportUpload, verifyMagic } = require('../middleware/upload');
const { SupportThread, Shop } = require('../models');
const { threadView, saveAttachments, streamAttachment } = require('../services/support');

const router = express.Router();
router.use(requireAuth, requireRole('superadmin'));
const shopPopulate = { path: 'shop', select: 'name slug owner', populate: { path: 'owner', select: 'name email phone lastLoginAt lastLoginDevice' } };
const shopView = (shop) => shop && ({
  id: shop._id,
  name: shop.name,
  slug: shop.slug,
  owner: shop.owner ? {
    name: shop.owner.name,
    email: shop.owner.email,
    phone: shop.owner.phone,
    lastLoginAt: shop.owner.lastLoginAt,
    lastLoginDevice: shop.owner.lastLoginDevice,
  } : null,
});

router.get('/', asyncHandler(async (req, res) => {
  const status = String(req.query.status || 'open');
  const filter = status === 'all' ? {} : { status: status === 'closed' ? 'closed' : 'open' };
  const threads = await SupportThread.find(filter).sort({ unreadForAdmin: -1, lastMessageAt: -1 }).limit(150).populate(shopPopulate).lean();
  res.json({ items: threads.map((t) => {
    const last = t.messages?.[t.messages.length - 1];
    return {
      _id: t._id,
      status: t.status,
      lastMessageAt: t.lastMessageAt,
      unreadForAdmin: t.unreadForAdmin,
      shop: shopView(t.shop),
      lastMessage: last ? { sender: last.sender, text: last.text, attachmentsCount: last.attachments?.length || 0, createdAt: last.createdAt } : null,
    };
  }) });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const thread = await SupportThread.findById(req.params.id).populate(shopPopulate);
  if (!thread) throw new HttpError(404, 'Support Conversation Not Found', 'NOT_FOUND');
  res.json({ thread: threadView(thread, { shop: shopView(thread.shop) }) });
}));

router.post('/:id/read', asyncHandler(async (req, res) => {
  const thread = await SupportThread.findById(req.params.id).populate(shopPopulate);
  if (!thread) throw new HttpError(404, 'Support Conversation Not Found', 'NOT_FOUND');
  thread.unreadForAdmin = 0;
  thread.lastReadByAdminAt = new Date();
  thread.purgeAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await thread.save();
  res.json({ thread: threadView(thread, { shop: shopView(thread.shop) }) });
}));

router.post('/:id/reply', supportUpload.array('files', 3), verifyMagic, asyncHandler(async (req, res) => {
  const text = String(req.body?.text || '').trim().slice(0, 3000);
  const files = req.files || [];
  if (!text && !files.length) throw new HttpError(400, 'Write A Reply Or Attach A File', 'EMPTY_MESSAGE');
  const attachments = await saveAttachments(files, `support/${req.params.id}`);
  try {
    const thread = await SupportThread.findById(req.params.id);
    if (!thread) throw new HttpError(404, 'Support Conversation Not Found', 'NOT_FOUND');
    thread.messages.push({ sender: 'admin', senderId: req.user._id, text, attachments });
    thread.unreadForShop += 1;
    thread.status = 'open';
    thread.purgeAt = null;
    thread.lastMessageAt = new Date();
    await thread.save();
    res.status(201).json({ thread: threadView(thread) });
  } catch (error) {
    await Promise.all(attachments.map((file) => require('../services/storage').destroy(file).catch(() => {})));
    throw error;
  }
}));

router.get('/:threadId/messages/:messageId/files/:fileId', asyncHandler(async (req, res) => {
  const thread = await SupportThread.findById(req.params.threadId);
  if (!thread) throw new HttpError(404, 'Support Conversation Not Found', 'NOT_FOUND');
  await streamAttachment(res, thread, req.params.messageId, req.params.fileId);
}));

module.exports = router;

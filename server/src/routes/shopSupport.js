const express = require('express');
const { validate } = require('../utils/validate');
const S = require('./schemas');
const { asyncHandler, HttpError } = require('../utils/http');
const { requireAuth, requireRole, loadShop } = require('../middleware/auth');
const { supportUpload, verifyMagic } = require('../middleware/upload');
const { SupportThread } = require('../models');
const { WELCOME, threadView, saveAttachments, streamAttachment } = require('../services/support');

const router = express.Router();
router.use(requireAuth, requireRole('shopkeeper'), loadShop);

router.get('/', asyncHandler(async (req, res) => {
  const thread = await SupportThread.findOne({ shop: req.shop._id });
  if (!thread) return res.json({ thread: null, welcomeMessage: WELCOME });
  if (thread.unreadForShop) {
    thread.unreadForShop = 0;
    await thread.save();
  }
  res.json({ thread: threadView(thread), welcomeMessage: WELCOME });
}));

router.post('/message', supportUpload.array('files', 3), verifyMagic, asyncHandler(async (req, res) => {
  const text = String(req.body?.text || '').trim().slice(0, 3000);
  const files = req.files || [];
  if (!text && !files.length) throw new HttpError(400, 'Write A Message Or Attach A File', 'EMPTY_MESSAGE');
  const attachments = await saveAttachments(files, `support/${req.shop._id}`);
  try {
    let thread = await SupportThread.findOne({ shop: req.shop._id });
    if (!thread) {
      thread = new SupportThread({
        shop: req.shop._id,
        messages: [{ sender: 'system', text: WELCOME }, { sender: 'shopkeeper', senderId: req.user._id, text, attachments }],
        unreadForAdmin: 1,
        unreadForShop: 0,
      });
      try { await thread.save(); }
      catch (error) {
        if (error.code !== 11000) throw error;
        thread = await SupportThread.findOne({ shop: req.shop._id });
        thread.messages.push({ sender: 'shopkeeper', senderId: req.user._id, text, attachments });
        thread.unreadForAdmin += 1;
        thread.status = 'open';
        thread.purgeAt = null;
        thread.lastMessageAt = new Date();
        await thread.save();
      }
    } else {
      thread.messages.push({ sender: 'shopkeeper', senderId: req.user._id, text, attachments });
      thread.unreadForAdmin += 1;
      thread.status = 'open';
      thread.purgeAt = null;
      thread.lastMessageAt = new Date();
      await thread.save();
    }
    res.status(201).json({ thread: threadView(thread) });
  } catch (error) {
    await Promise.all(attachments.map((file) => require('../services/storage').destroy(file).catch(() => {})));
    throw error;
  }
}));

router.get('/:threadId/messages/:messageId/files/:fileId', asyncHandler(async (req, res) => {
  const thread = await SupportThread.findOne({ _id: req.params.threadId, shop: req.shop._id });
  if (!thread) throw new HttpError(404, 'Support Conversation Not Found', 'NOT_FOUND');
  await streamAttachment(res, thread, req.params.messageId, req.params.fileId);
}));

module.exports = router;

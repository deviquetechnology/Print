const { SupportThread } = require('../models');
const storage = require('./storage');
const { HttpError } = require('../utils/http');

const WELCOME = 'Thanks for contacting Devique Print Support. Your conversation is open — our team will reply as soon as possible. You can attach a PDF, image, or audio recording here.';

function attachmentView(file) {
  return { _id: file._id, fileName: file.fileName, mimeType: file.mimeType, size: file.size };
}
function messageView(message) {
  const m = message.toObject ? message.toObject() : message;
  return {
    _id: m._id,
    sender: m.sender,
    text: m.text,
    createdAt: m.createdAt,
    attachments: (m.attachments || []).map(attachmentView),
  };
}
function threadView(thread, extra = {}) {
  return {
    _id: thread._id,
    status: thread.status,
    messages: (thread.messages || []).map(messageView),
    lastMessageAt: thread.lastMessageAt,
    unreadForAdmin: thread.unreadForAdmin,
    unreadForShop: thread.unreadForShop,
    purgeAt: thread.purgeAt,
    ...extra,
  };
}

async function saveAttachments(files = [], folder) {
  const saved = [];
  try {
    for (const file of files) {
      const meta = await storage.upload({
        buffer: file.buffer,
        originalName: file.originalname,
        mimeType: file.mimetype,
        folder,
        isPrivate: true,
      });
      saved.push({
        publicId: meta.publicId,
        storageProvider: meta.storageProvider,
        filePath: meta.filePath,
        resourceType: meta.resourceType,
        deliveryType: meta.deliveryType,
        fileName: String(file.originalname || 'attachment').replace(/[\\/\r\n\0]/g, '_').slice(0, 180),
        mimeType: file.mimetype,
        size: file.size,
      });
    }
    return saved;
  } catch (error) {
    await Promise.all(saved.map((file) => storage.destroy(file).catch(() => {})));
    throw error;
  }
}

function getMessageAttachment(thread, messageId, fileId) {
  const message = thread.messages.id(messageId);
  const file = message?.attachments.id(fileId);
  if (!file) throw new HttpError(404, 'Support Attachment Not Found', 'NOT_FOUND');
  return { message, file };
}

async function streamAttachment(res, thread, messageId, fileId) {
  const { file } = getMessageAttachment(thread, messageId, fileId);
  const stream = await storage.download(file);
  const safeName = file.fileName.replace(/[^\w.\- ()]/g, '_');
  res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  stream.on('error', (error) => { console.error('[support] attachment stream failed', error.message); res.destroy(error); });
  stream.pipe(res);
}

async function removeThreadFiles(thread) {
  let ok = true;
  for (const message of thread.messages || []) {
    for (const file of message.attachments || []) {
      try { await storage.destroy(file); }
      catch (error) { ok = false; console.error('[support] attachment cleanup failed', error.message); }
    }
  }
  return ok;
}

module.exports = { WELCOME, attachmentView, messageView, threadView, saveAttachments, getMessageAttachment, streamAttachment, removeThreadFiles };

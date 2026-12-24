const multer = require('multer');
const path = require('path');
const { env } = require('../config/env');
const { HttpError } = require('../utils/http');

const DOC_TYPES = {
  '.pdf': ['application/pdf'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
  '.webp': ['image/webp'],
  '.doc': ['application/msword', 'application/octet-stream'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip', 'application/octet-stream'],
  '.txt': ['text/plain'],
};
const IMAGE_TYPES = {
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
  '.webp': ['image/webp'],
};

// Check the first bytes of the file so a renamed .exe cannot pass as .pdf
function magicOk(ext, buf) {
  if (!buf || buf.length < 4) return false;
  const hex = buf.subarray(0, 8).toString('hex');
  switch (ext) {
    case '.pdf': return buf.subarray(0, 5).toString() === '%PDF-';
    case '.jpg':
    case '.jpeg': return hex.startsWith('ffd8ff');
    case '.png': return hex.startsWith('89504e470d0a1a0a');
    case '.webp': return buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
    case '.docx': return hex.startsWith('504b0304');
    case '.doc': return hex.startsWith('d0cf11e0a1b11ae1');
    case '.txt': return !buf.subarray(0, 8192).includes(0); // plain text has no NUL bytes
    default: return false;
  }
}

function makeUpload(allowed, { maxFiles = 1, maxMb = env.maxFileMb } = {}) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMb * 1024 * 1024, files: maxFiles, fields: 30, fieldSize: 64 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const mimes = allowed[ext];
      if (!mimes || !mimes.includes(file.mimetype)) {
        return cb(new HttpError(400, `File Type Not Allowed: ${file.originalname}. Allowed: ${Object.keys(allowed).join(', ')}`, 'BAD_FILE_TYPE'));
      }
      return cb(null, true);
    },
  });
}

// Run after multer: verifies file signatures
const verifyMagic = (req, _res, next) => {
  const files = req.files ? (Array.isArray(req.files) ? req.files : Object.values(req.files).flat()) : req.file ? [req.file] : [];
  for (const f of files) {
    const ext = path.extname(f.originalname).toLowerCase();
    if (!magicOk(ext, f.buffer)) {
      return next(new HttpError(400, `File Looks Damaged Or Fake: ${f.originalname}`, 'BAD_FILE_CONTENT'));
    }
  }
  return next();
};

const jobUpload = makeUpload(DOC_TYPES, { maxFiles: env.maxFilesPerJob });
const imageUpload = makeUpload(IMAGE_TYPES, { maxFiles: 1, maxMb: 5 });

module.exports = { jobUpload, imageUpload, verifyMagic, DOC_TYPES };

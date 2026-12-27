const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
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
  '.jpg': ['image/jpeg', 'image/jpg', 'image/pjpeg'],
  '.jpeg': ['image/jpeg', 'image/jpg', 'image/pjpeg'],
  '.png': ['image/png'],
  '.webp': ['image/webp'],
};
const SUPPORT_TYPES = {
  ...IMAGE_TYPES,
  '.pdf': ['application/pdf'],
  '.mp3': ['audio/mpeg', 'audio/mp3'],
  '.wav': ['audio/wav', 'audio/x-wav'],
  '.m4a': ['audio/mp4', 'audio/x-m4a'],
  '.ogg': ['audio/ogg', 'application/ogg'],
  '.webm': ['audio/webm', 'video/webm'],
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
    case '.mp3': return buf.subarray(0, 3).toString() === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
    case '.wav': return buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WAVE';
    case '.m4a': return buf.subarray(4, 8).toString() === 'ftyp';
    case '.ogg': return buf.subarray(0, 4).toString() === 'OggS';
    case '.webm': return hex.startsWith('1a45dfa3');
    default: return false;
  }
}

// Customer job files go to temp files on disk (never held whole in RAM on a 512 MB instance)
const TMP_DIR = path.join(os.tmpdir(), 'devique-uploads');
fs.mkdirSync(TMP_DIR, { recursive: true });
const diskStorage = multer.diskStorage({
  destination: TMP_DIR,
  filename: (_req, _file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`),
});

function makeUpload(allowed, { maxFiles = 1, maxMb = env.maxFileMb, disk = false } = {}) {
  return multer({
    defParamCharset: 'utf8', // Hindi and other non-English file names stay readable
    storage: disk ? diskStorage : multer.memoryStorage(),
    limits: { fileSize: maxMb * 1024 * 1024, files: maxFiles, fields: 30, fieldSize: 64 * 1024 },
    fileFilter: (_req, file, cb) => {
      let ext = path.extname(file.originalname || '').toLowerCase();
      // Phones often send names without an extension (e.g. "1000012345" or "image") - use the mime type
      if (!allowed[ext]) {
        const byMime = Object.keys(allowed).find((k) => allowed[k].includes(file.mimetype) && !allowed[k].includes('application/octet-stream'));
        if (byMime) { ext = byMime; file.originalname = `${file.originalname || 'file'}${byMime}`; }
      }
      const mimes = allowed[ext];
      if (!mimes || !mimes.includes(file.mimetype)) {
        return cb(new HttpError(400, `File Type Not Allowed: ${file.originalname}. Allowed: ${Object.keys(allowed).join(', ')}`, 'BAD_FILE_TYPE'));
      }
      return cb(null, true);
    },
  });
}

const listFiles = (req) => (req.files ? (Array.isArray(req.files) ? req.files : Object.values(req.files).flat()) : req.file ? [req.file] : []);

// Deletes temp files when the response is finished (success or error)
function removeTempFiles(req) {
  for (const f of listFiles(req)) if (f.path) fs.rm(f.path, { force: true }, () => {});
}
const cleanupTemp = (req, res, next) => {
  res.on('close', () => removeTempFiles(req));
  next();
};

function headBytes(f) {
  if (f.buffer) return f.buffer.subarray(0, 8192);
  const fd = fs.openSync(f.path, 'r');
  try {
    const b = Buffer.alloc(Math.min(8192, f.size || 8192));
    const n = fs.readSync(fd, b, 0, b.length, 0);
    return b.subarray(0, n);
  } finally { fs.closeSync(fd); }
}

// Run after multer: verifies file signatures
const verifyMagic = (req, _res, next) => {
  const files = listFiles(req);
  for (const f of files) {
    const ext = path.extname(f.originalname).toLowerCase();
    if (!magicOk(ext, headBytes(f))) {
      return next(new HttpError(400, `File Looks Damaged Or Fake: ${f.originalname}`, 'BAD_FILE_CONTENT'));
    }
  }
  return next();
};

const jobUpload = makeUpload(DOC_TYPES, { maxFiles: env.maxFilesPerJob, disk: true });
const imageUpload = makeUpload(IMAGE_TYPES, { maxFiles: 1, maxMb: 10 });
const screenshotUpload = makeUpload(IMAGE_TYPES, { maxFiles: 1, maxMb: 10, disk: true }); // public route: never hold in RAM
const supportUpload = makeUpload(SUPPORT_TYPES, { maxFiles: 5, maxMb: 10 });

module.exports = { screenshotUpload, jobUpload, imageUpload, supportUpload, verifyMagic, cleanupTemp, DOC_TYPES };

/**
 * File storage abstraction.
 *  - cloudinary : production. Customer files + payment screenshots are uploaded with
 *                 type "private" so they are never publicly reachable; the server
 *                 streams them after checking permissions + expiry.
 *  - local      : development only (no Cloudinary account needed). Files saved in server/uploads-dev.
 *  - memory     : used by the automated smoke test (Cloudinary mocked).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const cloudinary = require('cloudinary').v2;
const { env } = require('../config/env');

const extOf = (name) => path.extname(name || '').toLowerCase().replace('.', '');

function cloudinaryDriver() {
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });

  return {
    name: 'cloudinary',
    async upload({ buffer, originalName, mimeType, folder, isPrivate = true }) {
      const ext = extOf(originalName);
      // PDFs and images -> "auto" (Cloudinary stores them as image), Word files -> "raw"
      const isRaw = !(mimeType === 'application/pdf' || (mimeType || '').startsWith('image/'));
      const options = {
        resource_type: isRaw ? 'raw' : 'auto',
        type: isPrivate ? 'private' : 'upload',
        folder: `${env.cloudinary.folder}/${folder}`,
        overwrite: false,
      };
      if (isRaw) options.public_id = `${crypto.randomBytes(12).toString('hex')}.${ext}`; // raw keeps ext in id
      const result = await new Promise((resolve, reject) => {
        const s = cloudinary.uploader.upload_stream(options, (err, res) => (err ? reject(err) : resolve(res)));
        s.end(buffer);
      });
      return {
        publicId: result.public_id,
        resourceType: result.resource_type,
        deliveryType: result.type,
        format: result.format || ext,
        size: result.bytes,
        url: isPrivate ? undefined : result.secure_url,
      };
    },
    async download(file) {
      const url = cloudinary.utils.private_download_url(
        file.publicId,
        file.resourceType === 'raw' ? undefined : file.format,
        { resource_type: file.resourceType, type: file.deliveryType || 'private', expires_at: Math.floor(Date.now() / 1000) + 120 }
      );
      const res = await fetch(url);
      if (!res.ok) {
        const e = new Error(`Cloudinary download failed (${res.status})`);
        e.status = res.status === 404 ? 404 : 502;
        throw e;
      }
      return Readable.fromWeb(res.body);
    },
    async destroy(file) {
      const res = await cloudinary.uploader.destroy(file.publicId, {
        resource_type: file.resourceType || 'raw',
        type: file.deliveryType || 'private',
        invalidate: true,
      });
      // "not found" means already gone - that is fine
      if (res.result !== 'ok' && res.result !== 'not found') throw new Error(`Cloudinary destroy failed: ${res.result}`);
      return true;
    },
  };
}

function localDriver({ memory = false } = {}) {
  const dir = path.join(__dirname, '..', '..', 'uploads-dev');
  const mem = new Map();
  if (!memory) fs.mkdirSync(dir, { recursive: true });
  const safeId = (id) => id.replace(/[^a-zA-Z0-9._-]/g, '_');

  return {
    name: memory ? 'memory' : 'local',
    _mem: mem,
    async upload({ buffer, originalName, mimeType, folder, isPrivate = true }) {
      const ext = extOf(originalName);
      const publicId = `${folder.replace(/\//g, '_')}_${crypto.randomBytes(10).toString('hex')}.${ext}`;
      if (memory) mem.set(publicId, Buffer.from(buffer));
      else fs.writeFileSync(path.join(dir, safeId(publicId)), buffer);
      const isRaw = !(mimeType === 'application/pdf' || (mimeType || '').startsWith('image/'));
      return {
        publicId,
        resourceType: isRaw ? 'raw' : 'image',
        deliveryType: isPrivate ? 'private' : 'upload',
        format: ext,
        size: buffer.length,
        url: isPrivate ? undefined : `/api/public/media/${encodeURIComponent(publicId)}`,
      };
    },
    async download(file) {
      if (memory) {
        const b = mem.get(file.publicId);
        if (!b) { const e = new Error('File not found'); e.status = 404; throw e; }
        return Readable.from(b);
      }
      const p = path.join(dir, safeId(file.publicId));
      if (!fs.existsSync(p)) { const e = new Error('File not found'); e.status = 404; throw e; }
      return fs.createReadStream(p);
    },
    async destroy(file) {
      if (memory) mem.delete(file.publicId);
      else fs.rmSync(path.join(dir, safeId(file.publicId)), { force: true });
      return true;
    },
  };
}

let driver = null;
function getDriver() {
  if (!driver) {
    if (env.storageDriver === 'cloudinary') driver = cloudinaryDriver();
    else if (env.storageDriver === 'memory') driver = localDriver({ memory: true });
    else driver = localDriver();
  }
  return driver;
}

module.exports = {
  setDriver: (d) => { driver = d; },
  localDriver,
  upload: (opts) => getDriver().upload(opts),
  download: (file) => getDriver().download(file),
  destroy: (file) => getDriver().destroy(file),
  driverName: () => getDriver().name,
  getDriver,
};

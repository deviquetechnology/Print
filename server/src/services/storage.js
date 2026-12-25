/**
 * File storage abstraction.
 *  - imagekit   : production for new uploads. Private files are served through
 *                 short-lived signed URLs after the server checks permissions + expiry.
 *  - cloudinary : legacy production files remain readable/deletable during migration.
 *  - local      : development only. Files saved in server/uploads-dev.
 *  - memory     : used by the automated smoke test.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const cloudinary = require('cloudinary').v2;
const ImageKitModule = require('@imagekit/nodejs');
const { env } = require('../config/env');

const extOf = (name) => path.extname(name || '').toLowerCase().replace('.', '');
const ImageKit = ImageKitModule.default || ImageKitModule;
let imagekit;
let legacyCloudinary;

function cloudinaryDriver() {
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });

  return {
    name: 'cloudinary',
    async upload({ buffer, filePath, originalName, mimeType, folder, isPrivate = true }) {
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
        const s = cloudinary.uploader.upload_stream({ ...options, timeout: 120000 }, (err, res) => (err ? reject(err) : resolve(res)));
        if (filePath) {
          // stream from the temp file: never the whole file in RAM
          const rs = fs.createReadStream(filePath);
          rs.on('error', reject);
          rs.pipe(s);
        } else s.end(buffer);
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

function getCloudinaryDriver() {
  if (!legacyCloudinary) legacyCloudinary = cloudinaryDriver();
  return legacyCloudinary;
}

function imagekitDriver() {
  const client = () => {
    if (!imagekit) {
      imagekit = new ImageKit({ privateKey: env.imagekit.privateKey, timeout: 120000, maxRetries: 1 });
    }
    return imagekit;
  };

  return {
    name: 'imagekit',
    async upload({ buffer, filePath, originalName, mimeType, folder, isPrivate = true }) {
      const ext = extOf(originalName) || 'bin';
      const uploadFolder = [env.imagekit.folder, folder]
        .map((part) => String(part || '').replace(/^\/+|\/+$/g, ''))
        .filter(Boolean)
        .join('/');
      const result = await client().files.upload({
        file: filePath ? fs.createReadStream(filePath) : buffer,
        fileName: `${crypto.randomBytes(12).toString('hex')}.${ext}`,
        folder: `/${uploadFolder}`,
        isPrivateFile: isPrivate,
        useUniqueFileName: false,
        overwriteFile: false,
      });
      return {
        publicId: result.fileId,
        filePath: result.filePath,
        resourceType: mimeType === 'application/pdf' || (mimeType || '').startsWith('image/') ? 'image' : 'raw',
        deliveryType: isPrivate ? 'private' : 'upload',
        format: ext,
        size: result.size || (filePath ? fs.statSync(filePath).size : buffer.length),
        url: isPrivate ? undefined : result.url,
      };
    },
    async download(file) {
      if (!file.filePath) throw new Error('ImageKit file path is missing');
      const url = client().helper.buildSrc({
        urlEndpoint: env.imagekit.urlEndpoint,
        src: file.filePath,
        signed: true,
        expiresIn: 120,
      });
      const res = await fetch(url);
      if (!res.ok) {
        const e = new Error(`ImageKit download failed (${res.status})`);
        e.status = res.status === 404 ? 404 : 502;
        throw e;
      }
      return Readable.fromWeb(res.body);
    },
    async destroy(file) {
      if (!file.publicId) throw new Error('ImageKit file ID is missing');
      await client().files.delete(file.publicId);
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
    async upload({ buffer: buf, filePath, originalName, mimeType, folder, isPrivate = true }) {
      const buffer = buf || fs.readFileSync(filePath);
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
  if (!driver && env.storageDriver === 'cloudinary') driver = getCloudinaryDriver();
  else if (!driver && env.storageDriver === 'imagekit') driver = imagekitDriver();
  else if (!driver && env.storageDriver === 'memory') driver = localDriver({ memory: true });
  else if (!driver) driver = localDriver();
  return driver;
}

function driverForFile(file = {}) {
  const provider = file.storageProvider;
  if (driver && provider === driver.name) return driver;
  if (!provider || provider === 'cloudinary') return getCloudinaryDriver();
  if (provider === 'imagekit') return imagekitDriver();
  if (provider === 'local') return localDriver();
  if (provider === 'memory') return localDriver({ memory: true });
  throw new Error(`Unsupported file storage provider: ${provider}`);
}

module.exports = {
  setDriver: (d) => { driver = d; },
  localDriver,
  upload: async (opts) => {
    const active = getDriver();
    return { ...await active.upload(opts), storageProvider: active.name };
  },
  download: (file) => driverForFile(file).download(file),
  destroy: (file) => driverForFile(file).destroy(file),
  driverName: () => getDriver().name,
  getDriver,
};

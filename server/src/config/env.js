const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
/**
 * PUBLIC_WEB_URL must be just the origin (scheme + host + port), e.g. http://192.168.1.5:5173.
 * If someone adds a path (e.g. "/printify") we keep only the origin, so the QR is always {origin}/s/{slug}.
 */
function toOrigin(value, fallback) {
  const raw = String(value || fallback || '').trim();
  try {
    const u = new URL(raw);
    if (u.pathname.replace(/\/+$/, '') !== '' || u.search || u.hash) {
      // eslint-disable-next-line no-console
      if (process.env.NODE_ENV !== 'test') console.warn(`[env] PUBLIC_WEB_URL "${raw}" has a path; using only the origin "${u.origin}"`);
    }
    return u.origin;
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  // Image captcha on login / register. CAPTCHA=off disables it (tests turn it off automatically)
  captcha: process.env.CAPTCHA ? process.env.CAPTCHA !== 'off' : process.env.NODE_ENV !== 'test',
  port: num(process.env.PORT, 5000),
  // Render = Cloudflare -> Render LB -> app. Rate limits use CF-Connecting-IP first (see middleware/rateLimit.js).
  trustProxy: num(process.env.TRUST_PROXY, 3),
  corsOrigins: list(process.env.CORS_ORIGINS || 'http://localhost:5173').map((o) => o.replace(/\/+$/, '')),
  publicWebUrl: toOrigin(process.env.PUBLIC_WEB_URL, 'http://localhost:5173'),
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  storageDriver: process.env.STORAGE_DRIVER || 'imagekit',
  imagekit: {
    privateKey: process.env.IMAGEKIT_PRIVATE_KEY,
    urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT,
    folder: process.env.IMAGEKIT_FOLDER || 'devique-print',
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
    folder: process.env.CLOUDINARY_FOLDER || 'devique-print',
  },
  maxFileMb: num(process.env.MAX_FILE_MB, 10), // Keep below ImageKit's 25 MB free-plan upload limit
  maxFilesPerJob: num(process.env.MAX_FILES_PER_JOB, 10),
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
  },
  cleanupCron: process.env.CLEANUP_CRON || '*/5 * * * *',
  jobRecordRetentionDays: num(process.env.JOB_RECORD_RETENTION_DAYS, 7),
};

function assertEnv() {
  const missing = [];
  if (!env.mongoUri) missing.push('MONGODB_URI');
  if (!env.jwtSecret || env.jwtSecret.length < 16) missing.push('JWT_SECRET (min 16 chars)');
  if (env.storageDriver === 'imagekit') {
    ['privateKey', 'urlEndpoint'].forEach((k) => {
      if (!env.imagekit[k]) missing.push(`IMAGEKIT_${k.replace(/[A-Z]/g, (m) => '_' + m).toUpperCase()}`);
    });
    if (env.imagekit.privateKey && !env.imagekit.privateKey.startsWith('private_')) {
      missing.push('IMAGEKIT_PRIVATE_KEY (must be the ImageKit Private API key starting with private_)');
    }
  }
  if (env.storageDriver === 'cloudinary' || (env.isProd && env.storageDriver === 'imagekit')) {
    ['cloudName', 'apiKey', 'apiSecret'].forEach((k) => {
      if (!env.cloudinary[k]) missing.push(`CLOUDINARY_${k.replace(/[A-Z]/g, (m) => '_' + m).toUpperCase()}`);
    });
  }
  if (env.isProd && !process.env.CORS_ORIGINS) missing.push('CORS_ORIGINS (your Vercel / web URL)');
  if (env.isProd && !process.env.PUBLIC_WEB_URL) missing.push('PUBLIC_WEB_URL');
  if (env.isProd && /replace_with|changeme/i.test(env.jwtSecret || '')) missing.push('JWT_SECRET (still the example value)');
  if (env.isProd && env.storageDriver !== 'imagekit') missing.push('STORAGE_DRIVER=imagekit');
  if (missing.length) {
    throw new Error(`Missing / invalid env vars: ${missing.join(', ')}. See server/.env.example`);
  }
}

module.exports = { env, assertEnv, toOrigin };

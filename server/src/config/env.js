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
  // "Continue with Google" on Login / Register. Empty = Google button hidden.
  // Create an OAuth Client ID (type: Web application) in Google Cloud Console and add your site URL
  // under "Authorized JavaScript origins".
  googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
  port: num(process.env.PORT, 5000),
  // Render = Cloudflare -> Render LB -> app. Rate limits use CF-Connecting-IP first (see middleware/rateLimit.js).
  trustProxy: num(process.env.TRUST_PROXY, 3),
  corsOrigins: list(process.env.CORS_ORIGINS || 'http://localhost:5173').map((o) => o.replace(/\/+$/, '')),
  publicWebUrl: toOrigin(process.env.PUBLIC_WEB_URL, 'http://localhost:5173'),
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  brevo: {
    apiKey: process.env.BREVO_API_KEY || '',
    smtpHost: process.env.BREVO_SMTP_HOST || 'smtp-relay.brevo.com',
    smtpPort: num(process.env.BREVO_SMTP_PORT, 587),
    smtpUser: process.env.BREVO_SMTP_USER || '',
    smtpKey: process.env.BREVO_SMTP_KEY || '',
    senderEmail: process.env.BREVO_SENDER_EMAIL || '',
    senderName: process.env.BREVO_SENDER_NAME || 'Devique Print',
  },
  storageDriver: process.env.STORAGE_DRIVER || 'imagekit',
  imagekit: {
    privateKey: process.env.IMAGEKIT_PRIVATE_KEY,
    urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT,
    folder: process.env.IMAGEKIT_FOLDER || 'devique-print',
  },
  maxFileMb: num(process.env.MAX_FILE_MB, 10), // Keep below ImageKit's 25 MB free-plan upload limit
  maxFilesPerJob: num(process.env.MAX_FILES_PER_JOB, 10),
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
  },
  // every minute: files must really be gone ~15 minutes after upload
  cleanupCron: process.env.CLEANUP_CRON || '* * * * *',
  // Shared state for running 2+ API instances (rate limits, captcha, sockets, cron lock). Optional.
  redisUrl: process.env.REDIS_URL || '',
  // Web Push (notifications even when the tab is closed / phone locked). npm run vapid -> keys
  vapid: {
    publicKey: process.env.VAPID_PUBLIC_KEY || '',
    privateKey: process.env.VAPID_PRIVATE_KEY || '',
    subject: process.env.VAPID_SUBJECT || 'mailto:info@deviquetechnology.in',
  },
  // MongoDB pool per instance. Total connections = pool x instances (Atlas M0 allows 500).
  mongoPoolSize: num(process.env.MONGO_POOL_SIZE, 30),
  // Load shedding: answer 503 + Retry-After when the event loop lags more than this (ms). 0 = off
  maxEventLoopLagMs: num(process.env.MAX_EVENT_LOOP_LAG_MS, 300),
  // Timeout for every call to ImageKit / Razorpay (ms)
  externalTimeoutMs: num(process.env.EXTERNAL_TIMEOUT_MS, 60000),
  // Uploaded files (customer QR upload + shop walk-in upload) auto delete after this many minutes
  fileRetentionMinutes: num(process.env.FILE_RETENTION_MINUTES, 15),
  jobRecordRetentionDays: num(process.env.JOB_RECORD_RETENTION_DAYS, 7),
  // earnings report lines (no files, no phone) are kept this long, so monthly / yearly reports keep working after jobs are purged
  reportRetentionDays: num(process.env.REPORT_RETENTION_DAYS, 1095),
};

function assertEnv() {
  const missing = [];
  if (!env.mongoUri) missing.push('MONGODB_URI');
  if (!env.jwtSecret || env.jwtSecret.length < (env.isProd ? 32 : 16)) missing.push(`JWT_SECRET (min ${env.isProd ? 32 : 16} chars)`);
  if (!['imagekit', 'local', 'memory'].includes(env.storageDriver)) {
    missing.push('STORAGE_DRIVER (use imagekit, local, or memory)');
  }
  if (env.storageDriver === 'imagekit') {
    ['privateKey', 'urlEndpoint'].forEach((k) => {
      if (!env.imagekit[k]) missing.push(`IMAGEKIT_${k.replace(/[A-Z]/g, (m) => '_' + m).toUpperCase()}`);
    });
    if (env.imagekit.privateKey && !env.imagekit.privateKey.startsWith('private_')) {
      missing.push('IMAGEKIT_PRIVATE_KEY (must be the ImageKit Private API key starting with private_)');
    }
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

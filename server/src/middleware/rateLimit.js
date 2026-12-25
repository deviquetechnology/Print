const rateLimit = require('express-rate-limit');
const { env } = require('../config/env');

/**
 * Real client IP.
 * Render puts Cloudflare in front of every service and Cloudflare always overwrites
 * CF-Connecting-IP with the real visitor IP, so it cannot be spoofed by the client.
 * Fallback: req.ip (uses app "trust proxy" = TRUST_PROXY hops).
 */
function clientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (env.isProd && typeof cf === 'string' && cf.length <= 45) return cf.trim();
  return req.ip;
}

const make = (windowMin, max, message, keyFn) =>
  rateLimit({
    windowMs: windowMin * 60 * 1000,
    limit: env.isTest && !process.env.RATE_LIMIT_TEST ? 10000 : max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: keyFn || clientIp,
    validate: { trustProxy: false, xForwardedForHeader: false },
    message: { error: message, code: 'RATE_LIMITED' },
  });

// Many customers share ONE shop Wi-Fi / mobile tower IP, so customer-facing limits are
// per (IP + shop) and generous. They only stop floods, not a busy counter.
module.exports = {
  clientIp,
  authLimiter: make(15, 30, 'Too Many Login Attempts. Please Try After 15 Minutes.',
    (req) => `${clientIp(req)}|${String(req.body?.email || '').toLowerCase().slice(0, 120)}`),
  uploadLimiter: make(15, 300, 'Too Many Uploads. Please Try After Some Time.',
    (req) => `${clientIp(req)}|${String(req.params.slug || req.params.id || '').toLowerCase().slice(0, 80)}`),
  paymentLimiter: make(15, 30, 'Too Many Payment Requests. Please Try After Some Time.'),
  // customer status polling (every 10s) x many phones on one Wi-Fi + shop dashboard
  apiLimiter: make(1, 2000, 'Too Many Requests.'),
};

const rateLimit = require('express-rate-limit');
const { RedisStore } = require('rate-limit-redis');
const { env } = require('../config/env');
const { getRedis } = require('../config/redis');

/**
 * Real client IP.
 * Render puts Cloudflare in front of every service and Cloudflare always overwrites
 * CF-Connecting-IP with the real visitor IP, so it cannot be spoofed by the client.
 * Fallback: req.ip (uses app "trust proxy" = TRUST_PROXY hops).
 * NOTE: call the API directly (VITE_API_URL = Render URL). If the browser goes through the
 * Vercel /api rewrite, every customer arrives with Vercel's IP and they all share one limit.
 */
function clientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (env.isProd && typeof cf === 'string' && cf.length <= 45) return cf.trim();
  return req.ip;
}

// One shared counter for all instances when REDIS_URL is set, else per-process memory
function storeFor(prefix) {
  const redis = getRedis();
  if (!redis) return undefined;
  return new RedisStore({ prefix: `rl:${prefix}:`, sendCommand: (...args) => redis.call(...args) });
}

const make = (name, windowMin, max, message, keyFn, extra = {}) =>
  rateLimit({
    ...extra,
    windowMs: windowMin * 60 * 1000,
    limit: env.isTest && !process.env.RATE_LIMIT_TEST ? 10000 : max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: keyFn || clientIp,
    store: storeFor(name),
    passOnStoreError: true, // Redis down -> let traffic through instead of failing every request
    validate: { trustProxy: false, xForwardedForHeader: false },
    message: { error: message, code: 'RATE_LIMITED' },
  });

// Many customers share ONE shop Wi-Fi / mobile tower IP, so customer-facing limits are
// per (IP + shop) and generous. They only stop floods, not a busy counter.
module.exports = {
  clientIp,
  // per IP + email: stops guessing one account's password
  authLimiter: make('auth', 15, 5, 'Too Many Login Attempts. Please Try After 15 Minutes.',
    (req) => `${clientIp(req)}|${String(req.body?.email || '').toLowerCase().slice(0, 120)}`,
    { skipSuccessfulRequests: true }), // Bug #4: 5 wrong tries / 15 min, successful logins do not count
  // per IP only: stops one IP trying many different emails (credential stuffing)
  authIpLimiter: make('authip', 15, 100, 'Too Many Login Attempts From Your Network. Please Try After 15 Minutes.'),
  emailOtpIpLimiter: make('emailotp-ip', 15, 30, 'Too Many Verification Requests From Your Network. Please Try Later.'),
  emailOtpLimiter: make('emailotp', 15, 5, 'Too Many Wrong Codes For This Email. Please Try After 15 Minutes.',
    (req) => `${clientIp(req)}|${String(req.body?.email || '').toLowerCase().slice(0, 120)}`,
    { skipSuccessfulRequests: true }),
  uploadLimiter: make('upload', 15, 300, 'Too Many Uploads. Please Try After Some Time.',
    (req) => `${clientIp(req)}|${String(req.params.slug || req.params.id || '').toLowerCase().slice(0, 80)}`),
  paymentLimiter: make('pay', 15, 30, 'Too Many Payment Requests. Please Try After Some Time.'),
  // IP only: changing the order id in the URL does not reset this one
  customerPayIpLimiter: make('custpay-ip', 15, 200, 'Too Many Payment Requests. Please Try After Some Time.'),
  captchaLimiter: make('captcha', 5, 60, 'Too Many Captcha Requests. Please Wait A Minute.'),
  // customer status polling (every 10s) x many phones on one Wi-Fi + shop dashboard
  apiLimiter: make('api', 1, 2000, 'Too Many Requests.'),
};

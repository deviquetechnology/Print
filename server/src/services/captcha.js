/**
 * Self-hosted image captcha (no Google keys, works offline / on Render free).
 * GET  /api/auth/captcha -> { id, svg }   (id is a signed, short lived token)
 * POST /api/auth/login   -> { ..., captchaId, captchaText }
 * Stateless: the answer is never sent to the browser, only an HMAC of it.
 * Each captcha works ONCE: used ids are kept in Redis (shared by all instances) when REDIS_URL
 * is set, else in memory (single instance).
 */
const crypto = require('crypto');
const { env } = require('../config/env');
const { getRedis, redisReady } = require('../config/redis');

const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const LEN = 5;
const TTL_MS = 5 * 60 * 1000;
const used = new Map(); // nonce -> expiresAt

const secret = () => `${env.jwtSecret || 'dev'}:captcha`;
const rnd = (a, b) => a + Math.random() * (b - a);
const sign = (s) => crypto.createHmac('sha256', secret()).update(s).digest('base64url');

function svgFor(text) {
  const W = 160; const H = 56;
  const colors = ['#0B3D91', '#1d4ed8', '#7c3aed', '#be123c', '#047857', '#b45309'];
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  out += `<rect width="100%" height="100%" rx="10" fill="#f1f5ff"/>`;
  for (let i = 0; i < 6; i += 1) {
    out += `<path d="M${rnd(0, 30)} ${rnd(5, H - 5)} Q ${rnd(40, 120)} ${rnd(0, H)} ${rnd(130, W)} ${rnd(5, H - 5)}" stroke="${colors[i % colors.length]}" stroke-opacity="0.35" stroke-width="${rnd(1, 2.2).toFixed(1)}" fill="none"/>`;
  }
  for (let i = 0; i < 30; i += 1) out += `<circle cx="${rnd(0, W).toFixed(1)}" cy="${rnd(0, H).toFixed(1)}" r="${rnd(0.6, 1.6).toFixed(1)}" fill="#64748b" fill-opacity="0.4"/>`;
  [...text].forEach((ch, i) => {
    const x = 18 + i * 27 + rnd(-3, 3);
    const y = 38 + rnd(-5, 5);
    out += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="Verdana,Arial,sans-serif" font-size="${rnd(24, 30).toFixed(0)}" font-weight="700" fill="${colors[Math.floor(Math.random() * colors.length)]}" transform="rotate(${rnd(-22, 22).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})">${ch}</text>`;
  });
  return `${out}</svg>`;
}

function createCaptcha() {
  let text = '';
  for (let i = 0; i < LEN; i += 1) text += CHARS[crypto.randomInt(CHARS.length)];
  const exp = Date.now() + TTL_MS;
  const nonce = crypto.randomBytes(9).toString('base64url');
  const body = `${exp}.${nonce}`;
  const id = `${body}.${sign(`${body}.${text}`)}`;
  return { id, svg: svgFor(text), expiresIn: TTL_MS / 1000 };
}

function cleanup() {
  const now = Date.now();
  for (const [k, v] of used) if (v < now) used.delete(k);
}

// true the first time a nonce is seen, false on a replay
async function claimNonce(nonce, exp) {
  if (redisReady()) {
    try {
      const ok = await getRedis().set(`cap:${nonce}`, '1', 'PX', Math.max(1000, exp - Date.now()), 'NX');
      return ok === 'OK';
    } catch (e) {
      console.error('[captcha] redis failed, using memory', e.message);
    }
  }
  if (used.has(nonce)) return false;
  used.set(nonce, exp);
  if (used.size > 5000) cleanup();
  return true;
}

/** true when the answer matches; every id can be checked only once (across all instances) */
async function verifyCaptcha(id, answer) {
  if (typeof id !== 'string' || typeof answer !== 'string' || id.length > 200 || answer.length > 20) return false;
  const parts = id.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, mac] = parts;
  const exp = Number(expStr);
  if (!exp || exp < Date.now() || exp > Date.now() + TTL_MS + 60000) return false;
  if (!(await claimNonce(nonce, exp))) return false;
  const want = sign(`${expStr}.${nonce}.${answer.trim().toUpperCase()}`);
  const a = Buffer.from(want); const b = Buffer.from(mac);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

setInterval(cleanup, 60 * 1000).unref();

module.exports = { createCaptcha, verifyCaptcha };

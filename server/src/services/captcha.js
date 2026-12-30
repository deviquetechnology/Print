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

// Letters are drawn as line pieces (never as <text>), so the answer cannot be read from the SVG source.
// Grid 4 x 6. Each string is one stroke: pairs of "xy" points.
const GLYPHS = {
  A: ['06 20 46', '13 33'], B: ['06 00 30 41 32 03', '32 44 36 06'], C: ['41 30 10 01 05 16 36 45'],
  D: ['06 00 20 42 44 26 06'], E: ['40 00 06 46', '03 33'], F: ['40 00 06', '03 33'],
  G: ['41 30 10 01 05 16 36 45 43 23'], H: ['00 06', '40 46', '03 43'], J: ['40 45 36 16 05'],
  K: ['00 06', '40 04', '13 46'], M: ['06 00 23 40 46'], N: ['06 00 46 40'], P: ['06 00 30 41 42 33 03'],
  Q: ['10 30 41 45 36 16 05 01 10', '24 46'], R: ['06 00 30 41 42 33 03', '23 46'],
  S: ['41 30 10 01 02 13 33 44 45 36 16 05'], T: ['00 40', '20 26'], U: ['00 05 16 36 45 40'],
  V: ['00 26 40'], W: ['00 16 23 36 40'], X: ['00 46', '40 06'], Y: ['00 23 40', '23 26'], Z: ['00 40 06 46'],
  2: ['01 10 30 41 42 06 46'], 3: ['00 40 22 43 45 36 16 05'], 4: ['36 30 04 44'], 5: ['40 00 02 32 43 45 36 06'],
  6: ['30 12 04 05 16 36 45 44 33 13 04'], 7: ['00 40 16'], 8: ['10 30 41 32 12 01 10', '12 03 05 16 36 45 43 32'],
  9: ['42 33 13 02 01 10 30 41 42 34 16'],
};
// Colourful, chunky captcha (light lavender card, each letter its own colour, wavy colour lines + dots).
const LETTER_COLORS = ['#c2410c', '#1d4ed8', '#be123c', '#a16207', '#7e22ce', '#047857', '#b45309', '#0e7490'];
const LINE_COLORS = ['#a78bfa', '#f9a8d4', '#93c5fd', '#fca5a5', '#86efac', '#fcd34d', '#c4b5fd', '#94a3b8'];
const pick = (arr) => arr[crypto.randomInt(arr.length)];

function svgFor(text) {
  const W = 200; const H = 64;
  const n = (v) => v.toFixed(1);
  const back = []; // noise drawn behind the letters
  const pieces = []; // letter pieces + noise in front, shuffled
  const seg = (a, b, width, color, opacity = 1) => `<path d="M${n(a[0])} ${n(a[1])}L${n(b[0])} ${n(b[1])}" stroke="${color}" stroke-width="${n(width)}" stroke-linecap="round" stroke-linejoin="round"${opacity < 1 ? ` stroke-opacity="${opacity}"` : ''}/>`;
  const curve = (color, width, opacity) => {
    const y1 = rnd(8, H - 8); const y2 = rnd(8, H - 8);
    return `<path d="M${n(rnd(-10, 20))} ${n(y1)}C${n(rnd(40, 80))} ${n(rnd(-10, H + 10))} ${n(rnd(110, 160))} ${n(rnd(-10, H + 10))} ${n(rnd(180, 215))} ${n(y2)}" stroke="${color}" stroke-width="${n(width)}" fill="none" stroke-linecap="round" stroke-opacity="${opacity}"/>`;
  };

  // soft dots in the background
  for (let i = 0; i < 26; i += 1) back.push(`<circle cx="${n(rnd(4, W - 4))}" cy="${n(rnd(4, H - 4))}" r="${n(rnd(0.8, 1.9))}" fill="${pick(['#94a3b8', '#a5b4fc', '#cbd5e1'])}" fill-opacity="0.8"/>`);
  // thin colourful wavy lines behind the letters
  for (let i = 0; i < 5; i += 1) back.push(curve(pick(LINE_COLORS), rnd(1, 1.8), 0.85));

  let lastColor = '';
  [...text].forEach((ch, i) => {
    let color = pick(LETTER_COLORS);
    while (color === lastColor) color = pick(LETTER_COLORS);
    lastColor = color;
    const angle = rnd(-0.32, 0.32); const sx = rnd(4.4, 5.2); const sy = rnd(5.2, 6);
    const cx = 28 + i * 36 + rnd(-2.5, 2.5); const cy = H / 2 + rnd(-3, 3);
    const width = rnd(3.8, 4.6);
    const at = (p) => {
      const x = (Number(p[0]) - 2) * sx; const y = (Number(p[1]) - 3) * sy;
      return [cx + x * Math.cos(angle) - y * Math.sin(angle) + rnd(-0.7, 0.7), cy + x * Math.sin(angle) + y * Math.cos(angle) + rnd(-0.7, 0.7)];
    };
    for (const stroke of GLYPHS[ch]) {
      const pts = stroke.split(' ').map(at);
      for (let k = 1; k < pts.length; k += 1) {
        const mid = [(pts[k - 1][0] + pts[k][0]) / 2 + rnd(-0.8, 0.8), (pts[k - 1][1] + pts[k][1]) / 2 + rnd(-0.8, 0.8)];
        pieces.push(seg(pts[k - 1], mid, width, color)); pieces.push(seg(mid, pts[k], width, color));
      }
    }
  });
  // a few short coloured dashes mixed with the letter pieces (so the pieces cannot be grouped by count)
  for (let i = 0; i < 10; i += 1) {
    const x = rnd(0, W); const y = rnd(0, H);
    pieces.push(seg([x, y], [x + rnd(-9, 9), y + rnd(-9, 9)], rnd(1.2, 2), pick(LINE_COLORS), 0.9));
  }
  // shuffle: the order of the pieces must not reveal which letter they belong to
  for (let i = pieces.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
  }
  // 2 thin lines crossing over the letters
  const front = [curve(pick(LINE_COLORS), 1.3, 0.9), curve(pick(LINE_COLORS), 1.1, 0.8)];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eef0ff"/><stop offset="1" stop-color="#f7f4ff"/></linearGradient></defs><rect width="100%" height="100%" rx="14" fill="url(#bg)"/>${back.join('')}${pieces.join('')}${front.join('')}</svg>`;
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

// Login sessions (one per device) + the security activity log.
const crypto = require('crypto');
const { env } = require('../config/env');

const models = () => require('../models'); // lazy: keeps this file loadable in unit tests

const PURGE_AFTER_MS = 30 * 24 * 3600 * 1000;
const TOUCH_EVERY_MS = 2 * 60 * 1000;
const LIVE_CACHE_MS = 10 * 1000;

const hashSid = (sid) => crypto.createHash('sha256').update(String(sid || '')).digest('hex');
const newSid = () => crypto.randomBytes(32).toString('hex');

function ttlMs(value) {
  const m = /^(\d+)\s*([smhd])?$/i.exec(String(value || '').trim());
  if (!m) return 7 * 24 * 3600 * 1000;
  const n = Number(m[1]);
  const unit = (m[2] || 's').toLowerCase();
  return n * ({ s: 1000, m: 60000, h: 3600000, d: 86400000 })[unit];
}

function parseUserAgent(uaRaw) {
  const ua = String(uaRaw || '');
  let browser = 'Unknown browser';
  let version = '';
  const pick = (name, rx) => { const m = rx.exec(ua); if (m) { browser = name; version = (m[1] || '').split('.')[0]; return true; } return false; };
  // order matters: Edge / Opera / Samsung also say "Chrome"
  pick('Microsoft Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/)
    || pick('Opera', /(?:OPR|Opera)\/([\d.]+)/)
    || pick('Samsung Internet', /SamsungBrowser\/([\d.]+)/)
    || pick('Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/)
    || pick('Google Chrome', /(?:Chrome|CriOS)\/([\d.]+)/)
    || pick('Safari', /Version\/([\d.]+).*Safari/);

  let os = 'Unknown OS';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = `Android${(/Android ([\d]+)/.exec(ua) || [])[1] ? ` ${(/Android ([\d]+)/.exec(ua))[1]}` : ''}`;
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let deviceType = 'unknown';
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) deviceType = 'tablet';
  else if (/Mobi|iPhone|iPod|Android/i.test(ua)) deviceType = 'mobile';
  else if (ua) deviceType = 'desktop';

  const device = deviceType === 'mobile' ? (/iPhone/i.test(ua) ? 'iPhone' : 'Android phone')
    : deviceType === 'tablet' ? (/iPad/i.test(ua) ? 'iPad' : 'Android tablet')
      : os === 'Windows' ? 'Windows computer' : os === 'macOS' ? 'Mac computer' : os === 'Linux' ? 'Linux computer' : 'Unknown device';
  return { browser, browserVersion: version, os, deviceType, device };
}

// small in-memory caches (per instance)
const lastTouch = new Map();
const liveCache = new Map();

async function startSession(user, info = {}, method = 'password') {
  const { Session } = models();
  const sid = newSid();
  const now = new Date();
  const ua = parseUserAgent(info.userAgent);
  const expiresAt = new Date(now.getTime() + ttlMs(env.jwtExpiresIn));
  await Session.create({
    sidHash: hashSid(sid),
    user: user._id,
    role: user.role,
    shop: user.shop || null,
    method,
    ip: info.ip || '',
    lastIp: info.ip || '',
    ...ua,
    location: info.location || 'Location unavailable',
    userAgent: info.userAgent || '',
    createdAt: now,
    lastSeenAt: now,
    expiresAt,
    purgeAt: new Date(expiresAt.getTime() + PURGE_AFTER_MS),
  });
  return sid;
}

function endUpdate(reason, by, note) {
  const now = new Date();
  return { $set: { endedAt: now, endReason: reason, endedBy: by || null, endNote: String(note || '').slice(0, 200), purgeAt: new Date(now.getTime() + PURGE_AFTER_MS) } };
}

async function endSessionBySid(sid, reason, by, note) {
  if (!sid) return null;
  const { Session } = models();
  const h = hashSid(sid);
  liveCache.delete(h);
  return Session.findOneAndUpdate({ sidHash: h, endedAt: null }, endUpdate(reason, by, note), { returnDocument: 'after' });
}

async function endSessionById(id, reason, by, note) {
  const { Session } = models();
  const s = await Session.findOneAndUpdate({ _id: id, endedAt: null }, endUpdate(reason, by, note), { returnDocument: 'after' });
  if (s) liveCache.delete(s.sidHash);
  return s;
}

async function endUserSessions(userId, reason, by, { exceptSid = null, note = '' } = {}) {
  const { Session } = models();
  const filter = { user: userId, endedAt: null };
  if (exceptSid) filter.sidHash = { $ne: hashSid(exceptSid) };
  const list = await Session.find(filter).select('sidHash').lean();
  list.forEach((s) => liveCache.delete(s.sidHash));
  if (!list.length) return 0;
  const r = await Session.updateMany(filter, endUpdate(reason, by, note));
  return r.modifiedCount || 0;
}

// Used for superadmin tokens (shopkeepers are checked through User.activeSessionId).
async function isSessionLive(sid) {
  if (!sid) return false;
  const h = hashSid(sid);
  const hit = liveCache.get(h);
  if (hit && hit.until > Date.now()) return hit.live;
  const { Session } = models();
  const live = !!(await Session.exists({ sidHash: h, endedAt: null, expiresAt: { $gt: new Date() } }));
  liveCache.set(h, { live, until: Date.now() + LIVE_CACHE_MS });
  if (liveCache.size > 5000) liveCache.clear();
  return live;
}

// "Last active" — written at most every 2 minutes per session, never blocks the request.
function touchSession(sid, ip) {
  if (!sid) return;
  const h = hashSid(sid);
  const now = Date.now();
  if ((lastTouch.get(h) || 0) > now - TOUCH_EVERY_MS) return;
  lastTouch.set(h, now);
  if (lastTouch.size > 10000) lastTouch.clear();
  const { Session } = models();
  if (!Session?.updateOne) return;
  Promise.resolve(Session.updateOne({ sidHash: h, endedAt: null }, { $set: { lastSeenAt: new Date(now), ...(ip ? { lastIp: String(ip).slice(0, 64) } : {}) } })).catch(() => {});
}

async function logActivity(entry) {
  try {
    const { ActivityLog } = models();
    if (!ActivityLog?.create) return;
    await ActivityLog.create({
      action: entry.action,
      actor: entry.actor?._id || entry.actor || null,
      actorRole: entry.actorRole || entry.actor?.role || '',
      target: entry.target?._id || entry.target || null,
      shop: entry.shop?._id || entry.shop || null,
      session: entry.session?._id || entry.session || null,
      ip: String(entry.ip || '').slice(0, 64),
      device: String(entry.device || '').slice(0, 120),
      note: String(entry.note || '').slice(0, 240),
    });
  } catch (e) {
    console.error('[activity] log failed', e.message);
  }
}

module.exports = {
  hashSid, newSid, parseUserAgent, startSession, endSessionBySid, endSessionById, endUserSessions,
  isSessionLive, touchSession, logActivity, ttlMs,
};

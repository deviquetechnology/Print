// Super Admin -> Sessions & Activity: every login device, revoke / sign out, suspend shop, audit log.
const express = require('express');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError, escapeRegex } = require('../utils/http');
const { requireAuth, requireRole } = require('../middleware/auth');
const { clientIp } = require('../middleware/rateLimit');
const { Session, ActivityLog, User, Shop } = require('../models');
const { hashSid, endSessionById, endUserSessions, logActivity } = require('../services/sessions');
const { setShopStatus } = require('../services/shopStatus');
const { disconnectUser } = require('../services/realtime');

const router = express.Router();
router.use(requireAuth, requireRole('superadmin'));

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const page = (req) => {
  const p = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(5, Number(req.query.limit) || 25));
  return { p, limit, skip: (p - 1) * limit };
};
const ONLINE_MS = 5 * 60 * 1000;

async function userFilter(q) {
  if (!q) return null;
  const rx = new RegExp(escapeRegex(q), 'i');
  const [users, shops] = await Promise.all([
    User.find({ $or: [{ email: rx }, { name: rx }, { phone: rx }] }).select('_id').limit(200).lean(),
    Shop.find({ $or: [{ name: rx }, { slug: rx }, { city: rx }] }).select('_id owner').limit(200).lean(),
  ]);
  return { ids: [...users.map((u) => u._id), ...shops.map((s) => s.owner)], shops: shops.map((s) => s._id), rx };
}

function view(s, currentHash) {
  const now = Date.now();
  const expired = !s.endedAt && new Date(s.expiresAt).getTime() <= now;
  return {
    _id: s._id,
    user: s.user ? { _id: s.user._id, name: s.user.name, email: s.user.email, role: s.user.role } : null,
    shop: s.shop ? { _id: s.shop._id, name: s.shop.name, slug: s.shop.slug, status: s.shop.status, suspendedReason: s.shop.suspendedReason } : null,
    role: s.role,
    method: s.method,
    ip: s.ip,
    lastIp: s.lastIp || s.ip,
    browser: s.browser,
    browserVersion: s.browserVersion,
    os: s.os,
    deviceType: s.deviceType,
    device: s.device,
    location: s.location,
    userAgent: s.userAgent,
    createdAt: s.createdAt,
    lastSeenAt: s.lastSeenAt,
    expiresAt: s.expiresAt,
    endedAt: s.endedAt || (expired ? s.expiresAt : null),
    endReason: s.endReason || (expired ? 'expired' : null),
    endNote: s.endNote,
    endedBy: s.endedBy ? { _id: s.endedBy._id, name: s.endedBy.name, email: s.endedBy.email } : null,
    live: !s.endedAt && !expired,
    online: !s.endedAt && !expired && now - new Date(s.lastSeenAt).getTime() < ONLINE_MS,
    current: s.sidHash === currentHash,
  };
}

const populate = (q) => q.populate('user', 'name email role').populate('shop', 'name slug status suspendedReason').populate('endedBy', 'name email');

// counters on top of the page
router.get('/summary', asyncHandler(async (_req, res) => {
  const now = new Date();
  const live = { endedAt: null, expiresAt: { $gt: now } };
  const [active, online, admins, shopkeepers, revoked24h, suspendedShops, failed24h] = await Promise.all([
    Session.countDocuments(live),
    Session.countDocuments({ ...live, lastSeenAt: { $gt: new Date(now - ONLINE_MS) } }),
    Session.countDocuments({ ...live, role: 'superadmin' }),
    Session.countDocuments({ ...live, role: 'shopkeeper' }),
    Session.countDocuments({ endReason: { $in: ['revoked', 'revoked_all', 'suspended'] }, endedAt: { $gt: new Date(now - 864e5) } }),
    Shop.countDocuments({ status: 'suspended' }),
    ActivityLog.countDocuments({ action: 'login_failed', createdAt: { $gt: new Date(now - 864e5) } }),
  ]);
  res.json({ active, online, admins, shopkeepers, revoked24h, suspendedShops, failed24h });
}));

// list: ?status=active|ended&role=superadmin|shopkeeper&q=
router.get('/', asyncHandler(async (req, res) => {
  const { p, limit, skip } = page(req);
  const now = new Date();
  const filter = req.query.status === 'ended'
    ? { $or: [{ endedAt: { $ne: null } }, { expiresAt: { $lte: now } }] }
    : { endedAt: null, expiresAt: { $gt: now } };
  if (['superadmin', 'shopkeeper'].includes(req.query.role)) filter.role = req.query.role;
  const uf = await userFilter(String(req.query.q || '').trim().slice(0, 80));
  if (uf) filter.$and = [{ $or: [{ user: { $in: uf.ids } }, { shop: { $in: uf.shops } }, { ip: uf.rx }, { lastIp: uf.rx }] }];
  const sort = req.query.status === 'ended' ? { endedAt: -1, expiresAt: -1 } : { lastSeenAt: -1 };
  const [items, total] = await Promise.all([
    populate(Session.find(filter).sort(sort).skip(skip).limit(limit)).lean(),
    Session.countDocuments(filter),
  ]);
  const current = hashSid(req.authSessionId);
  res.json({ items: items.map((s) => view(s, current)), total, page: p, limit });
}));

// audit log: ?action=&q=
router.get('/activity', asyncHandler(async (req, res) => {
  const { p, limit, skip } = page(req);
  const filter = {};
  const groups = {
    logins: ['login', 'register', 'logout'],
    security: ['login_failed', 'login_otp_sent', 'password_changed', 'password_reset', 'session_replaced'],
    admin: ['session_revoked', 'sessions_revoked_all', 'shop_suspended', 'shop_activated'],
  };
  if (groups[req.query.group]) filter.action = { $in: groups[req.query.group] };
  const uf = await userFilter(String(req.query.q || '').trim().slice(0, 80));
  if (uf) filter.$or = [{ target: { $in: uf.ids } }, { actor: { $in: uf.ids } }, { shop: { $in: uf.shops } }, { ip: uf.rx }];
  const [items, total] = await Promise.all([
    ActivityLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .populate('actor', 'name email role').populate('target', 'name email role').populate('shop', 'name slug status').lean(),
    ActivityLog.countDocuments(filter),
  ]);
  res.json({ items, total, page: p, limit });
}));

// one session + the user's other devices + recent activity
router.get('/:id', asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Session Not Found');
  const s = await populate(Session.findById(req.params.id)).lean();
  if (!s) throw new HttpError(404, 'Session Not Found');
  const now = new Date();
  const [otherLive, activity] = await Promise.all([
    Session.countDocuments({ user: s.user?._id, endedAt: null, expiresAt: { $gt: now }, _id: { $ne: s._id } }),
    ActivityLog.find({ target: s.user?._id }).sort({ createdAt: -1 }).limit(15).populate('actor', 'name email').lean(),
  ]);
  res.json({ session: view(s, hashSid(req.authSessionId)), otherLive, activity });
}));

const reasonSchema = S.z.object({ reason: S.z.string().trim().max(200).optional() });

// sign out one device
router.post('/:id/revoke', validate(reasonSchema), asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Session Not Found');
  const s = await Session.findById(req.params.id).lean();
  if (!s) throw new HttpError(404, 'Session Not Found');
  if (s.sidHash === hashSid(req.authSessionId)) throw new HttpError(400, 'This Is Your Current Session. Use Logout Instead.', 'CURRENT_SESSION');
  const ended = await endSessionById(s._id, 'revoked', req.user._id, req.body.reason || 'Signed out by Super Admin');
  if (!ended) throw new HttpError(409, 'Session Already Ended', 'ALREADY_ENDED');
  if (s.role === 'shopkeeper') {
    const owner = await User.findById(s.user).select('+activeSessionId');
    if (owner?.activeSessionId && hashSid(owner.activeSessionId) === s.sidHash) {
      owner.activeSessionId = null;
      await owner.save();
    }
  }
  disconnectUser(s.user);
  await logActivity({ action: 'session_revoked', actor: req.user, actorRole: 'superadmin', target: s.user, shop: s.shop, session: s._id, ip: clientIp(req), device: `${s.browser} · ${s.device} · ${s.lastIp || s.ip}`, note: req.body.reason || '' });
  res.json({ ok: true });
}));

// sign a user out of every device (your own account: every device except this one)
router.post('/user/:userId/revoke-all', validate(reasonSchema), asyncHandler(async (req, res) => {
  if (!isId(req.params.userId)) throw new HttpError(404, 'User Not Found');
  const user = await User.findById(req.params.userId).select('+activeSessionId');
  if (!user) throw new HttpError(404, 'User Not Found');
  const self = String(user._id) === String(req.user._id);
  const count = await endUserSessions(user._id, 'revoked_all', req.user._id, { exceptSid: self ? req.authSessionId : null, note: req.body.reason || '' });
  if (!self) {
    user.tokenVersion = (user.tokenVersion || 0) + 1; // also kills old tokens that had no session id
    user.activeSessionId = null;
    await user.save();
    disconnectUser(user._id);
  }
  await logActivity({ action: 'sessions_revoked_all', actor: req.user, actorRole: 'superadmin', target: user, shop: user.shop, ip: clientIp(req), note: `${count} device(s) signed out${self ? ' (kept this device)' : ''}${req.body.reason ? ` · ${req.body.reason}` : ''}` });
  res.json({ ok: true, count });
}));

// suspend / activate the shop behind a session
router.post('/shop/:shopId/status', validate(S.z.object({
  status: S.z.enum(['active', 'suspended']),
  reason: S.z.string().trim().max(240).optional(),
  signOut: S.z.boolean().optional(),
})), asyncHandler(async (req, res) => {
  if (!isId(req.params.shopId)) throw new HttpError(404, 'Shop Not Found');
  const { shop, signedOut } = await setShopStatus(req.params.shopId, req.body.status, {
    by: req.user, ip: clientIp(req), reason: req.body.reason, signOut: req.body.signOut !== false,
  });
  res.json({ shop: { _id: shop._id, name: shop.name, status: shop.status, suspendedReason: shop.suspendedReason }, signedOut });
}));

module.exports = router;

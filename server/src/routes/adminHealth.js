// Super Admin -> Shop Health: shops that stopped printing, so they can be called before they churn.
const express = require('express');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError, escapeRegex } = require('../utils/http');
const { requireAuth, requireRole } = require('../middleware/auth');
const { Shop, User, Session } = require('../models');
const { subscriptionStatus } = require('../services/subscription');
const { healthOf, idleDays, OUTCOMES, DAY } = require('../services/shopHealth');

const router = express.Router();
router.use(requireAuth, requireRole('superadmin'));

const SEGMENTS = ['call', 'inactive', 'never', 'cooling', 'healthy', 'new', 'snoozed', 'expiring', 'lapsed', 'all'];

function parse(req) {
  const days = Math.min(90, Math.max(3, Number(req.query.days) || 7));
  const segment = SEGMENTS.includes(req.query.segment) ? req.query.segment : 'call';
  const planScope = req.query.plan === 'all' ? 'all' : 'active'; // active = only shops with a running plan
  return { days, segment, planScope, q: String(req.query.q || '').trim() };
}

function filters(now, days) {
  const cutoff = new Date(now - days * DAY);
  const twoDays = new Date(now - 2 * DAY);
  const notSnoozed = { $or: [{ 'followUp.snoozedUntil': null }, { 'followUp.snoozedUntil': { $lte: new Date(now) } }] };
  const inactive = { lastJobAt: { $ne: null, $lte: cutoff } };
  const never = { lastJobAt: null, createdAt: { $lte: cutoff } };
  return {
    inactive,
    never,
    call: { $and: [{ $or: [inactive, never] }, notSnoozed] },
    snoozed: { $and: [{ $or: [inactive, never] }, { 'followUp.snoozedUntil': { $gt: new Date(now) } }] },
    cooling: { lastJobAt: { $gt: cutoff, $lte: twoDays } },
    healthy: { lastJobAt: { $gt: twoDays } },
    new: { lastJobAt: null, createdAt: { $gt: cutoff } },
    all: {},
  };
}

function scopeOf(now, segment, planScope) {
  const n = new Date(now);
  if (segment === 'expiring') return { status: 'active', subscriptionEndsAt: { $gt: n, $lte: new Date(now + 7 * DAY) } };
  if (segment === 'lapsed') return { status: 'active', subscriptionEndsAt: { $gt: new Date(now - 30 * DAY), $lte: n } };
  return planScope === 'all' ? { status: 'active' } : { status: 'active', subscriptionEndsAt: { $gt: n } };
}

async function searchFilter(q) {
  if (!q) return null;
  const rx = new RegExp(escapeRegex(q), 'i');
  const owners = await User.find({ $or: [{ email: rx }, { name: rx }, { phone: rx }] }).select('_id');
  return { $or: [{ name: rx }, { slug: rx }, { city: rx }, { phone: rx }, { owner: { $in: owners.map((o) => o._id) } }] };
}

async function buildQuery(req, now) {
  const { days, segment, planScope, q } = parse(req);
  const f = filters(now, days);
  const parts = [scopeOf(now, segment, planScope)];
  if (f[segment]) parts.push(f[segment]);
  const sf = await searchFilter(q);
  if (sf) parts.push(sf);
  // oldest activity first = most at risk on top
  const sort = segment === 'expiring' || segment === 'lapsed' ? { subscriptionEndsAt: 1 } : { lastJobAt: 1, createdAt: 1 };
  return { query: { $and: parts }, sort, days, segment, planScope };
}

// last time the owner had the dashboard open (session "last active")
async function lastSeenByShop(shopIds) {
  if (!shopIds.length) return new Map();
  const rows = await Session.aggregate([
    { $match: { shop: { $in: shopIds }, role: 'shopkeeper' } },
    { $group: { _id: '$shop', lastSeenAt: { $max: '$lastSeenAt' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.lastSeenAt]));
}

function row(s, seen, days, now) {
  const phone = s.phone || s.owner?.phone || '';
  return {
    _id: s._id,
    name: s.name,
    slug: s.slug,
    city: s.city || '',
    phone,
    owner: s.owner ? { name: s.owner.name, email: s.owner.email, phone: s.owner.phone, lastLoginAt: s.owner.lastLoginAt } : null,
    plan: s.currentPlan?.name || '',
    subscriptionEndsAt: s.subscriptionEndsAt,
    subscription: subscriptionStatus(s),
    createdAt: s.createdAt,
    lastJobAt: s.lastJobAt,
    lastCustomerJobAt: s.lastCustomerJobAt,
    jobsLifetime: s.jobsLifetime || 0,
    lastSeenAt: seen.get(String(s._id)) || s.owner?.lastLoginAt || null,
    health: healthOf(s, days, now),
    idleDays: idleDays(s, now),
    followUp: s.followUp?.at ? s.followUp : null,
  };
}

router.get('/', asyncHandler(async (req, res) => {
  const now = Date.now();
  const p = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const { query, sort, days, segment, planScope } = await buildQuery(req, now);
  const f = filters(now, days);
  const base = scopeOf(now, 'call', planScope);
  const count = (extra, scope = base) => Shop.countDocuments({ $and: [scope, extra] });
  const [items, total, summary] = await Promise.all([
    Shop.find(query).sort(sort).skip((p - 1) * limit).limit(limit)
      .populate('owner', 'name email phone lastLoginAt').populate('currentPlan', 'name').lean(),
    Shop.countDocuments(query),
    Promise.all([
      count(f.healthy), count(f.cooling), count(f.inactive), count(f.never), count(f.new),
      count(f.call), count(f.snoozed),
      count({}, scopeOf(now, 'expiring')), count({}, scopeOf(now, 'lapsed')),
    ]).then(([healthy, cooling, inactive, never, fresh, call, snoozed, expiring, lapsed]) => ({
      healthy, cooling, inactive, never, new: fresh, call, snoozed, expiring, lapsed,
    })),
  ]);
  const seen = await lastSeenByShop(items.map((s) => s._id));
  res.json({
    days, segment, planScope, summary, outcomes: OUTCOMES,
    items: items.map((s) => row(s, seen, days, now)),
    total, page: p, limit,
  });
}));

router.get('/export.csv', asyncHandler(async (req, res) => {
  const now = Date.now();
  const { query, sort, days } = await buildQuery(req, now);
  const items = await Shop.find(query).sort(sort).limit(5000)
    .populate('owner', 'name email phone lastLoginAt').populate('currentPlan', 'name').lean();
  const seen = await lastSeenByShop(items.map((s) => s._id));
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // CSV injection guard
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const d = (x) => (x ? new Date(x).toISOString().slice(0, 10) : '');
  const out = [['Shop', 'Link', 'Owner', 'Phone', 'Email', 'City', 'Plan', 'Plan Ends', 'Last Job', 'Days Idle', 'Jobs (Lifetime)', 'Last Dashboard Visit', 'Registered', 'Last Call', 'Call Outcome', 'Call Note']];
  items.forEach((s) => {
    const r = row(s, seen, days, now);
    out.push([r.name, `/s/${r.slug}`, r.owner?.name, r.phone, r.owner?.email, r.city, r.plan, d(r.subscriptionEndsAt), d(r.lastJobAt) || 'Never', r.idleDays, r.jobsLifetime, d(r.lastSeenAt), d(r.createdAt), d(r.followUp?.at), OUTCOMES[r.followUp?.outcome] || '', r.followUp?.note || '']);
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="shop-health-${new Date(now).toISOString().slice(0, 10)}.csv"`);
  res.send(`\uFEFF${out.map((r) => r.map(esc).join(',')).join('\n')}`);
}));

const followUpBody = S.z.object({
  outcome: S.z.enum(Object.keys(OUTCOMES)),
  note: S.z.string().trim().max(500).optional().default(''),
  snoozeDays: S.z.coerce.number().int().min(0).max(90).optional().default(0),
});

// Log a call. Snooze hides the shop from the call list for N days (it comes back at once if it starts printing and stops again).
router.post('/shops/:id/follow-up', validate(followUpBody), asyncHandler(async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) throw new HttpError(404, 'Shop Not Found');
  const at = new Date();
  const { outcome, note, snoozeDays } = req.body;
  const entry = { outcome, note, at, byName: req.user.name || req.user.email || 'Admin' };
  const shop = await Shop.findByIdAndUpdate(req.params.id, {
    $set: {
      followUp: { ...entry, by: req.user._id, snoozedUntil: snoozeDays ? new Date(at.getTime() + snoozeDays * DAY) : null },
    },
    $push: { followUpLog: { $each: [entry], $position: 0, $slice: 30 } },
  }, { returnDocument: 'after' }).select('name followUp followUpLog').lean();
  if (!shop) throw new HttpError(404, 'Shop Not Found');
  res.json({ shop });
}));

// Clear a snooze (put the shop back on the call list)
router.delete('/shops/:id/snooze', asyncHandler(async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) throw new HttpError(404, 'Shop Not Found');
  const r = await Shop.updateOne({ _id: req.params.id }, { $set: { 'followUp.snoozedUntil': null } });
  if (!r.matchedCount) throw new HttpError(404, 'Shop Not Found');
  res.json({ ok: true });
}));

module.exports = router;

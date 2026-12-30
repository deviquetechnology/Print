// Shop health: last activity per shop, used by Super Admin -> Shop Health
// to find shops that stopped printing so they can be called before they churn.
const models = () => require('../models');

const DAY = 24 * 3600 * 1000;

const OUTCOMES = {
  reached: 'Talked To Owner',
  no_answer: 'No Answer',
  call_back: 'Call Back Later',
  will_use: 'Will Start Using Again',
  not_interested: 'Not Interested',
  issue: 'Has A Problem / Complaint',
};

// Called after every new job. Never blocks or fails the upload.
function touchShopActivity(shopId, origin = 'customer', at = new Date()) {
  const { Shop } = models();
  if (!Shop?.updateOne || !shopId) return Promise.resolve();
  const set = { lastJobAt: at, 'followUp.snoozedUntil': null };
  if (origin === 'customer') set.lastCustomerJobAt = at;
  return Promise.resolve(Shop.updateOne({ _id: shopId }, { $set: set, $inc: { jobsLifetime: 1 } })).catch((e) => {
    console.error('[health] touch failed', e.message);
  });
}

// One time at boot: shops without lastJobAt get it from the job records that are still stored.
async function backfillShopActivity() {
  const { Shop, Job } = models();
  const missing = await Shop.find({ lastJobAt: null }).select('_id').lean();
  if (!missing.length) return 0;
  const rows = await Job.aggregate([
    { $match: { shop: { $in: missing.map((s) => s._id) } } },
    {
      $group: {
        _id: '$shop',
        last: { $max: '$createdAt' },
        lastCustomer: { $max: { $cond: [{ $eq: ['$origin', 'shop'] }, null, '$createdAt'] } },
        n: { $sum: 1 },
      },
    },
  ]);
  if (!rows.length) return 0;
  await Shop.bulkWrite(rows.map((r) => ({
    updateOne: {
      filter: { _id: r._id, lastJobAt: null },
      update: { $set: { lastJobAt: r.last, lastCustomerJobAt: r.lastCustomer || null, jobsLifetime: r.n } },
    },
  })));
  return rows.length;
}

/**
 * Bucket of one shop.
 *  healthy   – job in the last 2 days
 *  cooling   – last job 2..N days ago
 *  inactive  – no job for N+ days (call list)
 *  never     – registered N+ days ago and never got a single job
 *  new       – registered less than N days ago, no job yet
 */
function healthOf(shop, days, now = Date.now()) {
  const last = shop.lastJobAt ? new Date(shop.lastJobAt).getTime() : null;
  const created = new Date(shop.createdAt).getTime();
  if (!last) return now - created >= days * DAY ? 'never' : 'new';
  const idle = now - last;
  if (idle >= days * DAY) return 'inactive';
  if (idle >= 2 * DAY) return 'cooling';
  return 'healthy';
}

const idleDays = (shop, now = Date.now()) => {
  const ref = shop.lastJobAt || shop.createdAt;
  return Math.max(0, Math.floor((now - new Date(ref).getTime()) / DAY));
};

module.exports = { touchShopActivity, backfillShopActivity, healthOf, idleDays, OUTCOMES, DAY };

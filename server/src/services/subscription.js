const { Shop, Subscription } = require('../models');
const { addDays } = require('../utils/time');

/**
 * Adds `days` to a shop's subscription. If the shop still has an active plan,
 * the new period stacks on top of the current end date (no days are lost).
 */
async function addSubscription({ shopId, plan = null, days, source, payment = null, activationCode = null, referral = null, note, createdBy = null, session }) {
  if (!days || days < 1) throw new Error('days must be >= 1');
  const shop = await Shop.findById(shopId).session(session || null);
  if (!shop) throw new Error('Shop not found');
  const now = new Date();
  const startsAt = shop.subscriptionEndsAt && shop.subscriptionEndsAt > now ? shop.subscriptionEndsAt : now;
  const endsAt = addDays(startsAt, days);

  // Atomic update guarded on the end date we read, so two parallel activations both count
  const updated = await Shop.findOneAndUpdate(
    { _id: shop._id, subscriptionEndsAt: shop.subscriptionEndsAt },
    { $set: { subscriptionEndsAt: endsAt, ...(plan ? { currentPlan: plan._id || plan } : {}) } },
    { new: true, session }
  );
  if (!updated) return addSubscription({ shopId, plan, days, source, payment, activationCode, referral, note, createdBy, session }); // retry on race

  const [sub] = await Subscription.create(
    [{ shop: shop._id, plan: plan ? plan._id || plan : null, source, days, startsAt, endsAt, payment, activationCode, ...(referral ? { referral } : {}), note, createdBy }],
    { session }
  );
  return { shop: updated, subscription: sub };
}

/**
 * Superadmin: add (+N) or remove (-N) days. Removing can never go below "now";
 * if the end date reaches now, the subscription simply expires.
 */
async function adjustSubscription({ shopId, days, note, createdBy = null }) {
  if (days > 0) return addSubscription({ shopId, days, source: 'admin', note: note || `Manual extend ${days} days`, createdBy });
  const shop = await Shop.findById(shopId);
  if (!shop) throw new Error('Shop not found');
  const now = new Date();
  const current = shop.subscriptionEndsAt && shop.subscriptionEndsAt > now ? shop.subscriptionEndsAt : now;
  const wanted = addDays(current, days); // days is negative
  const endsAt = wanted > now ? wanted : now;
  const removed = Math.round(((current - endsAt) / 86400000) * 100) / 100;
  const updated = await Shop.findOneAndUpdate({ _id: shop._id }, { $set: { subscriptionEndsAt: endsAt } }, { new: true });
  const sub = await Subscription.create({
    shop: shop._id, source: 'admin', days: -removed, startsAt: now, endsAt, note: note || `Manual decrease ${Math.abs(days)} days${endsAt <= now ? ' (expired)' : ''}`, createdBy,
  });
  return { shop: updated, subscription: sub, removedDays: removed };
}

function subscriptionStatus(shop) {
  const now = new Date();
  const active = !!(shop.subscriptionEndsAt && shop.subscriptionEndsAt > now);
  return {
    active,
    endsAt: shop.subscriptionEndsAt,
    daysLeft: active ? Math.ceil((shop.subscriptionEndsAt - now) / 86400000) : 0,
    suspended: shop.status === 'suspended',
  };
}

module.exports = { addSubscription, adjustSubscription, subscriptionStatus };

const { Shop, Subscription } = require('../models');
const { addDays } = require('../utils/time');

/**
 * Adds `days` to a shop's subscription. If the shop still has an active plan,
 * the new period stacks on top of the current end date (no days are lost).
 */
async function addSubscription({ shopId, plan = null, days, source, payment = null, activationCode = null, note, createdBy = null, session }) {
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
  if (!updated) return addSubscription({ shopId, plan, days, source, payment, activationCode, note, createdBy, session }); // retry on race

  const [sub] = await Subscription.create(
    [{ shop: shop._id, plan: plan ? plan._id || plan : null, source, days, startsAt, endsAt, payment, activationCode, note, createdBy }],
    { session }
  );
  return { shop: updated, subscription: sub };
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

module.exports = { addSubscription, subscriptionStatus };

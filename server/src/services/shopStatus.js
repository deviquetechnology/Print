// Suspend / activate a shop. Suspending also signs the owner out of every device (optional).
const { Shop, User } = require('../models');
const { HttpError } = require('../utils/http');
const { endUserSessions, logActivity } = require('./sessions');
const { disconnectUser } = require('./realtime');

async function setShopStatus(shopId, status, { by, ip = '', reason = '', signOut = true } = {}) {
  const shop = await Shop.findById(shopId);
  if (!shop) throw new HttpError(404, 'Shop Not Found');
  const cleanReason = String(reason || '').trim().slice(0, 240);
  let signedOut = 0;
  if (status === 'suspended') {
    shop.status = 'suspended';
    shop.suspendedAt = new Date();
    shop.suspendedReason = cleanReason;
    shop.suspendedBy = by?._id || by || null;
    await shop.save();
    if (signOut) {
      signedOut = await endUserSessions(shop.owner, 'suspended', by?._id || by, { note: cleanReason || 'Shop suspended' });
      await User.updateOne({ _id: shop.owner }, { $set: { activeSessionId: null } });
      disconnectUser(shop.owner);
    }
    await logActivity({ action: 'shop_suspended', actor: by, actorRole: 'superadmin', target: shop.owner, shop, ip, note: [cleanReason || 'No reason given', signOut ? `${signedOut} device(s) signed out` : 'Devices kept signed in'].join(' · ') });
  } else {
    shop.status = 'active';
    shop.suspendedAt = null;
    shop.suspendedReason = '';
    shop.suspendedBy = null;
    await shop.save();
    await logActivity({ action: 'shop_activated', actor: by, actorRole: 'superadmin', target: shop.owner, shop, ip, note: cleanReason });
  }
  return { shop, signedOut };
}

module.exports = { setShopStatus };

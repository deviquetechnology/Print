const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { HttpError, asyncHandler } = require('../utils/http');
const { User, Shop } = require('../models');

const { isSessionLive, touchSession } = require('../services/sessions');
const { clientIp } = require('./rateLimit');

// sid = the login session (one per device). Shopkeepers: one live device (User.activeSessionId).
// Super admin: any number of devices, each one listed + revocable on Sessions & Activity.
function signToken(user, sessionId) {
  const sid = user.role === 'shopkeeper' ? (user.activeSessionId || '') : (sessionId || '');
  return jwt.sign({ sub: String(user._id), role: user.role, tv: user.tokenVersion || 0, sid }, env.jwtSecret, { expiresIn: env.jwtExpiresIn, algorithm: 'HS256' });
}

const requireAuth = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new HttpError(401, 'Please Login', 'UNAUTHENTICATED');
  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, 'Session Expired, Please Login Again', 'UNAUTHENTICATED');
  }
  const user = await User.findById(payload.sub).select('+activeSessionId');
  if (!user || !user.active) throw new HttpError(401, 'Account Not Found Or Disabled', 'UNAUTHENTICATED');
  if ((payload.tv || 0) !== (user.tokenVersion || 0)) throw new HttpError(401, 'Password Changed. Please Login Again', 'UNAUTHENTICATED');
  if (user.role === 'shopkeeper' && (!payload.sid || payload.sid !== user.activeSessionId)) {
    // activeSessionId set to someone else's sid = really signed in on another device.
    // activeSessionId empty = signed out (by admin, suspend, logout) -> say the real reason.
    if (user.activeSessionId) throw new HttpError(401, 'This Account Was Signed In On Another Device', 'SESSION_REPLACED');
    const shop = user.shop ? await Shop.findById(user.shop).select('status suspendedReason').lean() : null;
    if (shop && shop.status === 'suspended') {
      const why = shop.suspendedReason ? ` Reason: ${shop.suspendedReason}` : '';
      throw new HttpError(401, `Your Shop Is Suspended. Please Contact Support.${why}`, 'SHOP_SUSPENDED');
    }
    throw new HttpError(401, 'You Were Signed Out. Please Login Again', 'SESSION_REVOKED');
  }
  // admin tokens with a session id stop working the moment that session is revoked
  if (user.role !== 'shopkeeper' && payload.sid && !(await isSessionLive(payload.sid))) throw new HttpError(401, 'This Session Was Signed Out. Please Login Again', 'SESSION_REVOKED');
  touchSession(payload.sid, clientIp(req));
  req.user = user;
  req.authSessionId = payload.sid || null;
  next();
});

const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return next(new HttpError(403, 'Not Allowed', 'FORBIDDEN'));
  return next();
};

// Loads req.shop for shopkeepers. Suspended shops are blocked everywhere except /me.
const loadShop = asyncHandler(async (req, _res, next) => {
  const shop = await Shop.findOne({ _id: req.user.shop, owner: req.user._id });
  if (!shop) throw new HttpError(404, 'Shop Not Found', 'SHOP_NOT_FOUND');
  req.shop = shop;
  next();
});

const requireNotSuspended = (req, _res, next) => {
  if (req.shop.status === 'suspended') {
    return next(new HttpError(403, 'Your Shop Is Suspended. Please Contact Support.', 'SHOP_SUSPENDED'));
  }
  return next();
};

const requireActiveSubscription = (req, _res, next) => {
  if (!req.shop.hasActiveSubscription()) {
    return next(new HttpError(402, 'Subscription Expired', 'SUBSCRIPTION_EXPIRED'));
  }
  return next();
};

module.exports = { signToken, requireAuth, requireRole, loadShop, requireNotSuspended, requireActiveSubscription };

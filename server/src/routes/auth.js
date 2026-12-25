const express = require('express');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { slugify, randomCode } = require('../utils/codes');
const { authLimiter, authIpLimiter, captchaLimiter } = require('../middleware/rateLimit');
const bcrypt = require('bcryptjs');
const { signToken, requireAuth } = require('../middleware/auth');
const { User, Shop } = require('../models');
const { subscriptionStatus } = require('../services/subscription');
const { createCaptcha, verifyCaptcha } = require('../services/captcha');
const { env } = require('../config/env');

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync('devique-dummy-password', 12);

async function uniqueSlug(name) {
  const base = slugify(name) || 'shop';
  for (let i = 0; i < 20; i += 1) {
    const slug = i === 0 ? base : `${base}-${randomCode(4).toLowerCase()}`;
    // eslint-disable-next-line no-await-in-loop
    if (!(await Shop.exists({ slug }))) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

// New captcha image for the login / register form (never cached)
router.get('/captcha', captchaLimiter, (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ enabled: env.captcha, ...(env.captcha ? createCaptcha() : {}) });
});

async function checkCaptcha(body) {
  if (!env.captcha) return;
  if (!body.captchaId || !body.captchaText) throw new HttpError(400, 'Please Enter The Captcha', 'CAPTCHA_REQUIRED');
  if (!(await verifyCaptcha(body.captchaId, body.captchaText))) throw new HttpError(400, 'Wrong Captcha. Please Try The New One.', 'CAPTCHA_WRONG');
}

const publicShop = (shop) => shop && {
  id: shop._id, name: shop.name, slug: shop.slug, phone: shop.phone, address: shop.address, city: shop.city,
  status: shop.status, subscription: subscriptionStatus(shop), currentPlan: shop.currentPlan, trialUsed: shop.trialUsed,
};

router.post('/register', authIpLimiter, authLimiter, validate(S.register), asyncHandler(async (req, res) => {
  await checkCaptcha(req.body);
  const { shopName, name, email, phone, password, city, address } = req.body;
  if (await User.exists({ email })) throw new HttpError(409, 'Email Already Registered. Please Login.', 'EMAIL_TAKEN');
  const user = new User({ name, email, phone, role: 'shopkeeper' });
  await user.setPassword(password);
  const shop = new Shop({ name: shopName, slug: await uniqueSlug(shopName), owner: user._id, phone, city, address });
  user.shop = shop._id;
  await user.save();
  try {
    await shop.save();
  } catch (e) {
    await User.deleteOne({ _id: user._id });
    throw e;
  }
  res.status(201).json({ token: signToken(user), user, shop: publicShop(shop) });
}));

router.post('/login', authIpLimiter, authLimiter, validate(S.login), asyncHandler(async (req, res) => {
  await checkCaptcha(req.body);
  const { email, password, role } = req.body;
  const user = await User.findOne({ email }).select('+passwordHash');
  // same bcrypt cost when the email does not exist, so response time does not reveal registered emails
  if (!user) await bcrypt.compare(password, DUMMY_HASH);
  if (!user || !(await user.checkPassword(password))) throw new HttpError(401, 'Wrong Email Or Password', 'BAD_LOGIN');
  if (!user.active) throw new HttpError(403, 'Account Disabled', 'DISABLED');
  if (role && user.role !== role) throw new HttpError(403, 'Not Allowed Here', 'WRONG_ROLE');
  user.lastLoginAt = new Date();
  await user.save();
  const shop = user.shop ? await Shop.findById(user.shop) : null;
  // one login form for everyone: the client opens the right dashboard from "role"
  const redirect = user.role === 'superadmin' ? '/admin' : '/dashboard';
  res.json({ token: signToken(user), user, role: user.role, redirect, shop: publicShop(shop) });
}));

router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const shop = req.user.shop ? await Shop.findById(req.user.shop).populate('currentPlan', 'name') : null;
  res.json({ user: req.user, shop: publicShop(shop) });
}));

router.post('/change-password', authLimiter, requireAuth, validate(S.changePassword), asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!(await user.checkPassword(req.body.currentPassword))) throw new HttpError(400, 'Current Password Is Wrong', 'BAD_PASSWORD');
  if (req.body.currentPassword === req.body.newPassword) throw new HttpError(400, 'New Password Must Be Different', 'SAME_PASSWORD');
  await user.setPassword(req.body.newPassword);
  user.tokenVersion = (user.tokenVersion || 0) + 1; // logs out every other device / stolen token
  await user.save();
  res.json({ ok: true, token: signToken(user) }); // this device stays logged in
}));

module.exports = router;
module.exports.publicShop = publicShop;
module.exports.uniqueSlug = uniqueSlug;

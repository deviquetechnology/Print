const express = require('express');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { slugify, randomCode } = require('../utils/codes');
const { authLimiter, authIpLimiter, captchaLimiter, emailOtpIpLimiter, emailOtpLimiter } = require('../middleware/rateLimit');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { signToken, requireAuth } = require('../middleware/auth');
const { User, Shop, PendingRegistration, PasswordResetOtp } = require('../models');
const { subscriptionStatus } = require('../services/subscription');
const { createCaptcha, verifyCaptcha } = require('../services/captcha');
const { sendRegistrationOtp, sendPasswordResetOtp } = require('../services/email');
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

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_MS = 60 * 1000;
const OTP_SEND_WINDOW_MS = 60 * 60 * 1000;
const PENDING_REGISTRATION_TTL_MS = 24 * 60 * 60 * 1000;
const OTP_MAX_SENDS = 5;
const OTP_MAX_ATTEMPTS = 5;

function otpPayload(email, otp, purpose) {
  return purpose === 'registration' ? `${email}:${otp}` : `${purpose}:${email}:${otp}`;
}

function makeOtp(email, purpose = 'registration') {
  const otp = crypto.randomInt(0, 1000000).toString().padStart(6, '0');
  const hash = crypto.createHmac('sha256', env.jwtSecret).update(otpPayload(email, otp, purpose)).digest('hex');
  return { otp, hash };
}

function otpMatches(email, otp, expectedHash, purpose = 'registration') {
  const actual = crypto.createHmac('sha256', env.jwtSecret).update(otpPayload(email, otp, purpose)).digest();
  const expected = Buffer.from(expectedHash, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}

function remainingSeconds(until, now) {
  return Math.max(0, Math.ceil((until.getTime() - now.getTime()) / 1000));
}

router.post('/register', emailOtpIpLimiter, emailOtpLimiter, authIpLimiter, authLimiter, validate(S.register), asyncHandler(async (req, res) => {
  await checkCaptcha(req.body);
  const { shopName, name, email, phone, password, city, address } = req.body;
  if (await User.exists({ email })) throw new HttpError(409, 'Email Already Registered. Please Login.', 'EMAIL_TAKEN');

  const now = new Date();
  const pending = await PendingRegistration.findOne({ email });
  if (pending && pending.expiresAt > now) {
    const resendAfter = remainingSeconds(new Date(pending.lastSentAt.getTime() + OTP_RESEND_MS), now);
    if (resendAfter > 0) return res.status(202).json({ otpRequired: true, email, resendAfter: OTP_RESEND_MS / 1000 });
  }

  const sameSendWindow = pending && now - pending.sendWindowStartedAt < OTP_SEND_WINDOW_MS;
  if (sameSendWindow && pending.sendCount >= OTP_MAX_SENDS) {
    throw new HttpError(429, 'Too Many Verification Emails. Please Try Again Later.', 'OTP_SEND_LIMIT');
  }

  const user = new User({ name, email, phone, role: 'shopkeeper' });
  await user.setPassword(password);
  const { otp, hash } = makeOtp(email);
  await sendRegistrationOtp(email, otp);

  await PendingRegistration.findOneAndUpdate(
    { email },
    {
      $set: {
        name, shopName, phone, city, address, passwordHash: user.passwordHash, otpHash: hash,
        attempts: 0, lastSentAt: now, expiresAt: new Date(now.getTime() + OTP_TTL_MS),
        purgeAt: new Date(now.getTime() + PENDING_REGISTRATION_TTL_MS),
        sendWindowStartedAt: sameSendWindow ? pending.sendWindowStartedAt : now,
        sendCount: sameSendWindow ? pending.sendCount + 1 : 1,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  res.status(202).json({ otpRequired: true, email, resendAfter: OTP_RESEND_MS / 1000 });
}));

router.post('/register/resend', emailOtpIpLimiter, emailOtpLimiter, validate(S.registrationEmail), asyncHandler(async (req, res) => {
  const now = new Date();
  const pending = await PendingRegistration.findOne({ email: req.body.email });
  if (!pending) return res.json({ ok: true, resendAfter: OTP_RESEND_MS / 1000 });

  const resendAfter = remainingSeconds(new Date(pending.lastSentAt.getTime() + OTP_RESEND_MS), now);
  if (resendAfter > 0) return res.json({ ok: true, resendAfter: OTP_RESEND_MS / 1000 });
  if (now - pending.sendWindowStartedAt < OTP_SEND_WINDOW_MS && pending.sendCount >= OTP_MAX_SENDS) {
    return res.json({ ok: true, resendAfter: OTP_RESEND_MS / 1000 });
  }

  const { otp, hash } = makeOtp(req.body.email);
  await sendRegistrationOtp(req.body.email, otp);
  const sameSendWindow = now - pending.sendWindowStartedAt < OTP_SEND_WINDOW_MS;
  pending.otpHash = hash;
  pending.attempts = 0;
  pending.lastSentAt = now;
  pending.expiresAt = new Date(now.getTime() + OTP_TTL_MS);
  pending.purgeAt = new Date(now.getTime() + PENDING_REGISTRATION_TTL_MS);
  pending.sendCount = sameSendWindow ? pending.sendCount + 1 : 1;
  if (!sameSendWindow) pending.sendWindowStartedAt = now;
  await pending.save();
  res.json({ ok: true, resendAfter: OTP_RESEND_MS / 1000 });
}));

router.post('/register/verify', emailOtpIpLimiter, emailOtpLimiter, validate(S.registrationOtp), asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  const pending = await PendingRegistration.findOne({ email }).select('+passwordHash +otpHash');
  if (!pending || pending.expiresAt <= new Date()) {
    throw new HttpError(400, 'Verification Code Is Invalid Or Expired. Request A New One.', 'OTP_INVALID');
  }
  if (pending.attempts >= OTP_MAX_ATTEMPTS) {
    throw new HttpError(429, 'Too Many Incorrect Codes. Request A New Verification Code.', 'OTP_ATTEMPTS_EXCEEDED');
  }
  if (!otpMatches(email, otp, pending.otpHash)) {
    const updated = await PendingRegistration.findOneAndUpdate(
      { _id: pending._id, otpHash: pending.otpHash, expiresAt: { $gt: new Date() }, attempts: { $lt: OTP_MAX_ATTEMPTS } },
      { $inc: { attempts: 1 } },
      { new: true }
    ).select('attempts');
    if (!updated) throw new HttpError(429, 'Too Many Incorrect Codes. Request A New Verification Code.', 'OTP_ATTEMPTS_EXCEEDED');
    throw new HttpError(400, 'Verification Code Is Incorrect.', 'OTP_INVALID');
  }
  if (await User.exists({ email })) {
    await PendingRegistration.deleteOne({ _id: pending._id });
    throw new HttpError(409, 'Email Already Registered. Please Login.', 'EMAIL_TAKEN');
  }

  const user = new User({
    name: pending.name,
    email: pending.email,
    phone: pending.phone,
    role: 'shopkeeper',
    passwordHash: pending.passwordHash,
    emailVerifiedAt: new Date(),
  });
  const shop = new Shop({
    name: pending.shopName,
    slug: await uniqueSlug(pending.shopName),
    owner: user._id,
    phone: pending.phone,
    city: pending.city,
    address: pending.address,
  });
  user.shop = shop._id;
  await user.save();
  try {
    await shop.save();
  } catch (error) {
    await User.deleteOne({ _id: user._id });
    throw error;
  }
  await PendingRegistration.deleteOne({ _id: pending._id });
  res.status(201).json({ token: signToken(user), user, shop: publicShop(shop) });
}));

router.post('/password/forgot', emailOtpIpLimiter, emailOtpLimiter, validate(S.registrationEmail), asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await User.findOne({ email, active: true }).select('_id');
  if (!user) return res.json({ ok: true, resendAfter: OTP_RESEND_MS / 1000 });

  const now = new Date();
  const pending = await PasswordResetOtp.findOne({ email });
  if (pending) {
    const resendAfter = remainingSeconds(new Date(pending.lastSentAt.getTime() + OTP_RESEND_MS), now);
    if (resendAfter > 0) return res.json({ ok: true, resendAfter: OTP_RESEND_MS / 1000 });
  }
  const sameSendWindow = pending && now - pending.sendWindowStartedAt < OTP_SEND_WINDOW_MS;
  if (sameSendWindow && pending.sendCount >= OTP_MAX_SENDS) {
    return res.json({ ok: true, resendAfter: OTP_RESEND_MS / 1000 });
  }

  const { otp, hash } = makeOtp(email, 'password-reset');
  await sendPasswordResetOtp(email, otp);
  await PasswordResetOtp.findOneAndUpdate(
    { email },
    {
      $set: {
        otpHash: hash,
        attempts: 0,
        lastSentAt: now,
        expiresAt: new Date(now.getTime() + OTP_TTL_MS),
        purgeAt: new Date(now.getTime() + PENDING_REGISTRATION_TTL_MS),
        sendWindowStartedAt: sameSendWindow ? pending.sendWindowStartedAt : now,
        sendCount: sameSendWindow ? pending.sendCount + 1 : 1,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  res.json({ ok: true, resendAfter: OTP_RESEND_MS / 1000 });
}));

router.post('/password/reset', emailOtpIpLimiter, emailOtpLimiter, validate(S.passwordReset), asyncHandler(async (req, res) => {
  const { email, otp, newPassword } = req.body;
  const pending = await PasswordResetOtp.findOne({ email }).select('+otpHash');
  if (!pending || pending.expiresAt <= new Date()) {
    throw new HttpError(400, 'Verification Code Is Invalid Or Expired. Request A New One.', 'OTP_INVALID');
  }
  if (pending.attempts >= OTP_MAX_ATTEMPTS) {
    throw new HttpError(429, 'Too Many Incorrect Codes. Request A New Verification Code.', 'OTP_ATTEMPTS_EXCEEDED');
  }
  if (!otpMatches(email, otp, pending.otpHash, 'password-reset')) {
    const updated = await PasswordResetOtp.findOneAndUpdate(
      { _id: pending._id, otpHash: pending.otpHash, expiresAt: { $gt: new Date() }, attempts: { $lt: OTP_MAX_ATTEMPTS } },
      { $inc: { attempts: 1 } },
      { new: true }
    ).select('attempts');
    if (!updated) throw new HttpError(429, 'Too Many Incorrect Codes. Request A New Verification Code.', 'OTP_ATTEMPTS_EXCEEDED');
    throw new HttpError(400, 'Verification Code Is Incorrect.', 'OTP_INVALID');
  }

  const consumed = await PasswordResetOtp.findOneAndDelete({
    _id: pending._id,
    otpHash: pending.otpHash,
    expiresAt: { $gt: new Date() },
    attempts: { $lt: OTP_MAX_ATTEMPTS },
  });
  if (!consumed) throw new HttpError(400, 'Verification Code Is Invalid Or Expired. Request A New One.', 'OTP_INVALID');
  const user = await User.findOne({ email, active: true }).select('+passwordHash');
  if (!user) throw new HttpError(400, 'Verification Code Is Invalid Or Expired. Request A New One.', 'OTP_INVALID');
  await user.setPassword(newPassword);
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  res.json({ ok: true });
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

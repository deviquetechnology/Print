const express = require('express');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { slugify, randomCode } = require('../utils/codes');
const { authLimiter, authIpLimiter, captchaLimiter, emailOtpIpLimiter, emailOtpLimiter } = require('../middleware/rateLimit');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { signToken, requireAuth } = require('../middleware/auth');
const { User, Shop, PendingRegistration, PasswordResetOtp, LoginChallenge, AuthEvent } = require('../models');
const { subscriptionStatus } = require('../services/subscription');
const { createCaptcha, verifyCaptcha } = require('../services/captcha');
const { sendRegistrationOtp, sendPasswordResetOtp, sendLoginSecurityOtp } = require('../services/email');
const { clientIp } = require('../middleware/rateLimit');
const { env } = require('../config/env');

const { disconnectUser } = require('../services/realtime');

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
const LOGIN_OTP_TTL_MS = 10 * 60 * 1000;
const SECURITY_WINDOW_MS = 24 * 60 * 60 * 1000;

function deviceInfo(req) {
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const browser = /Edg\//.test(ua) ? 'Microsoft Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Unknown browser';
  const device = /Android/i.test(ua) ? 'Android device' : /iPhone|iPad|iPod/i.test(ua) ? 'Apple mobile device' : /Windows/i.test(ua) ? 'Windows computer' : /Macintosh|Mac OS/i.test(ua) ? 'Mac computer' : /Linux/i.test(ua) ? 'Linux computer' : 'Unknown device';
  const city = env.isProd ? (req.headers['cf-ipcity'] || req.headers['x-vercel-ip-city'] || '') : '';
  const region = env.isProd ? (req.headers['x-vercel-ip-country-region'] || '') : '';
  const country = env.isProd ? (req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || '') : '';
  const location = [city, region, country].map((v) => String(v).replace(/[<>\r\n]/g, '').slice(0, 50)).filter(Boolean).join(', ') || 'Location unavailable';
  return { ip: String(clientIp(req) || '').slice(0, 64), browser, device, location, userAgent: ua, at: new Date() };
}

function loginOtpHash(challengeId, otp) {
  return crypto.createHmac('sha256', env.jwtSecret).update(`login:${challengeId}:${otp}`).digest('hex');
}

function safeOtpMatch(challengeId, otp, stored) {
  const actual = Buffer.from(loginOtpHash(challengeId, otp), 'hex');
  const expected = Buffer.from(stored || '', 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function recordLogin(user, req) {
  if (user.role === 'shopkeeper') user.activeSessionId = crypto.randomBytes(32).toString('hex');
  user.lastLoginAt = new Date();
  user.lastLoginDevice = deviceInfo(req);
  await user.save();
  if (user.role === 'shopkeeper') disconnectUser(user._id);
  await AuthEvent.create({ user: user._id, type: 'login', ip: user.lastLoginDevice.ip });
  const shop = user.shop ? await Shop.findById(user.shop) : null;
  const redirect = user.role === 'superadmin' ? '/admin' : '/dashboard';
  return { token: signToken(user), user, role: user.role, redirect, shop: publicShop(shop) };
}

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
  user.activeSessionId = crypto.randomBytes(32).toString('hex');
  user.lastLoginAt = new Date();
  user.lastLoginDevice = deviceInfo(req);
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
  user.activeSessionId = null;
  await user.save();
  disconnectUser(user._id);
  res.json({ ok: true });
}));

router.post('/login', authIpLimiter, authLimiter, validate(S.login), asyncHandler(async (req, res) => {
  await checkCaptcha(req.body);
  const { email, password, role } = req.body;
  const user = await User.findOne({ email }).select('+passwordHash +activeSessionId');
  // same bcrypt cost when the email does not exist, so response time does not reveal registered emails
  if (!user) await bcrypt.compare(password, DUMMY_HASH);
  if (!user || !(await user.checkPassword(password))) throw new HttpError(401, 'Wrong Email Or Password', 'BAD_LOGIN');
  if (!user.active) throw new HttpError(403, 'Account Disabled', 'DISABLED');
  if (role && user.role !== role) throw new HttpError(403, 'Not Allowed Here', 'WRONG_ROLE');
  const since = new Date(Date.now() - SECURITY_WINDOW_MS);
  const [recentLogins, recentLogouts] = await Promise.all([
    AuthEvent.countDocuments({ user: user._id, type: 'login', createdAt: { $gte: since } }),
    AuthEvent.countDocuments({ user: user._id, type: 'logout', createdAt: { $gte: since } }),
  ]);
  if (user.role === 'shopkeeper' && (recentLogins >= 4 || recentLogouts >= 5)) {
    await LoginChallenge.deleteMany({ user: user._id });
    const challengeId = crypto.randomBytes(24).toString('hex');
    const otp = crypto.randomInt(0, 1000000).toString().padStart(6, '0');
    const challenge = await LoginChallenge.create({ user: user._id, otpHash: loginOtpHash(challengeId, otp), expiresAt: new Date(Date.now() + LOGIN_OTP_TTL_MS) });
    try {
      await sendLoginSecurityOtp(user.email, otp);
    } catch (error) {
      await LoginChallenge.deleteOne({ _id: challenge._id });
      throw error;
    }
    return res.json({ otpRequired: true, challengeId, emailHint: user.email.replace(/^(.).+(@.*)$/, '$1••••$2'), expiresIn: 600 });
  }
  res.json(await recordLogin(user, req));
}));

router.post('/login/verify', authIpLimiter, authLimiter, validate(S.z.object({ challengeId: S.z.string().regex(/^[a-f0-9]{48}$/), otp: S.z.string().regex(/^\d{6}$/) })), asyncHandler(async (req, res) => {
  const { challengeId, otp } = req.body;
  const challenge = await LoginChallenge.findById(challengeId).select('+otpHash');
  if (!challenge || challenge.consumedAt || challenge.expiresAt <= new Date()) throw new HttpError(400, 'Login Code Is Invalid Or Expired. Sign In Again.', 'LOGIN_OTP_INVALID');
  if (challenge.attempts >= OTP_MAX_ATTEMPTS) throw new HttpError(429, 'Too Many Incorrect Codes. Sign In Again.', 'LOGIN_OTP_ATTEMPTS');
  if (!safeOtpMatch(challengeId, otp, challenge.otpHash)) {
    await LoginChallenge.updateOne({ _id: challenge._id, attempts: { $lt: OTP_MAX_ATTEMPTS } }, { $inc: { attempts: 1 } });
    throw new HttpError(400, 'Verification Code Is Incorrect.', 'LOGIN_OTP_INVALID');
  }
  const consumed = await LoginChallenge.findOneAndDelete({ _id: challenge._id, otpHash: challenge.otpHash, expiresAt: { $gt: new Date() }, attempts: { $lt: OTP_MAX_ATTEMPTS } });
  if (!consumed) throw new HttpError(400, 'Login Code Is Invalid Or Expired. Sign In Again.', 'LOGIN_OTP_INVALID');
  const user = await User.findById(challenge.user).select('+activeSessionId');
  if (!user || !user.active) throw new HttpError(403, 'Account Disabled', 'DISABLED');
  res.json(await recordLogin(user, req));
}));

router.post('/logout', requireAuth, asyncHandler(async (req, res) => {
  if (req.user.role === 'shopkeeper') {
    const ip = String(clientIp(req) || '').slice(0, 64);
    await AuthEvent.create({ user: req.user._id, type: 'logout', ip });
    await User.updateOne({ _id: req.user._id, activeSessionId: req.authSessionId }, { $set: { activeSessionId: null } });
    disconnectUser(req.user._id);
  }
  res.json({ ok: true });
}));

router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const shop = req.user.shop ? await Shop.findById(req.user.shop).populate('currentPlan', 'name') : null;
  res.json({ user: req.user, shop: publicShop(shop) });
}));

router.post('/change-password', authLimiter, requireAuth, validate(S.changePassword), asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+passwordHash +activeSessionId');
  if (!(await user.checkPassword(req.body.currentPassword))) throw new HttpError(400, 'Current Password Is Wrong', 'BAD_PASSWORD');
  if (req.body.currentPassword === req.body.newPassword) throw new HttpError(400, 'New Password Must Be Different', 'SAME_PASSWORD');
  await user.setPassword(req.body.newPassword);
  user.tokenVersion = (user.tokenVersion || 0) + 1; // logs out every other device / stolen token
  user.activeSessionId = crypto.randomBytes(32).toString('hex');
  await user.save();
  res.json({ ok: true, token: signToken(user) }); // this device stays logged in
}));

module.exports = router;
module.exports.publicShop = publicShop;
module.exports.uniqueSlug = uniqueSlug;

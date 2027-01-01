const express = require('express');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { slugify, randomCode } = require('../utils/codes');
const { authLimiter, authIpLimiter, captchaLimiter, emailOtpIpLimiter, emailOtpLimiter } = require('../middleware/rateLimit');
const crypto = require('crypto');
const { signToken, requireAuth } = require('../middleware/auth');
const { User, Shop, PendingRegistration, PasswordResetOtp, LoginChallenge, AuthEvent } = require('../models');
const { verifyGoogleCredential } = require('../services/google');
const { activeAgreements, checkAccepted, recordAcceptance, pendingFor, publicView } = require('../services/agreements');
const { subscriptionStatus, addSubscription } = require('../services/subscription');
const { Plan } = require('../models');
const { createCaptcha, verifyCaptcha } = require('../services/captcha');
const { sendRegistrationOtp, sendPasswordResetOtp, sendLoginSecurityOtp } = require('../services/email');
const { clientIp } = require('../middleware/rateLimit');
const { env } = require('../config/env');
const { validateReferralCode, attachReferral } = require('../services/referrals');

const { disconnectUser } = require('../services/realtime');
const { parseUserAgent, startSession, endSessionBySid, endUserSessions, logActivity } = require('../services/sessions');

const router = express.Router();

// Bug #3: every new shop gets the free trial automatically (cheapest active plan that has trialDays)
async function startTrial(shop) {
  try {
    const plan = await Plan.findOne({ active: true, trialDays: { $gt: 0 } }).sort({ sortOrder: 1, priceInr: 1 });
    if (!plan) return shop;
    const claimed = await Shop.findOneAndUpdate({ _id: shop._id, trialUsed: false }, { $set: { trialUsed: true } });
    if (!claimed) return shop;
    const { shop: updated } = await addSubscription({ shopId: shop._id, plan, days: plan.trialDays, source: 'trial', note: `Auto trial of ${plan.name}` });
    return updated || shop;
  } catch (err) {
    console.error('auto trial failed', err?.message);
    return shop;
  }
}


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
  status: shop.status, suspendedReason: shop.status === 'suspended' ? (shop.suspendedReason || '') : '', subscription: subscriptionStatus(shop), currentPlan: shop.currentPlan, trialUsed: shop.trialUsed,
};

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_MS = 60 * 1000;
const OTP_SEND_WINDOW_MS = 60 * 60 * 1000;
const PENDING_REGISTRATION_TTL_MS = 24 * 60 * 60 * 1000;
const OTP_MAX_SENDS = 5;
const OTP_MAX_ATTEMPTS = 5;
const LOGIN_OTP_TTL_MS = 10 * 60 * 1000;
const SECURITY_WINDOW_MS = 24 * 60 * 60 * 1000;
const passwordResetRequestResponse = () => ({
  ok: true,
  message: 'If An Account Exists With This Email, A Reset Code Will Be Sent.',
  resendAfter: OTP_RESEND_MS / 1000,
});

function deviceInfo(req) {
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const { browser, device } = parseUserAgent(ua);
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

const deviceLabel = (d) => `${d.browser} · ${d.device}`;

async function recordLogin(user, req, method = 'password') {
  const info = deviceInfo(req);
  const sid = await startSession(user, info, method);
  if (user.role === 'shopkeeper') {
    // one device per shop: the old device is signed out
    const old = user.activeSessionId;
    if (old) {
      const ended = await endSessionBySid(old, 'replaced', null, `New login from ${deviceLabel(info)}`);
      if (ended) await logActivity({ action: 'session_replaced', target: user, shop: user.shop, session: ended, ip: ended.lastIp || ended.ip, device: `${ended.browser} · ${ended.device}`, note: `Signed out by a new login from ${deviceLabel(info)}` });
    }
    user.activeSessionId = sid;
  }
  user.lastLoginAt = new Date();
  user.lastLoginDevice = info;
  await user.save();
  if (user.role === 'shopkeeper') disconnectUser(user._id);
  await AuthEvent.create({ user: user._id, type: 'login', ip: info.ip });
  await logActivity({ action: 'login', actor: user, target: user, shop: user.shop, ip: info.ip, device: deviceLabel(info), note: method === 'google' ? 'Google Sign-In' : method === 'otp' ? 'Password + Email Code' : 'Email + Password' });
  const shop = user.shop ? await Shop.findById(user.shop) : null;
  const redirect = user.role === 'superadmin' ? '/admin' : '/dashboard';
  return { token: signToken(user, sid), user, role: user.role, redirect, shop: publicShop(shop) };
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
  // agreements first (does not use up the one-time captcha)
  const accepted = await checkAccepted(req.body.agreements);
  await checkCaptcha(req.body);
  const { shopName, name, email, phone, password, city, address, referralCode } = req.body;
  const acceptedReferralCode = await validateReferralCode(referralCode);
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
        name, shopName, phone, city, address, referralCode: acceptedReferralCode, agreements: accepted, passwordHash: user.passwordHash, otpHash: hash,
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
  const referralCode = await validateReferralCode(pending.referralCode);

  const user = new User({
    name: pending.name,
    email: pending.email,
    phone: pending.phone,
    role: 'shopkeeper',
    passwordHash: pending.passwordHash,
    emailVerifiedAt: new Date(),
  });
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
  user.activeSessionId = await startSession(user, user.lastLoginDevice, 'register');
  await user.save();
  try {
    await shop.save();
    await attachReferral({ code: referralCode, shop });
  } catch (error) {
    await Promise.all([User.deleteOne({ _id: user._id }), Shop.deleteOne({ _id: shop._id })]);
    throw error;
  }
  await recordAcceptance(user._id, pending.agreements || [], { ip: user.lastLoginDevice.ip, userAgent: user.lastLoginDevice.userAgent });
  await PendingRegistration.deleteOne({ _id: pending._id });
  const trialShop = await startTrial(shop);
  await logActivity({ action: 'register', actor: user, target: user, shop, ip: user.lastLoginDevice.ip, device: deviceLabel(user.lastLoginDevice), note: 'New shop registered (email)' });
  res.status(201).json({ token: signToken(user), user, shop: publicShop(trialShop) });
}));

router.post('/password/forgot', emailOtpIpLimiter, emailOtpLimiter, validate(S.registrationEmail), asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await User.findOne({ email }).select('_id active');
  if (!user || !user.active) return res.json(passwordResetRequestResponse());

  const now = new Date();
  const pending = await PasswordResetOtp.findOne({ email });
  if (pending) {
    const resendAfter = remainingSeconds(new Date(pending.lastSentAt.getTime() + OTP_RESEND_MS), now);
    if (resendAfter > 0) return res.json(passwordResetRequestResponse());
  }
  const sameSendWindow = pending && now - pending.sendWindowStartedAt < OTP_SEND_WINDOW_MS;
  if (sameSendWindow && pending.sendCount >= OTP_MAX_SENDS) {
    return res.json(passwordResetRequestResponse());
  }

  const { otp, hash } = makeOtp(email, 'password-reset');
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
  Promise.resolve()
    .then(() => sendPasswordResetOtp(email, otp))
    .catch((error) => console.error('password reset email failed', error?.message));
  res.json(passwordResetRequestResponse());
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
  user.passwordSet = true;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  user.activeSessionId = null;
  await user.save();
  await endUserSessions(user._id, 'password_reset', null, { note: 'Password reset with email code' });
  disconnectUser(user._id);
  await logActivity({ action: 'password_reset', actor: user, target: user, shop: user.shop, ip: clientIp(req), note: 'All devices signed out' });
  res.json({ ok: true });
}));

router.post('/login', authIpLimiter, authLimiter, validate(S.login), asyncHandler(async (req, res) => {
  await checkCaptcha(req.body);
  const { email, password, role } = req.body;
  const user = await User.findOne({ email }).select('+passwordHash +activeSessionId');
  if (!user) throw new HttpError(401, 'Email Or Password Is Incorrect.', 'BAD_LOGIN');
  if (user.passwordSet === false) throw new HttpError(400, 'This Account Uses Google Sign-In. Click "Sign In With Google" Or Set A Password Using Forgot Password.', 'GOOGLE_ACCOUNT');
  if (!(await user.checkPassword(password))) {
    const d = deviceInfo(req);
    await logActivity({ action: 'login_failed', target: user, shop: user.shop, ip: d.ip, device: deviceLabel(d), note: 'Wrong password' });
    throw new HttpError(401, 'Email Or Password Is Incorrect.', 'BAD_LOGIN');
  }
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
    await logActivity({ action: 'login_otp_sent', target: user, shop: user.shop, ip: clientIp(req), note: 'Many logins in 24 hours: email code asked' });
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
  res.json(await recordLogin(user, req, 'otp'));
}));

// ---------------- Agreements (shown on the Register page) ----------------
router.get('/agreements', asyncHandler(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ agreements: (await activeAgreements()).map(publicView) });
}));

// New version published by Super Admin -> logged-in shops must accept again
router.get('/agreements/pending', requireAuth, asyncHandler(async (req, res) => {
  if (req.user.role !== 'shopkeeper') return res.json({ agreements: [] });
  res.json({ agreements: (await pendingFor(req.user._id)).map(publicView) });
}));

router.post('/agreements/accept', requireAuth, validate(S.agreementAccept), asyncHandler(async (req, res) => {
  const pending = await pendingFor(req.user._id);
  const list = req.body.agreements;
  const missing = pending.filter((a) => !list.some((x) => String(x.id) === String(a._id) && Number(x.version) === a.version));
  if (missing.length) throw new HttpError(400, `Please Accept The ${missing.map((m) => m.title).join(', ')} To Continue`, 'AGREEMENT_REQUIRED');
  const meta = deviceInfo(req);
  await recordAcceptance(req.user._id, pending.map((a) => ({ id: a._id, version: a.version })), { ip: meta.ip, userAgent: meta.userAgent });
  res.json({ ok: true });
}));

// ---------------- Continue with Google ----------------
router.get('/google/config', (_req, res) => {
  res.json({ enabled: !!env.googleClientId, clientId: env.googleClientId || null });
});

async function findGoogleUser(g) {
  return (await User.findOne({ googleId: g.googleId }).select('+activeSessionId'))
    || User.findOne({ email: g.email }).select('+activeSessionId');
}

async function googleLogin(user, g, req) {
  if (!user.active) throw new HttpError(403, 'Account Disabled', 'DISABLED');
  if (!user.googleId) user.googleId = g.googleId; // email is verified by Google -> link the account
  if (!user.emailVerifiedAt) user.emailVerifiedAt = new Date();
  return recordLogin(user, req, 'google');
}

// Login page button. Not registered yet -> 404 GOOGLE_NOT_REGISTERED (the page sends the user to Register).
router.post('/google', authIpLimiter, validate(S.googleLogin), asyncHandler(async (req, res) => {
  const g = await verifyGoogleCredential(req.body.credential);
  const user = await findGoogleUser(g);
  if (!user) {
    return res.status(404).json({ error: 'No Shop Registered With This Google Account. Please Register First.', code: 'GOOGLE_NOT_REGISTERED', email: g.email, name: g.name });
  }
  res.json(await googleLogin(user, g, req));
}));

// Register page button: one click sign-up. Shop details (name, mobile, city, address) are edited later in Settings.
router.post('/google/register', authIpLimiter, validate(S.googleRegister), asyncHandler(async (req, res) => {
  const accepted = await checkAccepted(req.body.agreements);
  const g = await verifyGoogleCredential(req.body.credential);
  const existing = await findGoogleUser(g);
  if (existing) return res.json({ ...(await googleLogin(existing, g, req)), existing: true });
  const referralCode = await validateReferralCode(req.body.referralCode);

  const user = new User({
    name: g.name.length >= 2 ? g.name : 'Shop Owner',
    email: g.email,
    role: 'shopkeeper',
    authProvider: 'google',
    googleId: g.googleId,
    passwordSet: false,
    emailVerifiedAt: new Date(),
  });
  await user.setPassword(crypto.randomBytes(32).toString('hex')); // unusable random password until they set one
  user.lastLoginAt = new Date();
  user.lastLoginDevice = deviceInfo(req);
  const shopName = (req.body.shopName || `${user.name.split(' ')[0]}'s Print Shop`).slice(0, 100);
  const shop = new Shop({ name: shopName, slug: await uniqueSlug(shopName), owner: user._id });
  user.shop = shop._id;
  user.activeSessionId = await startSession(user, user.lastLoginDevice, 'google');
  try {
    await user.save();
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, 'Email Already Registered. Please Login.', 'EMAIL_TAKEN');
    throw error;
  }
  try {
    await shop.save();
    await attachReferral({ code: referralCode, shop });
  } catch (error) {
    await Promise.all([User.deleteOne({ _id: user._id }), Shop.deleteOne({ _id: shop._id })]);
    throw error;
  }
  await recordAcceptance(user._id, accepted, { ip: user.lastLoginDevice.ip, userAgent: user.lastLoginDevice.userAgent });
  await AuthEvent.create({ user: user._id, type: 'login', ip: user.lastLoginDevice.ip });
  const trialShop = await startTrial(shop);
  await logActivity({ action: 'register', actor: user, target: user, shop, ip: user.lastLoginDevice.ip, device: deviceLabel(user.lastLoginDevice), note: 'New shop registered (Google)' });
  res.status(201).json({ token: signToken(user), user, role: user.role, redirect: '/dashboard/settings', shop: publicShop(trialShop), isNew: true });
}));

router.post('/logout', requireAuth, asyncHandler(async (req, res) => {
  const ip = String(clientIp(req) || '').slice(0, 64);
  const ended = await endSessionBySid(req.authSessionId, 'logout', req.user._id);
  if (req.user.role === 'shopkeeper') {
    await AuthEvent.create({ user: req.user._id, type: 'logout', ip });
    await User.updateOne({ _id: req.user._id, activeSessionId: req.authSessionId }, { $set: { activeSessionId: null } });
    disconnectUser(req.user._id);
  }
  await logActivity({ action: 'logout', actor: req.user, target: req.user, shop: req.user.shop, session: ended, ip, device: ended ? `${ended.browser} · ${ended.device}` : '' });
  res.json({ ok: true });
}));

router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const shop = req.user.shop ? await Shop.findById(req.user.shop).populate('currentPlan', 'name') : null;
  res.json({ user: req.user, shop: publicShop(shop) });
}));

router.post('/change-password', authLimiter, requireAuth, validate(S.changePassword), asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+passwordHash +activeSessionId');
  // Google sign-ups have no password yet: they can set one without the current password
  const firstPassword = user.passwordSet === false;
  if (!firstPassword) {
    if (!req.body.currentPassword) throw new HttpError(400, 'Enter Your Current Password', 'BAD_PASSWORD');
    if (!(await user.checkPassword(req.body.currentPassword))) throw new HttpError(400, 'Current Password Is Wrong', 'BAD_PASSWORD');
    if (req.body.currentPassword === req.body.newPassword) throw new HttpError(400, 'New Password Must Be Different', 'SAME_PASSWORD');
  }
  await user.setPassword(req.body.newPassword);
  user.passwordSet = true;
  user.tokenVersion = (user.tokenVersion || 0) + 1; // logs out every other device / stolen token
  let sid = req.authSessionId;
  if (!sid) sid = await startSession(user, deviceInfo(req), 'password_change'); // old token without a session id
  if (user.role === 'shopkeeper') user.activeSessionId = sid;
  await user.save();
  const others = await endUserSessions(user._id, 'password_changed', user._id, { exceptSid: sid, note: 'Password changed' });
  await logActivity({ action: 'password_changed', actor: user, target: user, shop: user.shop, ip: clientIp(req), note: others ? `${others} other device(s) signed out` : 'No other devices' });
  res.json({ ok: true, token: signToken(user, sid) }); // this device stays logged in
}));

module.exports = router;
module.exports.publicShop = publicShop;
module.exports.uniqueSlug = uniqueSlug;

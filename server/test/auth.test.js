const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const stubs = {};
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request in stubs) return stubs[request];
  return realLoad.call(this, request, ...rest);
};

const limiter = () => {};
const schemaString = { regex: () => schemaString };
const schemas = new Proxy({
  z: { object: () => ({}), string: () => schemaString },
}, {
  get: (target, key) => (key in target ? target[key] : {}),
});

function authHarness({ user = null, emailSender = async () => {} } = {}) {
  const routes = [];
  const calls = { email: 0, upsert: 0 };
  let releaseEmail;
  let emailStarted;
  const router = {
    get: (path, ...handlers) => routes.push({ method: 'get', path, handlers }),
    post: (path, ...handlers) => routes.push({ method: 'post', path, handlers }),
  };
  const rateLimits = {
    authIpLimiter: limiter,
    authLimiter: limiter,
    captchaLimiter: limiter,
    emailOtpIpLimiter: limiter,
    emailOtpLimiter: limiter,
    clientIp: () => '127.0.0.1',
  };
  Object.assign(stubs, {
    express: { Router: () => router },
    './schemas': schemas,
    '../utils/validate': { validate: () => limiter },
    '../utils/http': {
      asyncHandler: (handler) => handler,
      HttpError: class HttpError extends Error {
        constructor(status, message, code) {
          super(message);
          this.status = status;
          this.code = code;
        }
      },
    },
    '../utils/codes': { slugify: (value) => value, randomCode: () => 'abcd' },
    '../middleware/rateLimit': rateLimits,
    '../middleware/auth': { signToken: () => 'token', requireAuth: limiter },
    '../models': {
      User: {
        findOne: () => ({ select: () => user }),
      },
      Shop: {},
      PendingRegistration: {},
      PasswordResetOtp: {
        findOne: async () => null,
        findOneAndUpdate: async () => { calls.upsert += 1; },
      },
      LoginChallenge: {},
      AuthEvent: { countDocuments: async () => 0 },
      Plan: {},
    },
    '../services/google': { verifyGoogleCredential: async () => null },
    '../services/agreements': {
      activeAgreements: async () => [],
      checkAccepted: async () => [],
      recordAcceptance: async () => {},
      pendingFor: async () => [],
      publicView: (value) => value,
    },
    '../services/subscription': { subscriptionStatus: () => null, addSubscription: async () => ({}) },
    '../services/captcha': { createCaptcha: () => ({}), verifyCaptcha: async () => true },
    '../services/email': {
      sendRegistrationOtp: async () => {},
      sendPasswordResetOtp: (...args) => {
        calls.email += 1;
        return emailSender(...args, {
          markStarted: () => emailStarted?.(),
          setRelease: (release) => { releaseEmail = release; },
        });
      },
      sendLoginSecurityOtp: async () => {},
    },
    '../config/env': { env: { jwtSecret: 'test-secret', isProd: false, captcha: false } },
    '../services/referrals': { validateReferralCode: async () => null, attachReferral: async () => {} },
    '../services/realtime': { disconnectUser: () => {} },
    '../services/sessions': {
      parseUserAgent: () => ({ browser: 'test', device: 'test' }),
      startSession: async () => 'session',
      endSessionBySid: async () => null,
      endUserSessions: async () => 0,
      logActivity: async () => {},
    },
  });

  const routePath = require.resolve('../src/routes/auth');
  delete require.cache[routePath];
  const authRouter = require(routePath);
  const findRoute = (path) => routes.find((route) => route.method === 'post' && route.path === path);
  const invoke = async (path, body) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.data = data; return this; },
    };
    const route = findRoute(path);
    await route.handlers[route.handlers.length - 1]({ body, headers: {} }, response);
    return response;
  };
  return {
    authRouter,
    calls,
    findRoute,
    invoke,
    rateLimits,
    waitForEmail: () => new Promise((resolve) => { emailStarted = resolve; }),
    releaseEmail: () => releaseEmail?.(),
  };
}

const REQUEST_MESSAGE = 'If An Account Exists With This Email, A Reset Code Will Be Sent.';

test('forgot password gives the same generic response for registered, unknown, and disabled emails', async () => {
  const registered = authHarness({ user: { _id: 'u1', active: true } });
  const knownResponse = await registered.invoke('/password/forgot', { email: 'known@example.com' });
  assert.equal(registered.calls.upsert, 1);
  assert.equal(registered.calls.email, 1);

  const unknown = authHarness({ user: null });
  const unknownResponse = await unknown.invoke('/password/forgot', { email: 'unknown@example.com' });
  assert.equal(unknown.calls.upsert, 0);
  assert.equal(unknown.calls.email, 0);

  const disabled = authHarness({ user: { _id: 'u2', active: false } });
  const disabledResponse = await disabled.invoke('/password/forgot', { email: 'disabled@example.com' });
  assert.equal(disabled.calls.upsert, 0);
  assert.equal(disabled.calls.email, 0);

  for (const response of [knownResponse, unknownResponse, disabledResponse]) {
    assert.equal(response.statusCode, 200);
    assert.equal(response.data.message, REQUEST_MESSAGE);
  }
  assert.deepEqual(unknownResponse.data, knownResponse.data);
  assert.deepEqual(disabledResponse.data, knownResponse.data);

  const route = registered.findRoute('/password/forgot');
  assert.deepEqual(route.handlers.slice(0, 2), [registered.rateLimits.emailOtpIpLimiter, registered.rateLimits.emailOtpLimiter]);
});

test('forgot password responds before sending mail and logs mail failures', async () => {
  let markEmailStarted;
  let releaseEmail;
  const started = new Promise((resolve) => { markEmailStarted = resolve; });
  const emailResult = new Promise((resolve, reject) => {
    releaseEmail = { resolve, reject };
  });
  const h = authHarness({
    user: { _id: 'u1', active: true },
    emailSender: (_email, _otp, hooks) => {
      hooks.markStarted();
      markEmailStarted();
      return emailResult;
    },
  });
  const responsePromise = h.invoke('/password/forgot', { email: 'known@example.com' });
  const result = await Promise.race([
    responsePromise.then((response) => ({ response })),
    new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 100)),
  ]);
  if (result.timedOut) releaseEmail.resolve();
  await started;
  assert.equal(result.timedOut, undefined);
  assert.equal(result.response.statusCode, 200);

  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  releaseEmail.reject(new Error('mail offline'));
  await new Promise((resolve) => setImmediate(resolve));
  console.error = originalError;
  assert.ok(logged.some((args) => args.join(' ').includes('password reset email failed')));
});

test('login returns the same 401 message for an unknown email and a wrong password', async () => {
  const unknown = authHarness({ user: null });
  let unknownError;
  await assert.rejects(unknown.invoke('/login', { email: 'missing@example.com', password: 'bad' }), (error) => {
    unknownError = error;
    return true;
  });
  const wrongPassword = authHarness({
    user: { _id: 'u1', active: true, checkPassword: async () => false },
  });
  let wrongPasswordError;
  await assert.rejects(wrongPassword.invoke('/login', { email: 'known@example.com', password: 'bad' }), (error) => {
    wrongPasswordError = error;
    return true;
  });

  assert.equal(unknownError.status, 401);
  assert.equal(wrongPasswordError.status, 401);
  assert.equal(unknownError.message, wrongPasswordError.message);
});

// Run: node --test test/   (needs no database and no installed packages)
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const stubs = {};
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request in stubs) return stubs[request];
  return realLoad.call(this, request, ...rest);
};
const fresh = (path) => { delete require.cache[require.resolve(path)]; return require(path); };

stubs['../config/env'] = { env: { jwtSecret: 'x'.repeat(40), isProd: true, vapid: {}, corsOrigins: [], razorpay: {} } };
stubs['../config/redis'] = { getRedis: () => null, redisReady: () => false };

test('captcha: answer is not readable from the SVG, real answer still works', async () => {
  const crypto = require('crypto');
  const realInt = crypto.randomInt;
  const captcha = fresh('../src/services/captcha');
  const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (let i = 0; i < 300; i += 1) assert.doesNotMatch(captcha.createCaptcha().svg, /<text/);
  // force each letter once, so a missing glyph would be caught
  for (let c = 0; c < CHARS.length; c += 1) {
    let n = 0;
    crypto.randomInt = (max) => (max === CHARS.length && n++ < 5 ? c : realInt(max));
    const made = captcha.createCaptcha();
    crypto.randomInt = realInt;
    assert.ok(made.svg.includes('<path'));
    assert.equal(await captcha.verifyCaptcha(made.id, CHARS[c].repeat(5)), true);
    assert.equal(await captcha.verifyCaptcha(made.id, CHARS[c].repeat(5)), false); // one use only
  }
});

function paymentWorld(start) {
  const world = { payment: { _id: 'p1', shop: 's1', plan: 'pl', planSnapshot: { durationDays: 30 }, save: async () => {}, ...start }, added: [], consumed: 0, failAdd: false };
  const matches = (q) => q.$or.some((c) => (c.method ? c.method === world.payment.method && c.status === world.payment.status : c.status.$in.includes(world.payment.status)));
  stubs.razorpay = class {};
  stubs.mongoose = { startSession: async () => ({
    withTransaction: async (fn) => { const before = world.payment.status; try { await fn(); } catch (e) { world.payment.status = before; throw e; } },
    endSession: async () => {},
  }) };
  stubs['../models'] = {
    Plan: {},
    Payment: {
      findOneAndUpdate: async (q, u) => { if (!matches(q)) return null; Object.assign(world.payment, u.$set); return world.payment; },
      findOne: async () => world.payment,
    },
  };
  stubs['./subscription'] = { addSubscription: async (a) => { if (world.failAdd) throw new Error('db down'); world.added.push(a.days); return { subscription: { _id: 'sub' }, shop: {} }; } };
  stubs['./pricing'] = { consumeCoupon: async () => { world.consumed += 1; } };
  world.pay = fresh('../src/services/payments');
  return world;
}

test('payments: a failed Razorpay payment can be completed later, only once', async () => {
  const w = paymentWorld({ method: 'razorpay', status: 'failed' });
  await w.pay.completePayment({ _id: 'p1' });
  const again = await w.pay.completePayment({ _id: 'p1' });
  assert.deepEqual(w.added, [30]);
  assert.equal(again.alreadyDone, true);
});

test('payments: rejected UPI stays rejected', async () => {
  const w = paymentWorld({ method: 'upi', status: 'rejected' });
  await w.pay.completePayment({ _id: 'p1', status: 'pending' });
  assert.deepEqual(w.added, []);
});

test('payments: if adding the plan fails, payment is not left "paid" and retry works', async () => {
  const w = paymentWorld({ method: 'razorpay', status: 'created' });
  w.failAdd = true;
  await assert.rejects(w.pay.completePayment({ _id: 'p1' }));
  assert.equal(w.payment.status, 'created');
  w.failAdd = false;
  await w.pay.completePayment({ _id: 'p1' });
  assert.deepEqual(w.added, [30]);
});

test('coupon: 100% coupon once per shop, max uses respected, 20% still reusable', async () => {
  const uses = new Set();
  const coupon = { code: 'FREE', percent: 100, maxUses: 2, usedCount: 0, isUsable: () => null };
  stubs['../models'] = {
    Plan: { findOne: async () => ({ priceInr: 299 }) },
    Coupon: {
      findOne: async () => coupon,
      findOneAndUpdate: async () => (coupon.usedCount < coupon.maxUses ? (coupon.usedCount += 1, coupon) : null),
    },
    CouponUse: {
      exists: async ({ _id }) => uses.has(_id),
      create: async ({ _id }) => { if (uses.has(_id)) throw Object.assign(new Error('dup'), { code: 11000 }); uses.add(_id); },
      deleteOne: async ({ _id }) => uses.delete(_id),
    },
    Payment: { exists: async () => null },
  };
  const P = fresh('../src/services/pricing');
  const two = await Promise.allSettled([P.reserveCoupon('FREE', 'a'), P.reserveCoupon('FREE', 'a')]);
  assert.equal(two.filter((r) => r.status === 'fulfilled').length, 1);
  await assert.rejects(P.quote('pl', 'free', 'a'), /Already Used/);
  await P.reserveCoupon('FREE', 'b');
  await assert.rejects(P.reserveCoupon('FREE', 'c'), /Limit/);
  assert.equal(coupon.usedCount, 2);
  coupon.percent = 20;
  assert.equal((await P.quote('pl', 'free', 'a')).amount, 239.2);
});

test('push: only real push services are accepted', () => {
  stubs['web-push'] = {};
  stubs['../models'] = { PushSub: {} };
  const { allowedEndpoint } = fresh('../src/services/push');
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-pn1p.notify.windows.com/w/?token=x']) assert.equal(allowedEndpoint(ok), true, ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://evil.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evilpush.apple.com.in/x', 'https://fcm.googleapis.com:8443/x', 'junk']) assert.equal(allowedEndpoint(bad), false, bad);
});

test('live updates: replaced or logged-out session is refused', async () => {
  let guard;
  stubs['socket.io'] = { Server: class { use(fn) { guard = fn; } on() {} } };
  let user = { _id: 'u1', active: true, role: 'shopkeeper', shop: 's1', tokenVersion: 0, activeSessionId: 'NEW' };
  stubs.jsonwebtoken = { verify: (sid) => ({ sub: 'u1', tv: 0, sid }) };
  stubs['../models'] = { User: { findById: () => ({ select: () => ({ lean: async () => user }) }) }, Job: {} };
  fresh('../src/services/realtime').initRealtime({});
  const connect = (token) => new Promise((done) => guard({ handshake: { auth: { token } }, data: {} }, (e) => done(e ? e.message : 'ok')));
  assert.equal(await connect('NEW'), 'ok');
  assert.equal(await connect('OLD'), 'UNAUTHENTICATED');
  user = { ...user, activeSessionId: null };
  assert.equal(await connect('NEW'), 'UNAUTHENTICATED');
});

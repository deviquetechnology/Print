/**
 * Dashboard URL security + pay-after-print + payment methods + Web Push subscribe.
 *   MONGOMS_DISTRO=ubuntu-22.04 MONGOMS_VERSION=7.0.14 node scripts/feature-test.js
 */
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'feature_test_secret_which_is_long_enough_123';
process.env.STORAGE_DRIVER = 'memory';
process.env.BREVO_API_KEY = 'feature_brevo_key';
process.env.BREVO_SENDER_EMAIL = 'no-reply@example.com';
const nativeFetch = global.fetch;
let lastOtp;
global.fetch = async (url, options) => {
  if (String(url).startsWith('https://api.brevo.com/v3/smtp/email')) {
    const body = JSON.parse(options.body);
    lastOtp = /code is (\d{6})/i.exec(body.textContent)?.[1];
    return new Response(null, { status: 201 });
  }
  return nativeFetch(url, options);
};
const webpush = require('web-push');
const keys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = keys.publicKey;
process.env.VAPID_PRIVATE_KEY = keys.privateKey;
const assert = require('assert');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { PDFDocument } = require('pdf-lib');

let pass = 0;
const step = async (name, fn) => { await fn(); pass += 1; console.log(`  ✔ ${name}`); };

(async () => {
  const mongo = await MongoMemoryServer.create();
  const { connectDB } = require('../src/config/db');
  await connectDB(mongo.getUri());
  const models = require('../src/models');
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  const { createApp } = require('../src/app');
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, { token, body, form } = {}) => {
    const h = {};
    if (token) h.Authorization = `Bearer ${token}`;
    let payload = form;
    if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(base + path, { method, headers: h, body: payload });
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : null };
  };
  const reg = async (email, shopName) => {
    const challenge = await call('POST', '/auth/register', { body: { shopName, name: 'Owner', email, password: 'Shop@1234' } });
    assert.equal(challenge.status, 202);
    assert.match(lastOtp || '', /^\d{6}$/);
    const verified = await call('POST', '/auth/register/verify', { body: { email, otp: lastOtp } });
    assert.equal(verified.status, 201);
    return verified.data;
  };
  const a = await reg('dhananjay@shop.in', 'Dhananjay Xerox');
  const b = await reg('second@shop.in', 'Second Xerox');
  await models.Shop.updateMany({}, { $set: { subscriptionEndsAt: new Date(Date.now() + 864e5) } });

  try {
    await step('copied dashboard URL on another laptop (no token) -> 401, nothing leaks', async () => {
      for (const p of ['/shop/jobs', '/shop/me', '/shop/stats', '/shop/settings', '/admin/shops']) assert.equal((await call('GET', p)).status, 401, p);
    });
    await step('fake / forged / expired tokens -> 401', async () => {
      assert.equal((await call('GET', '/shop/jobs', { token: 'abc.def.ghi' })).status, 401);
      const forged = jwt.sign({ sub: a.user._id, role: 'superadmin' }, 'wrong-secret-wrong-secret-123456');
      assert.equal((await call('GET', '/admin/shops', { token: forged })).status, 401);
      const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: a.user._id, role: 'superadmin' })).toString('base64url')}.`;
      assert.equal((await call('GET', '/admin/shops', { token: none })).status, 401);
      const expired = jwt.sign({ sub: a.user._id, role: 'shopkeeper', tv: 0 }, process.env.JWT_SECRET, { expiresIn: -10 });
      assert.equal((await call('GET', '/shop/jobs', { token: expired })).status, 401);
    });
    await step('shopkeeper token cannot open admin, shop B token cannot see shop A jobs', async () => {
      assert.equal((await call('GET', '/admin/shops', { token: a.token })).status, 403);
    });

    // shop A: rate card, UPI, pay after print, only UPI app + QR (no cash, no shop QR)
    await step('shop saves rate card + pay after print + payment methods', async () => {
      const r = await call('PUT', '/shop/pricing', { token: a.token, body: {
        showPrice: false, acceptUpi: true, upiId: 'dhananjay@okaxis', upiPayeeName: 'Dhananjay Xerox', paymentWhen: 'after_print', showBill: true,
        rates: { A4: { bwSingle: 2, bwDouble: 1.5, colorSingle: 10, colorDouble: 8 } }, payMethods: { upiApp: true, qr: true, shopQr: false, cash: false },
      } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.pricing.payMethods.cash, false);
    });

    const doc = await PDFDocument.create(); for (let i = 0; i < 5; i += 1) doc.addPage();
    const fd = new FormData();
    fd.append('files', new Blob([Buffer.from(await doc.save())], { type: 'application/pdf' }), 'notes.pdf');
    fd.append('options', JSON.stringify([{ copies: 2, color: 'bw', sides: 'single' }]));
    const job = (await call('POST', '/public/shops/dhananjay-xerox/jobs', { form: fd })).data;

    await step('before print: customer sees no price (waits for print)', async () => {
      const s = (await call('GET', `/public/jobs/${job.jobId}?key=${job.accessKey}`)).data;
      assert.equal(s.amount, null); assert.equal(s.payment.afterPrint, true);
    });
    await step('customer turns on "Notify Me When Printed" (Web Push subscription saved)', async () => {
      const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/test123', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
      assert.equal((await call('POST', `/public/jobs/${job.jobId}/push`, { body: { key: 'bad', subscription: sub } })).status, 404);
      const r = await call('POST', `/public/jobs/${job.jobId}/push`, { body: { key: job.accessKey, subscription: sub } });
      assert.equal(r.data.ok, true);
      assert.equal(await models.PushSub.countDocuments({ job: job.jobId }), 1);
    });
    await step('shop device subscribes for new-job alerts', async () => {
      const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/shop1', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } };
      assert.equal((await call('POST', '/shop/push', { token: a.token, body: { subscription: sub } })).data.ok, true);
      assert.equal((await call('POST', '/shop/push', { body: { subscription: sub } })).status, 401);
    });
    await step('shop marks printed -> customer sees ₹20 (5 pages x 2 copies x ₹2), UPI link + QR, no cash, no shop QR', async () => {
      const list = (await call('GET', '/shop/jobs', { token: a.token })).data.jobs;
      assert.equal((await call('PATCH', `/shop/jobs/${list[0]._id}/status`, { token: a.token, body: { status: 'printed' } })).status, 200);
      const s = (await call('GET', `/public/jobs/${job.jobId}?key=${job.accessKey}`)).data;
      assert.equal(s.amount, 20); assert.equal(s.showPrice, true);
      assert.ok(s.payment.upi.link.startsWith('upi://pay?pa=dhananjay@okaxis'));
      assert.ok(s.payment.upi.qrDataUrl.startsWith('data:image/png'));
      assert.equal(s.payment.upi.shopQrUrl, null);
      assert.equal(s.payMethods.cash, false);
      const fd2 = new FormData(); fd2.append('key', job.accessKey); fd2.append('method', 'shop');
      assert.equal((await call('POST', `/public/jobs/${job.jobId}/payment`, { form: fd2 })).status, 400); // cash off
    });
    await step('shop turns "Show Bill" off -> customer sees no amount / pay box', async () => {
      await call('PUT', '/shop/pricing', { token: a.token, body: { showBill: false } });
      const s = (await call('GET', `/public/jobs/${job.jobId}?key=${job.accessKey}`)).data;
      assert.equal(s.amount, null); assert.equal(s.payment.hidden, true);
    });
    await step('shop B cannot read shop A job', async () => {
      assert.equal((await call('GET', `/shop/jobs/${job.jobId}`, { token: b.token })).status, 404);
    });
    console.log(`All ${pass} feature steps passed ✅`);
  } catch (e) {
    console.error('  ✖', e.message); console.log(`${pass} passed before failure ❌`); process.exitCode = 1;
  }
  server.close(); await mongoose.disconnect(); await mongo.stop();
})();

/**
 * Live features test: captcha login, one login for every role, Socket.IO notifications,
 * "payment after print" and the shopkeeper's manual amount.
 *   npm run realtime        (ARM Linux: npm run realtime:arm)
 */
process.env.NODE_ENV = 'test';
process.env.CAPTCHA = 'on'; // test the real captcha
process.env.JWT_SECRET = 'realtime_test_secret_which_is_long_enough';
process.env.STORAGE_DRIVER = 'memory';
process.env.SUPERADMIN_PASSWORD = 'ChangeMe@123';
process.env.CORS_ORIGINS = 'http://localhost:5173';

const assert = require('assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { io: ioClient } = require('socket.io-client');

let passed = 0;
const step = async (name, fn) => {
  try { await fn(); passed += 1; console.log(`  ✔ ${name}`); } catch (e) { console.error(`  ✖ ${name}\n    ${e.stack}`); process.exitCode = 1; throw e; }
};
const waitFor = (sock, ev, ms = 4000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(`timeout waiting for ${ev}`)), ms);
  sock.once(ev, (d) => { clearTimeout(t); res(d); });
});
const PNG = Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D49444154789C6360000002000154A24F5D0000000049454E44AE426082', 'hex');

(async () => {
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const { createApp } = require('../src/app');
  const { seed } = require('./seed');
  const { initRealtime } = require('../src/services/realtime');
  const models = require('../src/models');
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  await seed({ log: () => {} });

  const app = createApp();
  const server = app.listen(0);
  initRealtime(server);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = `${origin}/api`;
  const call = async (method, p, { token, body, form } = {}) => {
    const h = {};
    if (token) h.Authorization = `Bearer ${token}`;
    let payload = form;
    if (body) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers: h, body: payload });
    return { status: res.status, data: (res.headers.get('content-type') || '').includes('json') ? await res.json() : null };
  };
  // test helper: read the answer back from the signed id is impossible, so solve it the way a person does:
  // the server-side generator is wrapped to remember the last text
  const captcha = require('../src/services/captcha');
  let lastText = '';
  const crypto = require('crypto');
  const realRandomInt = crypto.randomInt;
  const solve = async () => {
    const chars = [];
    crypto.randomInt = (n) => { const v = realRandomInt(n); chars.push('ABCDEFGHJKMNPQRSTUVWXYZ23456789'[v]); return v; };
    const c = captcha.createCaptcha(); // same generator the route uses
    crypto.randomInt = realRandomInt;
    // The generator draws five answer characters first, then consumes more
    // random values while shuffling/rendering SVG strokes.
    lastText = chars.slice(0, 5).join('');
    return { captchaId: c.id, captchaText: lastText };
  };
  const sockets = [];
  const connect = (auth) => { const s = ioClient(origin, { auth, transports: ['websocket'], reconnection: false }); sockets.push(s); return s; };

  try {
    console.log('Running live features test:');
    let adminToken; let shopToken; let slug;

    await step('GET /auth/captcha returns an svg image and a signed id (answer not inside)', async () => {
      const r = await call('GET', '/auth/captcha');
      assert.equal(r.status, 200);
      assert.equal(r.data.enabled, true);
      assert.match(r.data.svg, /^<svg/);
      assert.equal(r.data.id.split('.').length, 3);
    });

    await step('login without captcha -> 400, wrong captcha -> 400', async () => {
      assert.equal((await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'ChangeMe@123' } })).data.code, 'CAPTCHA_REQUIRED');
      const c = await solve();
      assert.equal((await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'ChangeMe@123', captchaId: c.captchaId, captchaText: 'ZZZZZ' } })).data.code, 'CAPTCHA_WRONG');
    });

    await step('one login form: superadmin -> role superadmin, redirect /admin; captcha cannot be reused', async () => {
      const c = await solve();
      const r = await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'ChangeMe@123', ...c } });
      assert.equal(r.status, 200);
      assert.equal(r.data.role, 'superadmin');
      assert.equal(r.data.redirect, '/admin');
      adminToken = r.data.token;
      const again = await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'ChangeMe@123', ...c } });
      assert.equal(again.data.code, 'CAPTCHA_WRONG');
    });

    await step('admin creates shop; same login form gives shopkeeper -> /dashboard', async () => {
      const plan = (await call('GET', '/admin/plans', { token: adminToken })).data.plans[0];
      const s = await call('POST', '/admin/shops', { token: adminToken, body: { ownerName: 'Ravi', shopName: 'Live Xerox', email: 'live@shop.test', password: 'Shop@12345', planId: plan._id } });
      assert.equal(s.status, 201);
      slug = s.data.shop.slug;
      const r = await call('POST', '/auth/login', { body: { email: 'live@shop.test', password: 'Shop@12345', ...(await solve()) } });
      assert.equal(r.data.role, 'shopkeeper');
      assert.equal(r.data.redirect, '/dashboard');
      shopToken = r.data.token;
    });

    await step('socket without auth is refused', async () => {
      const s = connect({});
      const err = await waitFor(s, 'connect_error');
      assert.match(err.message, /UNAUTHENTICATED/);
    });

    const shopSock = connect({ token: shopToken });
    await waitFor(shopSock, 'connect');
    let job;

    await step('customer upload -> shop gets job:new instantly', async () => {
      await call('PUT', '/shop/pricing', { token: shopToken, body: { showPrice: true, mode: 'simple', rates: { A4: { bwSingle: 5, bwDouble: 5, colorSingle: 10, colorDouble: 10 } }, paymentWhen: 'after_print' } });
      const fd = new FormData();
      fd.append('files', new Blob([PNG], { type: 'image/png' }), 'photo.png');
      fd.append('options', JSON.stringify([{ copies: 2, color: 'color' }]));
      fd.append('customerName', 'Asha');
      const ev = waitFor(shopSock, 'job:new');
      const r = await call('POST', `/public/shops/${slug}/jobs`, { form: fd });
      assert.equal(r.status, 201);
      job = r.data;
      const e = await ev;
      assert.equal(e.token, job.token);
      assert.equal(e.customerName, 'Asha');
    });

    const custSock = connect({ jobId: job.jobId, key: job.accessKey });
    await waitFor(custSock, 'connect');

    await step('customer socket with wrong key is refused', async () => {
      const s = connect({ jobId: job.jobId, key: '0'.repeat(32) });
      await waitFor(s, 'connect_error');
    });

    await step('payment after print: before printing the customer sees no price and cannot pay', async () => {
      assert.equal(job.amount, null);
      const st = await call('GET', `/public/jobs/${job.jobId}?key=${job.accessKey}`);
      assert.equal(st.data.payment.afterPrint, true);
      assert.equal(st.data.amount, null);
    });

    await step('shop clicks Print -> customer gets job:status "printed" instantly, price now visible (2 x ₹10 = ₹20)', async () => {
      const ev = waitFor(custSock, 'job:status');
      await call('PATCH', `/shop/jobs/${job.jobId}/status`, { token: shopToken, body: { status: 'printed' } });
      const e = await ev;
      assert.equal(e.status, 'printed');
      assert.match(e.message, /Printed/);
      const st = await call('GET', `/public/jobs/${job.jobId}?key=${job.accessKey}`);
      assert.equal(st.data.amount, 20);
      assert.equal(st.data.payment.afterPrint, undefined);
    });

    await step('shopkeeper types a manual amount (₹25) -> customer gets job:updated, total ₹25; null -> rate card again', async () => {
      const ev = waitFor(custSock, 'job:updated');
      const r = await call('PATCH', `/shop/jobs/${job.jobId}/amount`, { token: shopToken, body: { amount: 25 } });
      assert.equal(r.status, 200);
      assert.equal(r.data.job.amountManual, true);
      const e = await ev;
      assert.equal(e.amount, 25);
      assert.equal((await call('GET', `/public/jobs/${job.jobId}?key=${job.accessKey}`)).data.amount, 25);
      const back = await call('PATCH', `/shop/jobs/${job.jobId}/amount`, { token: shopToken, body: { amount: null } });
      assert.equal(back.data.job.amount, 20);
    });

    await step('customer chooses Pay At Shop -> shop gets job:updated payment at_shop', async () => {
      const ev = waitFor(shopSock, 'job:updated');
      const fd = new FormData();
      fd.append('key', job.accessKey);
      fd.append('method', 'shop');
      assert.equal((await call('POST', `/public/jobs/${job.jobId}/payment`, { form: fd })).status, 200);
      const e = await ev;
      assert.equal(e.payment, 'at_shop');
    });

    await step('shop marks Done -> customer gets job:status done', async () => {
      const ev = waitFor(custSock, 'job:status');
      await call('PATCH', `/shop/jobs/${job.jobId}/status`, { token: shopToken, body: { status: 'done' } });
      assert.equal((await ev).status, 'done');
    });

    console.log(`\nAll ${passed} live steps passed ✅`);
  } catch {
    console.log(`\n${passed} steps passed before failure ❌`);
  } finally {
    sockets.forEach((s) => s.close());
    server.close();
    await mongoose.disconnect();
    await mongo.stop();
    setTimeout(() => process.exit(process.exitCode || 0), 200);
  }
})();

/**
 * End-to-end API smoke test (no real MongoDB / Cloudinary / Razorpay needed).
 *   npm run smoke
 * - MongoDB: mongodb-memory-server (in-memory)
 * - Cloudinary: mocked with the in-memory storage driver
 * - Razorpay: orders.create mocked, signatures computed with a test secret
 */
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'smoke_test_secret_which_is_long_enough';
process.env.STORAGE_DRIVER = 'memory';
process.env.RAZORPAY_KEY_ID = 'rzp_test_smoke';
process.env.RAZORPAY_KEY_SECRET = 'smoke_key_secret';
process.env.RAZORPAY_WEBHOOK_SECRET = 'smoke_webhook_secret';
process.env.SUPERADMIN_PASSWORD = 'ChangeMe@123';
process.env.PUBLIC_WEB_URL = 'http://localhost:5173';

const crypto = require('crypto');
const assert = require('assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

let passed = 0;
const step = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ✔ ${name}`);
  } catch (e) {
    console.error(`  ✖ ${name}\n    ${e.stack}`);
    process.exitCode = 1;
    throw e;
  }
};

// Tiny valid file samples
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
const PNG = Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D49444154789C6360000002000154A24F5D0000000049454E44AE426082', 'hex');

(async () => {
  console.log('Starting in-memory MongoDB...');
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());

  const { createApp } = require('../src/app');
  const { seed } = require('../scripts/seed');
  const { cleanupExpiredJobs } = require('../src/services/cleanup');
  const payments = require('../src/services/payments');
  const storage = require('../src/services/storage');
  const { Job, Shop } = require('../src/models');

  // Mock Razorpay order creation
  const rzp = payments.razorpay();
  let orderSeq = 0;
  rzp.orders.create = async (o) => ({ id: `order_TEST${++orderSeq}`, amount: o.amount, currency: o.currency, receipt: o.receipt });

  const app = createApp();
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const call = async (method, path, { token, body, form, raw, headers = {} } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    let payload;
    if (form) payload = form;
    else if (raw !== undefined) payload = raw;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + path, { method, headers: h, body: payload });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  };
  const expect = (r, status) => {
    assert.equal(r.status, status, `expected ${status}, got ${r.status}: ${JSON.stringify(r.data).slice(0, 300)}`);
    return r.data;
  };
  const days = (d) => Math.round((new Date(d) - Date.now()) / 86400000);

  let admin; let shopToken; let plan; let shop; let jobA;
  try {
    console.log('Running API smoke test:');
    await step('seed creates superadmin + sample plan (and is re-runnable)', async () => {
      await seed({ uri: mongo.getUri(), log: () => {} });
      await seed({ uri: mongo.getUri(), log: () => {} });
    });

    await step('superadmin login (wrong password rejected)', async () => {
      expect(await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'nope' } }), 401);
      const d = expect(await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'ChangeMe@123', role: 'superadmin' } }), 200);
      admin = d.token;
      assert.equal(d.user.role, 'superadmin');
      assert.equal(d.user.passwordHash, undefined);
    });

    await step('admin creates a plan, lists plans (sample + new)', async () => {
      const d = expect(await call('POST', '/admin/plans', { token: admin, body: { name: 'Yearly', priceInr: 2999, durationDays: 365, features: 'All Features', trialDays: 0 } }), 201);
      const list = expect(await call('GET', '/admin/plans', { token: admin }), 200);
      assert.equal(list.plans.length, 2);
      plan = list.plans.find((p) => p.name === 'Monthly Pro');
      assert.ok(d.plan._id && plan);
    });

    await step('admin edits plan + validation error on bad input', async () => {
      expect(await call('PUT', `/admin/plans/${plan._id}`, { token: admin, body: { features: 'Unlimited Uploads\nQR Poster' } }), 200);
      expect(await call('POST', '/admin/plans', { token: admin, body: { name: 'X', priceInr: -5, durationDays: 0 } }), 400);
    });

    await step('admin creates coupons (20% + 100%)', async () => {
      expect(await call('POST', '/admin/coupons', { token: admin, body: { code: 'diwali20', percent: 20, maxUses: 5 } }), 201);
      expect(await call('POST', '/admin/coupons', { token: admin, body: { code: 'FREE100', percent: 100, maxUses: 1 } }), 201);
      expect(await call('POST', '/admin/coupons', { token: admin, body: { code: 'DIWALI20', percent: 10 } }), 409);
    });

    await step('admin payment settings: enable Razorpay, UPI, codes + upload UPI QR', async () => {
      expect(await call('PUT', '/admin/settings', { token: admin, body: { upiEnabled: true } }), 400); // no UPI id yet
      expect(await call('PUT', '/admin/settings', { token: admin, body: { razorpayEnabled: true, upiEnabled: true, codeEnabled: true, upiId: 'devique@okaxis' } }), 200);
      const fd = new FormData();
      fd.append('qr', new Blob([PNG], { type: 'image/png' }), 'upi-qr.png');
      const d = expect(await call('POST', '/admin/settings/upi-qr', { token: admin, form: fd }), 200);
      assert.ok(d.settings.upiQr.url);
    });

    await step('non-admin cannot reach admin API', async () => {
      expect(await call('GET', '/admin/stats'), 401);
    });

    await step('shopkeeper registers (weak password rejected)', async () => {
      expect(await call('POST', '/auth/register', { body: { shopName: 'X', name: 'Ramesh', email: 'a@b.in', password: 'short' } }), 400);
      const d = expect(await call('POST', '/auth/register', { body: { shopName: 'Sharma Xerox Centre', name: 'Ramesh Sharma', email: 'ramesh@example.com', phone: '+91 98765 43210', password: 'Shop@1234', city: 'Sirsa' } }), 201);
      shopToken = d.token;
      shop = d.shop;
      assert.equal(shop.slug, 'sharma-xerox-centre');
      assert.equal(shop.subscription.active, false);
      expect(await call('POST', '/auth/register', { body: { shopName: 'Dup', name: 'Dup', email: 'ramesh@example.com', password: 'Shop@1234' } }), 409);
    });

    await step('no subscription -> dashboard jobs blocked (402) and upload page says shop not active', async () => {
      const r = await call('GET', '/shop/jobs', { token: shopToken });
      assert.equal(r.status, 402);
      assert.equal(r.data.code, 'SUBSCRIPTION_EXPIRED');
      const pub = expect(await call('GET', `/public/shops/${shop.slug}`), 200);
      assert.equal(pub.active, false);
      const fd = new FormData();
      fd.append('files', new Blob([PDF], { type: 'application/pdf' }), 'a.pdf');
      const up = await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd });
      assert.equal(up.status, 403);
      assert.equal(up.data.code, 'SHOP_NOT_ACTIVE');
    });

    await step('billing options show only enabled methods', async () => {
      const d = expect(await call('GET', '/billing/options', { token: shopToken }), 200);
      assert.deepEqual(d.methods, { razorpay: true, upi: true, code: true });
      assert.equal(d.upi.upiId, 'devique@okaxis');
      expect(await call('PUT', '/admin/settings', { token: admin, body: { razorpayEnabled: false } }), 200);
      const d2 = expect(await call('GET', '/billing/options', { token: shopToken }), 200);
      assert.equal(d2.methods.razorpay, false);
      expect(await call('PUT', '/admin/settings', { token: admin, body: { razorpayEnabled: true } }), 200);
    });

    let codes;
    await step('admin generates activation codes (single use) + CSV export', async () => {
      const d = expect(await call('POST', '/admin/codes/generate', { token: admin, body: { planId: plan._id, count: 3, maxUses: 1 } }), 201);
      codes = d.codes;
      assert.equal(codes.length, 3);
      assert.match(codes[0], /^DVQ-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      const csv = expect(await call('GET', '/admin/codes/export.csv', { token: admin }), 200);
      assert.ok(csv.toString().includes(codes[0]));
    });

    await step('shop redeems code -> 30 day plan starts immediately; reuse blocked', async () => {
      const d = expect(await call('POST', '/billing/redeem', { token: shopToken, body: { code: codes[0].toLowerCase() } }), 200);
      assert.equal(d.subscription.active, true);
      assert.equal(days(d.subscription.endsAt), 30);
      const again = expect(await call('POST', '/billing/redeem', { token: shopToken, body: { code: codes[0] } }), 400);
      assert.match(again.error, /Already Used/i);
      expect(await call('POST', '/billing/redeem', { token: shopToken, body: { code: 'DVQ-FAKE-CODE' } }), 400);
    });

    await step('second code stacks on top of current end date (60 days)', async () => {
      const d = expect(await call('POST', '/billing/redeem', { token: shopToken, body: { code: codes[1] } }), 200);
      assert.equal(days(d.subscription.endsAt), 60);
    });

    await step('shop QR code generated for /s/:slug', async () => {
      const d = expect(await call('GET', '/shop/qr', { token: shopToken }), 200);
      assert.equal(d.url, 'http://localhost:5173/s/sharma-xerox-centre');
      assert.ok(d.dataUrl.startsWith('data:image/png;base64,'));
      assert.ok(d.svg.includes('<svg'));
    });

    await step('customer uploads PDF + image with per-file options -> token #1', async () => {
      const pub = expect(await call('GET', `/public/shops/${shop.slug}`), 200);
      assert.equal(pub.active, true);
      const fd = new FormData();
      fd.append('files', new Blob([PDF], { type: 'application/pdf' }), 'Resume Final.pdf');
      fd.append('files', new Blob([PNG], { type: 'image/png' }), 'aadhaar.png');
      fd.append('options', JSON.stringify([
        { copies: 2, color: 'bw', sides: 'double', pageRange: '1-2', paperSize: 'A4' },
        { copies: 1, color: 'color', sides: 'single', paperSize: 'A4' },
      ]));
      fd.append('customerName', 'Priya');
      fd.append('customerPhone', '9812345678');
      fd.append('retentionHours', '6');
      fd.append('note', 'Please Staple');
      const d = expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd }), 201);
      assert.equal(d.token, 1);
      assert.ok(Math.abs(new Date(d.expiresAt) - Date.now() - 6 * 3600000) < 60000);
      jobA = d;
      const st = expect(await call('GET', `/public/jobs/${d.jobId}?key=${d.accessKey}`), 200);
      assert.equal(st.status, 'pending');
      expect(await call('GET', `/public/jobs/${d.jobId}?key=${'0'.repeat(32)}`), 404);
    });

    await step('token increments (#2); default retention is 24h; >24h rejected', async () => {
      const fd = new FormData();
      fd.append('files', new Blob([PDF], { type: 'application/pdf' }), 'notes.pdf');
      const d = expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd }), 201);
      assert.equal(d.token, 2);
      assert.ok(Math.abs(new Date(d.expiresAt) - Date.now() - 24 * 3600000) < 60000);
      const fd2 = new FormData();
      fd2.append('files', new Blob([PDF], { type: 'application/pdf' }), 'x.pdf');
      fd2.append('retentionHours', '48');
      expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd2 }), 400);
    });

    await step('bad file type / fake PDF rejected', async () => {
      const fd = new FormData();
      fd.append('files', new Blob([Buffer.from('MZ fake exe')], { type: 'application/x-msdownload' }), 'virus.exe');
      expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd }), 400);
      const fd2 = new FormData();
      fd2.append('files', new Blob([Buffer.from('not really a pdf')], { type: 'application/pdf' }), 'fake.pdf');
      expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd2 }), 400);
    });

    await step('shopkeeper lists jobs, downloads file (bytes match), marks printed/done', async () => {
      const d = expect(await call('GET', '/shop/jobs', { token: shopToken }), 200);
      assert.equal(d.jobs.length, 2);
      const job = d.jobs.find((j) => j._id === jobA.jobId);
      assert.equal(job.files[0].options.copies, 2);
      assert.equal(job.files[0].publicId, undefined); // storage ids never exposed
      const file = expect(await call('GET', `/shop/jobs/${job._id}/files/${job.files[0]._id}?download=1`, { token: shopToken }), 200);
      assert.ok(Buffer.compare(file, PDF) === 0);
      expect(await call('PATCH', `/shop/jobs/${job._id}/status`, { token: shopToken, body: { status: 'printed' } }), 200);
      const done = expect(await call('PATCH', `/shop/jobs/${job._id}/status`, { token: shopToken, body: { status: 'done' } }), 200);
      assert.equal(done.job.status, 'done');
    });

    await step('another shop cannot see this shop\'s jobs', async () => {
      const d = expect(await call('POST', '/auth/register', { body: { shopName: 'Other Shop', name: 'Other', email: 'other@example.com', password: 'Shop@1234' } }), 201);
      expect(await call('POST', '/billing/redeem', { token: d.token, body: { code: codes[2] } }), 200);
      expect(await call('GET', `/shop/jobs/${jobA.jobId}`, { token: d.token }), 404);
    });

    await step('expiry: cron cleanup deletes files from storage, job expired, download blocked (410)', async () => {
      const job = await Job.findById(jobA.jobId);
      await Job.updateOne({ _id: job._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      // before cron runs, download is already blocked by expiresAt
      expect(await call('GET', `/shop/jobs/${job._id}/files/${job.files[1]._id}`, { token: shopToken }), 410);
      const r = await cleanupExpiredJobs();
      assert.equal(r.cleaned, 1);
      const after = await Job.findById(job._id);
      assert.equal(after.status, 'expired');
      assert.equal(after.filesDeleted, true);
      const mem = storage.getDriver()._mem;
      job.files.forEach((f) => assert.equal(mem.has(f.publicId), false, 'file removed from storage'));
      const idx = await Job.collection.indexes();
      assert.ok(idx.some((i) => i.key.purgeAt === 1 && i.expireAfterSeconds === 0), 'TTL index on purgeAt');
    });

    await step('shopkeeper deletes a job -> files removed', async () => {
      const d = expect(await call('GET', '/shop/jobs', { token: shopToken }), 200);
      expect(await call('DELETE', `/shop/jobs/${d.jobs[0]._id}`, { token: shopToken }), 200);
      expect(await call('GET', `/shop/jobs/${d.jobs[0]._id}`, { token: shopToken }), 404);
    });

    await step('coupon quote: server recalculates price (₹299 - 20% = ₹239.2)', async () => {
      const q = expect(await call('POST', '/billing/quote', { token: shopToken, body: { planId: plan._id, couponCode: 'diwali20', amount: 1 } }), 200);
      assert.equal(q.original, 299);
      assert.equal(q.discount, 59.8);
      assert.equal(q.amount, 239.2);
      expect(await call('POST', '/billing/quote', { token: shopToken, body: { planId: plan._id, couponCode: 'NOPE' } }), 400);
    });

    let upiPay;
    await step('manual UPI: screenshot + UTR -> pending; duplicate UTR blocked', async () => {
      const fd = new FormData();
      fd.append('screenshot', new Blob([PNG], { type: 'image/png' }), 'paid.png');
      fd.append('planId', plan._id);
      fd.append('couponCode', 'DIWALI20');
      fd.append('utr', '412345678901');
      const d = expect(await call('POST', '/billing/upi', { token: shopToken, form: fd }), 201);
      assert.equal(d.payment.status, 'pending');
      assert.equal(d.payment.amount, 239.2);
      upiPay = d.payment;
      const fd2 = new FormData();
      fd2.append('screenshot', new Blob([PNG], { type: 'image/png' }), 'paid.png');
      fd2.append('planId', plan._id);
      fd2.append('utr', '412345678901');
      expect(await call('POST', '/billing/upi', { token: shopToken, form: fd2 }), 409);
    });

    await step('superadmin sees pending list + screenshot, approves -> +30 days stacked (90)', async () => {
      const list = expect(await call('GET', '/admin/payments?status=pending', { token: admin }), 200);
      assert.equal(list.items.length, 1);
      assert.equal(list.items[0].hasScreenshot, true);
      const img = expect(await call('GET', `/admin/payments/${upiPay.id}/screenshot`, { token: admin }), 200);
      assert.ok(Buffer.compare(img, PNG) === 0);
      const d = expect(await call('POST', `/admin/payments/${upiPay.id}/approve`, { token: admin }), 200);
      assert.equal(days(d.status.endsAt), 90);
      expect(await call('POST', `/admin/payments/${upiPay.id}/approve`, { token: admin }), 400); // not pending anymore
    });

    await step('manual UPI reject with reason', async () => {
      const fd = new FormData();
      fd.append('screenshot', new Blob([PNG], { type: 'image/png' }), 'p.png');
      fd.append('planId', plan._id);
      fd.append('utr', 'UTR999888777');
      const d = expect(await call('POST', '/billing/upi', { token: shopToken, form: fd }), 201);
      expect(await call('POST', `/admin/payments/${d.payment.id}/reject`, { token: admin, body: { reason: 'UTR Not Found In Bank' } }), 200);
      const s = await Shop.findOne({ slug: shop.slug });
      assert.equal(days(s.subscriptionEndsAt), 90); // unchanged
    });

    await step('Razorpay: order -> verify HMAC signature -> +30 days (120); bad signature rejected', async () => {
      const o = expect(await call('POST', '/billing/razorpay/order', { token: shopToken, body: { planId: plan._id, couponCode: 'DIWALI20' } }), 200);
      assert.equal(o.amount, 23920); // paise, computed on server
      const paymentId = 'pay_TEST123';
      expect(await call('POST', '/billing/razorpay/verify', { token: shopToken, body: { razorpay_order_id: o.orderId, razorpay_payment_id: paymentId, razorpay_signature: 'f'.repeat(64) } }), 400);
      const sig = crypto.createHmac('sha256', 'smoke_key_secret').update(`${o.orderId}|${paymentId}`).digest('hex');
      const v = expect(await call('POST', '/billing/razorpay/verify', { token: shopToken, body: { razorpay_order_id: o.orderId, razorpay_payment_id: paymentId, razorpay_signature: sig } }), 200);
      assert.equal(days(v.subscription.endsAt), 120);
      // verifying again is idempotent (no extra days)
      const v2 = expect(await call('POST', '/billing/razorpay/verify', { token: shopToken, body: { razorpay_order_id: o.orderId, razorpay_payment_id: paymentId, razorpay_signature: sig } }), 200);
      assert.equal(days(v2.subscription.endsAt), 120);
    });

    await step('Razorpay webhook: signature checked, payment.captured activates once', async () => {
      const o = expect(await call('POST', '/billing/razorpay/order', { token: shopToken, body: { planId: plan._id } }), 200);
      const event = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_WH1', order_id: o.orderId, amount: o.amount } } } });
      expect(await call('POST', '/webhooks/razorpay', { raw: event, headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': 'bad' } }), 400);
      const sig = crypto.createHmac('sha256', 'smoke_webhook_secret').update(event).digest('hex');
      expect(await call('POST', '/webhooks/razorpay', { raw: event, headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig } }), 200);
      expect(await call('POST', '/webhooks/razorpay', { raw: event, headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig } }), 200);
      const s = await Shop.findOne({ slug: shop.slug });
      assert.equal(days(s.subscriptionEndsAt), 150);
    });

    await step('100% coupon activates without payment; coupon max uses enforced', async () => {
      const d = expect(await call('POST', '/billing/razorpay/order', { token: shopToken, body: { planId: plan._id, couponCode: 'FREE100' } }), 200);
      assert.equal(d.activated, true);
      assert.equal(days(d.subscription.endsAt), 180);
      expect(await call('POST', '/billing/quote', { token: shopToken, body: { planId: plan._id, couponCode: 'FREE100' } }), 400);
    });

    await step('admin: stats, shop search, extend N days, assign plan, suspend/activate', async () => {
      const st = expect(await call('GET', '/admin/stats', { token: admin }), 200);
      assert.equal(st.shops, 2);
      assert.equal(st.activeSubs, 2);
      assert.equal(st.revenue, 239.2 + 239.2 + 299);
      assert.ok(st.jobsToday >= 2);
      const list = expect(await call('GET', '/admin/shops?q=sharma', { token: admin }), 200);
      assert.equal(list.total, 1);
      const id = list.items[0]._id;
      const ext = expect(await call('POST', `/admin/shops/${id}/extend`, { token: admin, body: { days: 10 } }), 200);
      assert.equal(days(ext.status.endsAt), 190);
      const yearly = (expect(await call('GET', '/admin/plans', { token: admin }), 200)).plans.find((p) => p.name === 'Yearly');
      const as = expect(await call('POST', `/admin/shops/${id}/assign-plan`, { token: admin, body: { planId: yearly._id } }), 200);
      assert.equal(days(as.status.endsAt), 555);
      expect(await call('PATCH', `/admin/shops/${id}/status`, { token: admin, body: { status: 'suspended' } }), 200);
      const pub = expect(await call('GET', `/public/shops/${shop.slug}`), 200);
      assert.equal(pub.active, false);
      const r = await call('GET', '/shop/jobs', { token: shopToken });
      assert.equal(r.data.code, 'SHOP_SUSPENDED');
      expect(await call('PATCH', `/admin/shops/${id}/status`, { token: admin, body: { status: 'active' } }), 200);
      expect(await call('GET', '/shop/jobs', { token: shopToken }), 200);
      const detail = expect(await call('GET', `/admin/shops/${id}`, { token: admin }), 200);
      assert.ok(detail.subscriptions.length >= 7);
    });

    await step('payment history for admin + shop', async () => {
      const h = expect(await call('GET', '/admin/payments', { token: admin }), 200);
      assert.ok(h.items.some((p) => p.status === 'rejected'));
      const sh = expect(await call('GET', '/billing/history', { token: shopToken }), 200);
      assert.ok(sh.payments.length >= 3 && sh.subscriptions.length >= 5);
    });

    await step('superadmin changes password; old password stops working', async () => {
      expect(await call('POST', '/auth/change-password', { token: admin, body: { currentPassword: 'wrong', newPassword: 'NewPass@456' } }), 400);
      expect(await call('POST', '/auth/change-password', { token: admin, body: { currentPassword: 'ChangeMe@123', newPassword: 'NewPass@456' } }), 200);
      expect(await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'ChangeMe@123' } }), 401);
      expect(await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'NewPass@456' } }), 200);
    });

    await step('plan delete in use -> disabled (hidden from shops)', async () => {
      const d = expect(await call('DELETE', `/admin/plans/${plan._id}`, { token: admin }), 200);
      assert.equal(d.disabled, true);
      const pub = expect(await call('GET', '/public/plans'), 200);
      assert.ok(!pub.plans.some((p) => p._id === String(plan._id)));
    });

    console.log(`\nAll ${passed} smoke steps passed ✅`);
  } catch {
    console.log(`\n${passed} steps passed before failure ❌`);
  } finally {
    server.close();
    await mongoose.disconnect();
    await mongo.stop();
  }
})();

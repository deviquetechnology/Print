/**
 * End-to-end API smoke test (no real MongoDB / ImageKit / Razorpay needed).
 *   npm run smoke
 * - MongoDB: mongodb-memory-server (in-memory)
 * - Storage: mocked with the in-memory storage driver
 * - SMTP email: mocked Nodemailer transport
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
process.env.BREVO_SMTP_USER = 'smoke_smtp_user';
process.env.BREVO_SMTP_KEY = 'smoke_smtp_key';
process.env.BREVO_SENDER_EMAIL = 'no-reply@example.com';

const crypto = require('crypto');
const assert = require('assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const nodemailer = require('nodemailer');
let lastOtp;
let otpEmailsSent = 0;
nodemailer.createTransport = () => ({
  sendMail: async (message) => {
    lastOtp = /code is (\d{6})/i.exec(`${message.text} ${message.html}`)?.[1];
    otpEmailsSent += 1;
    return { accepted: [message.to], rejected: [] };
  },
});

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
  // Payment approval uses a Mongo transaction; mirror production's replica-set
  // requirement instead of masking it with a standalone test server.
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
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
  const registerShop = async (body) => {
    const challenge = expect(await call('POST', '/auth/register', { body }), 202);
    assert.equal(challenge.otpRequired, true);
    assert.equal(challenge.email, body.email);
    assert.match(lastOtp || '', /^\d{6}$/);
    return expect(await call('POST', '/auth/register/verify', { body: { email: body.email, otp: lastOtp } }), 201);
  };
  const days = (d) => Math.round((new Date(d) - Date.now()) / 86400000);

  let admin; let shopToken; let plan; let shop; let jobA;
  try {
    console.log('Running API smoke test:');
    await step('legacy Cloudinary file is rejected with a re-upload message', async () => {
      assert.throws(
        () => storage.download({ storageProvider: 'cloudinary' }),
        (e) => e.status === 410 && e.message.includes('upload it again')
      );
    });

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
      const registration = { shopName: 'Sharma Xerox Centre', name: 'Ramesh Sharma', email: 'ramesh@example.com', phone: '+91 98765 43210', password: 'Shop@12345', city: 'Sirsa' };
      const challenge = expect(await call('POST', '/auth/register', { body: registration }), 202);
      assert.equal(challenge.otpRequired, true);
      assert.match(lastOtp || '', /^\d{6}$/);
      assert.equal(otpEmailsSent, 1);
      const resend = expect(await call('POST', '/auth/register/resend', { body: { email: registration.email } }), 200);
      assert.equal(resend.resendAfter, 60); // resend cooldown is enforced without sending another email
      assert.equal(otpEmailsSent, 1);
      const { PendingRegistration } = require('../src/models');
      await PendingRegistration.updateOne({ email: registration.email }, {
        $set: { expiresAt: new Date(Date.now() - 1000), lastSentAt: new Date(Date.now() - 61000) },
      });
      const afterExpiry = expect(await call('POST', '/auth/register/resend', { body: { email: registration.email } }), 200);
      assert.equal(afterExpiry.resendAfter, 60); // expired codes can be resent while the registration draft is retained
      assert.equal(otpEmailsSent, 2);
      const wrongOtp = String((Number(lastOtp) + 1) % 1000000).padStart(6, '0');
      expect(await call('POST', '/auth/register/verify', { body: { email: registration.email, otp: wrongOtp } }), 400);
      const d = expect(await call('POST', '/auth/register/verify', { body: { email: registration.email, otp: lastOtp } }), 201);
      shopToken = d.token;
      shop = d.shop;
      assert.equal(shop.slug, 'sharma-xerox-centre');
      assert.equal(shop.subscription.active, false);
      assert.ok(d.user.emailVerifiedAt);
      const login = expect(await call('POST', '/auth/login', { body: { email: registration.email, password: registration.password } }), 200);
      // Shopkeeper sessions are intentionally single-device: the second login replaces
      // the OTP-created session, so all following steps must use the current token.
      shopToken = login.token;
      expect(await call('POST', '/auth/register', { body: { shopName: 'Dup', name: 'Dup', email: 'ramesh@example.com', password: 'Shop@12345' } }), 409);
    });

    await step('registration OTP blocks repeated incorrect guesses', async () => {
      const email = 'otp-lock@example.com';
      expect(await call('POST', '/auth/register', { body: { shopName: 'OTP Lock Shop', name: 'OTP Owner', email, password: 'Shop@12345' } }), 202);
      const wrongOtp = String((Number(lastOtp) + 1) % 1000000).padStart(6, '0');
      for (let attempt = 0; attempt < 5; attempt += 1) {
        // eslint-disable-next-line no-await-in-loop
        expect(await call('POST', '/auth/register/verify', { body: { email, otp: wrongOtp } }), 400);
      }
      expect(await call('POST', '/auth/register/verify', { body: { email, otp: wrongOtp } }), 429);
    });

    await step('forgot password uses email OTP and invalidates prior sessions', async () => {
      const email = 'password-reset@example.com';
      const account = await registerShop({ shopName: 'Password Reset Shop', name: 'Reset Owner', email, password: 'Original@123' });
      const missingEmail = expect(await call('POST', '/auth/password/forgot', { body: { email: 'unknown@example.com' } }), 200);
      assert.deepEqual(missingEmail, { ok: true, resendAfter: 60 });
      const resetRequested = expect(await call('POST', '/auth/password/forgot', { body: { email } }), 200);
      assert.deepEqual(resetRequested, missingEmail);
      assert.match(lastOtp || '', /^\d{6}$/);
      const wrongOtp = String((Number(lastOtp) + 1) % 1000000).padStart(6, '0');
      expect(await call('POST', '/auth/password/reset', { body: { email, otp: wrongOtp, newPassword: 'Changed@456' } }), 400);
      expect(await call('POST', '/auth/password/reset', { body: { email, otp: lastOtp, newPassword: 'Changed@456' } }), 200);
      expect(await call('POST', '/auth/login', { body: { email, password: 'Original@123' } }), 401);
      expect(await call('POST', '/auth/login', { body: { email, password: 'Changed@456' } }), 200);
      expect(await call('GET', '/shop/me', { token: account.token }), 401);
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
      const d = await registerShop({ shopName: 'Other Shop', name: 'Other', email: 'other@example.com', password: 'Shop@12345' });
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
      // Sharma, Password Reset, and Other Shop are created before this step;
      // only Sharma and Other Shop have active subscriptions.
      assert.equal(st.shops, 3);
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
      const oldToken = admin;
      const cp = expect(await call('POST', '/auth/change-password', { token: admin, body: { currentPassword: 'ChangeMe@123', newPassword: 'NewPass@456' } }), 200);
      assert.ok(cp.token, 'new token returned');
      expect(await call('GET', '/auth/me', { token: oldToken }), 401); // stolen/old tokens die on password change
      admin = cp.token;
      expect(await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'ChangeMe@123' } }), 401);
      expect(await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'NewPass@456' } }), 200);
    });

    await step('plan delete in use -> disabled (hidden from shops)', async () => {
      const d = expect(await call('DELETE', `/admin/plans/${plan._id}`, { token: admin }), 200);
      assert.equal(d.disabled, true);
      const pub = expect(await call('GET', '/public/plans'), 200);
      assert.ok(!pub.plans.some((p) => p._id === String(plan._id)));
    });

    // ================= v2: pricing, customer payment, job edit, print settings, admin shop management =================
    const { toOrigin } = require('../src/config/env');
    const { PDFDocument } = require('pdf-lib');
    const pdfDoc = await PDFDocument.create();
    for (let i = 0; i < 3; i += 1) pdfDoc.addPage([595, 842]);
    const PDF3 = Buffer.from(await pdfDoc.save()); // real 3 page A4 PDF
    const sharma = await Shop.findOne({ slug: shop.slug });
    let job3; let job4;

    await step('PUBLIC_WEB_URL is reduced to its origin (no /printify path in QR)', async () => {
      assert.equal(toOrigin('http://192.168.1.5:5173/printify/'), 'http://192.168.1.5:5173');
      assert.equal(toOrigin('https://print.deviquetechnology.in/'), 'https://print.deviquetechnology.in');
      const d = expect(await call('GET', '/shop/qr', { token: shopToken }), 200);
      assert.match(d.url, /^http:\/\/localhost:5173\/s\/[a-z0-9-]+$/);
    });

    await step('shop settings: defaults need no setup (12pt, 1.5, normal, fit, auto), pricing off', async () => {
      const d = expect(await call('GET', '/shop/settings', { token: shopToken }), 200);
      assert.deepEqual(d.printDefaults, { fontSize: 12, lineHeight: 1.5, margin: 'normal', scale: 'fit', customScale: 100, orientation: 'auto' });
      assert.equal(d.pricing.configured, false);
      const pub = expect(await call('GET', `/public/shops/${shop.slug}`), 200);
      assert.deepEqual(pub.pricing, { showPrice: false, acceptUpi: false, paymentWhen: 'upload', showBill: true, upiMerchant: false, payMethods: { upiApp: true, qr: true, shopQr: true, cash: true } });
    });

    await step('shop rate card + show price + UPI (validation: UPI needs id and rates) + UPI QR upload', async () => {
      expect(await call('PUT', '/shop/pricing', { token: shopToken, body: { acceptUpi: true } }), 400);
      expect(await call('PUT', '/shop/pricing', { token: shopToken, body: { upiId: 'not-a-upi' } }), 400);
      const d = expect(await call('PUT', '/shop/pricing', { token: shopToken, body: {
        showPrice: true, acceptUpi: true, mode: 'simple', upiId: 'sharma@okicici', upiPayeeName: 'Sharma Xerox',
        rates: { A4: { bwSingle: 2, bwDouble: 1.5, colorSingle: 10, colorDouble: 8 } }, otherSizeExtra: 3,
      } }), 200);
      assert.equal(d.pricing.configured, true);
      assert.equal(d.pricing.rates.A4.bwDouble, 1.5);
      const fd = new FormData();
      fd.append('qr', new Blob([PNG], { type: 'image/png' }), 'my-upi.png');
      const q = expect(await call('POST', '/shop/pricing/upi-qr', { token: shopToken, form: fd }), 200);
      assert.ok(q.pricing.upiQr.url);
      const pub = expect(await call('GET', `/public/shops/${shop.slug}`), 200);
      assert.equal(pub.pricing.showPrice, true);
      assert.equal(pub.pricing.acceptUpi, true);
      assert.equal(pub.pricing.rates.A4.colorSingle, 10);
      assert.equal(pub.pricing.otherSizeExtra, 3);
      assert.equal(pub.pricing.upiId, undefined); // UPI id only shown with a job to pay
    });

    await step('upload: server counts PDF pages + prices (client amount ignored); bad page range rejected', async () => {
      const bad = new FormData();
      bad.append('files', new Blob([PDF3], { type: 'application/pdf' }), 'three.pdf');
      bad.append('options', JSON.stringify([{ pageRange: '5-6' }]));
      const r = expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: bad }), 400);
      assert.match(r.error, /3 Pages/);
      const fd = new FormData();
      fd.append('files', new Blob([PDF3], { type: 'application/pdf' }), 'three.pdf');
      fd.append('files', new Blob([PNG], { type: 'image/png' }), 'photo.png');
      fd.append('options', JSON.stringify([
        { copies: 2, color: 'bw', sides: 'single', pageRange: '1-2', paperSize: 'A4', price: 0 },
        { copies: 1, color: 'color', sides: 'single', paperSize: 'A3' },
      ]));
      fd.append('amount', '1');
      const d = expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd }), 201);
      // 2 pages x 2 copies x ₹2 + 1 page x 1 x (₹10 + ₹3 A3 extra) = 8 + 13
      assert.equal(d.amount, 21);
      assert.equal(d.pricePartial, false);
      assert.deepEqual(d.breakdown.map((b) => [b.pages, b.copies, b.price]), [[2, 2, 8], [1, 1, 13]]);
      assert.equal(d.payment.status, 'unpaid');
      assert.equal(d.payment.online, true);
      job3 = d;
    });

    await step('customer pay screen: UPI deep link + QR from the same link + shop QR', async () => {
      const st = expect(await call('GET', `/public/jobs/${job3.jobId}?key=${job3.accessKey}`), 200);
      assert.equal(st.payment.upi.link, `upi://pay?pa=sharma@okicici&pn=Sharma%20Xerox&am=21.00&cu=INR&tn=Token${job3.token}`);
      assert.ok(st.payment.upi.qrDataUrl.startsWith('data:image/png;base64,'));
      assert.ok(st.payment.upi.shopQrUrl);
      const qrImg = await fetch(base.replace('/api', '') + st.payment.upi.shopQrUrl);
      assert.equal(qrImg.status, 200); // dev media route serves the shop's own UPI QR
    });

    await step('customer "I Have Paid": UTR + screenshot -> Customer Says Paid; shop verifies; duplicate UTR blocked', async () => {
      const bad = new FormData(); bad.append('key', job3.accessKey); bad.append('method', 'upi'); bad.append('utr', '12');
      expect(await call('POST', `/public/jobs/${job3.jobId}/payment`, { form: bad }), 400);
      const wrong = new FormData(); wrong.append('key', '0'.repeat(32)); wrong.append('method', 'upi'); wrong.append('utr', '998877665544');
      expect(await call('POST', `/public/jobs/${job3.jobId}/payment`, { form: wrong }), 404);
      const fd = new FormData();
      fd.append('key', job3.accessKey); fd.append('method', 'upi'); fd.append('utr', '998877665544');
      fd.append('screenshot', new Blob([PNG], { type: 'image/png' }), 'paid.png');
      const d = expect(await call('POST', `/public/jobs/${job3.jobId}/payment`, { form: fd }), 200);
      assert.equal(d.payment.status, 'claimed');
      const list = expect(await call('GET', '/shop/jobs', { token: shopToken }), 200);
      const j = list.jobs.find((x) => x._id === job3.jobId);
      assert.equal(j.amount, 21);
      assert.equal(j.payment.status, 'claimed');
      assert.equal(j.payment.utr, '998877665544');
      assert.equal(j.payment.hasScreenshot, true);
      assert.equal(j.files[0].pages, 2);
      assert.equal(j.files[0].totalPages, 3);
      const img = expect(await call('GET', `/shop/jobs/${job3.jobId}/payment-screenshot`, { token: shopToken }), 200);
      assert.ok(Buffer.compare(img, PNG) === 0);
      const s0 = expect(await call('GET', '/shop/stats', { token: shopToken }), 200);
      assert.equal(s0.earningsToday, 0);
      assert.equal(s0.dueToday, 21);
      const v = expect(await call('PATCH', `/shop/jobs/${job3.jobId}/payment`, { token: shopToken, body: { status: 'verified' } }), 200);
      assert.equal(v.job.payment.status, 'verified');
      const s1 = expect(await call('GET', '/shop/stats', { token: shopToken }), 200);
      assert.equal(s1.earningsToday, 21);
      const again = new FormData(); again.append('key', job3.accessKey); again.append('method', 'shop');
      expect(await call('POST', `/public/jobs/${job3.jobId}/payment`, { form: again }), 409); // already verified
    });

    await step('Word/.txt job: .txt estimated, .doc "price at shop" (partial) -> no online pay, Pay At Shop works', async () => {
      const DOC = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(64)]);
      const fd = new FormData();
      fd.append('files', new Blob([Buffer.from('Hello\nWorld\n'.repeat(60))], { type: 'text/plain' }), 'notes.txt');
      fd.append('files', new Blob([DOC], { type: 'application/msword' }), 'letter.doc');
      const d = expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd }), 201);
      assert.equal(d.pricePartial, true);
      assert.equal(d.breakdown[0].pagesEstimated, true);
      assert.equal(d.breakdown[0].pages, 3); // 120 lines / 50 per page
      assert.equal(d.breakdown[1].price, null);
      assert.equal(d.amount, 6);
      assert.equal(d.payment.online, false);
      const up = new FormData(); up.append('key', d.accessKey); up.append('method', 'upi'); up.append('utr', '111122223333');
      expect(await call('POST', `/public/jobs/${d.jobId}/payment`, { form: up }), 400);
      const fd2 = new FormData(); fd2.append('key', d.accessKey); fd2.append('method', 'shop');
      const p = expect(await call('POST', `/public/jobs/${d.jobId}/payment`, { form: fd2 }), 200);
      assert.equal(p.payment.status, 'at_shop');
      job4 = d;
    });

    await step('shopkeeper edits a file (copies, colour, sides, range, paper, font) -> price recalculated on server', async () => {
      const j = (expect(await call('GET', `/shop/jobs/${job3.jobId}`, { token: shopToken }), 200)).job;
      const f = j.files[0];
      expect(await call('PATCH', `/shop/jobs/${j._id}/files/${f._id}`, { token: shopToken, body: { options: { pageRange: '7' } } }), 400);
      const e = expect(await call('PATCH', `/shop/jobs/${j._id}/files/${f._id}`, { token: shopToken, body: {
        options: { copies: 3, color: 'color', sides: 'double', pageRange: '', paperSize: 'A4' },
        printSettings: { fontSize: 14, lineHeight: 2, orientation: 'landscape', margin: null },
      } }), 200);
      // 3 pages x 3 copies x ₹8 colour double = 72 + photo 13
      assert.equal(e.job.files[0].price, 72);
      assert.equal(e.job.amount, 85);
      assert.equal(e.priceChanged, true);
      assert.equal(e.job.files[0].print.fontSize, 14);
      assert.equal(e.job.files[0].print.orientation, 'landscape');
      assert.equal(e.job.files[0].print.margin, 'normal'); // null -> shop default
      const other = expect(await call('POST', '/auth/login', { body: { email: 'other@example.com', password: 'Shop@12345' } }), 200);
      expect(await call('PATCH', `/shop/jobs/${j._id}/files/${f._id}`, { token: other.token, body: { options: { copies: 1 } } }), 404);
      expect(await call('PATCH', `/shop/jobs/${j._id}/files/${f._id}`, { token: shopToken, body: { options: { copies: 0 } } }), 400);
    });

    await step('Default Print Settings change applies to files without an override', async () => {
      expect(await call('PUT', '/shop/print-defaults', { token: shopToken, body: { fontSize: 99 } }), 400);
      const d = expect(await call('PUT', '/shop/print-defaults', { token: shopToken, body: { fontSize: 11, scale: 'custom', customScale: 90, margin: 'narrow' } }), 200);
      assert.equal(d.printDefaults.customScale, 90);
      const j = (expect(await call('GET', `/shop/jobs/${job3.jobId}`, { token: shopToken }), 200)).job;
      assert.equal(j.files[0].print.fontSize, 14); // override kept
      assert.equal(j.files[0].print.margin, 'narrow'); // from new default
      assert.equal(j.files[1].print.fontSize, 11);
      assert.equal(j.files[1].print.scale, 'custom');
    });

    await step('per-size rate card mode (A3 own rate, A5 uses A4)', async () => {
      expect(await call('PUT', '/shop/pricing', { token: shopToken, body: { mode: 'perSize', rates: { A3: { bwSingle: 5 } } } }), 200);
      const fd = new FormData();
      fd.append('files', new Blob([PDF3], { type: 'application/pdf' }), 'a3.pdf');
      fd.append('files', new Blob([PDF3], { type: 'application/pdf' }), 'a5.pdf');
      fd.append('options', JSON.stringify([{ paperSize: 'A3' }, { paperSize: 'A5' }]));
      const d = expect(await call('POST', `/public/shops/${shop.slug}/jobs`, { form: fd }), 201);
      assert.deepEqual(d.breakdown.map((b) => b.price), [15, 6]);
      const dup = new FormData(); dup.append('key', d.accessKey); dup.append('method', 'upi'); dup.append('utr', '998877665544');
      expect(await call('POST', `/public/jobs/${d.jobId}/payment`, { form: dup }), 409); // UTR already used on another order
      expect(await call('PUT', '/shop/pricing', { token: shopToken, body: { mode: 'simple' } }), 200);
    });

    let newShop; let newShopToken;
    await step('superadmin Add Shop manually with a plan (owner can log in); duplicate email blocked', async () => {
      const yearly = (expect(await call('GET', '/admin/plans', { token: admin }), 200)).plans.find((p) => p.name === 'Yearly');
      expect(await call('POST', '/admin/shops', { token: admin, body: { ownerName: 'Ravi', shopName: 'Ravi Photostat', email: 'ramesh@example.com', password: 'Shop@12345' } }), 409);
      expect(await call('POST', '/admin/shops', { token: admin, body: { ownerName: 'Ravi', shopName: 'Ravi Photostat', email: 'ravi@example.com', password: 'weak' } }), 400);
      const d = expect(await call('POST', '/admin/shops', { token: admin, body: {
        ownerName: 'Ravi Kumar', shopName: 'Ravi Photostat', email: 'ravi@example.com', phone: '9876501234', password: 'Shop@12345', city: 'Hisar', planId: yearly._id,
      } }), 201);
      newShop = d.shop;
      assert.equal(newShop.slug, 'ravi-photostat');
      assert.equal(newShop.subscription.active, true);
      assert.equal(days(newShop.subscription.endsAt), 365);
      const l = expect(await call('POST', '/auth/login', { body: { email: 'ravi@example.com', password: 'Shop@12345', role: 'shopkeeper' } }), 200);
      newShopToken = l.token;
      const noPlan = expect(await call('POST', '/admin/shops', { token: admin, body: { ownerName: 'Neha', shopName: 'Neha Prints', email: 'neha@example.com', password: 'Shop@12345' } }), 201);
      assert.equal(noPlan.shop.subscription.active, false);
    });

    await step('superadmin increase / decrease membership days (decrease stops at now -> expired)', async () => {
      const up = expect(await call('POST', `/admin/shops/${newShop._id}/adjust`, { token: admin, body: { days: 10 } }), 200);
      assert.equal(days(up.status.endsAt), 375);
      const down = expect(await call('POST', `/admin/shops/${newShop._id}/adjust`, { token: admin, body: { days: -5 } }), 200);
      assert.equal(days(down.status.endsAt), 370);
      const over = expect(await call('POST', `/admin/shops/${newShop._id}/adjust`, { token: admin, body: { days: -1000 } }), 200);
      assert.equal(over.status.active, false);
      assert.ok(Math.abs(new Date(over.status.endsAt) - Date.now()) < 60000, 'end date is now, never in the past');
      const again = expect(await call('POST', `/admin/shops/${newShop._id}/adjust`, { token: admin, body: { days: -3 } }), 200);
      assert.equal(again.status.active, false);
      assert.ok(new Date(again.status.endsAt) >= new Date(over.status.endsAt));
      expect(await call('POST', `/admin/shops/${newShop._id}/adjust`, { token: admin, body: { days: 0 } }), 400);
      const r = await call('GET', '/shop/jobs', { token: newShopToken });
      assert.equal(r.data.code, 'SUBSCRIPTION_EXPIRED');
      expect(await call('POST', `/admin/shops/${newShop._id}/adjust`, { token: admin, body: { days: 30 } }), 200);
    });

    await step('superadmin delete shop: confirm required; shop, user, jobs, files gone; payments kept + anonymised', async () => {
      // give the shop a job with a payment screenshot + a subscription UPI payment with screenshot
      expect(await call('PUT', '/shop/pricing', { token: newShopToken, body: { showPrice: true, acceptUpi: true, upiId: 'ravi@ybl', rates: { A4: { bwSingle: 1 } } } }), 200);
      const fd = new FormData();
      fd.append('files', new Blob([PDF3], { type: 'application/pdf' }), 'x.pdf');
      const j = expect(await call('POST', `/public/shops/${newShop.slug}/jobs`, { form: fd }), 201);
      const pay = new FormData(); pay.append('key', j.accessKey); pay.append('method', 'upi'); pay.append('utr', '555566667777');
      pay.append('screenshot', new Blob([PNG], { type: 'image/png' }), 's.png');
      expect(await call('POST', `/public/jobs/${j.jobId}/payment`, { form: pay }), 200);
      const sub = new FormData(); sub.append('screenshot', new Blob([PNG], { type: 'image/png' }), 'p.png');
      const yearly = (expect(await call('GET', '/admin/plans', { token: admin }), 200)).plans.find((p) => p.name === 'Yearly');
      sub.append('planId', yearly._id); sub.append('utr', 'RAVIUTR12345');
      const sp = expect(await call('POST', '/billing/upi', { token: newShopToken, form: sub }), 201);
      const jobDoc = await Job.findById(j.jobId);
      const ids = [...jobDoc.files.map((f) => f.publicId), jobDoc.payment.screenshot.publicId];
      const mem = storage.getDriver()._mem;
      ids.forEach((id) => assert.ok(mem.has(id)));

      expect(await call('DELETE', `/admin/shops/${newShop._id}?confirm=wrong`, { token: admin }), 400);
      const d = expect(await call('DELETE', `/admin/shops/${newShop._id}?confirm=${newShop.slug}`, { token: admin }), 200);
      assert.equal(d.deleted.jobs, 1);
      assert.equal(d.deleted.paymentsKept, 1);
      ids.forEach((id) => assert.equal(mem.has(id), false, 'file deleted from storage'));
      expect(await call('GET', `/admin/shops/${newShop._id}`, { token: admin }), 404);
      expect(await call('POST', '/auth/login', { body: { email: 'ravi@example.com', password: 'Shop@12345' } }), 401);
      expect(await call('GET', `/public/shops/${newShop.slug}`), 404);
      const { Payment, User } = require('../src/models');
      const p = await Payment.findById(sp.payment.id);
      assert.equal(p.shopDeleted, true);
      assert.match(p.shopLabel, /^Deleted Shop #/);
      assert.equal(p.screenshot?.publicId, undefined);
      assert.equal(await User.countDocuments({ email: 'ravi@example.com' }), 0);
      const h = expect(await call('GET', '/admin/payments', { token: admin }), 200);
      assert.ok(h.items.some((x) => x.shopDeleted));
    });

    await step('expiry cleanup also deletes customer payment screenshots', async () => {
      const jobDoc = await Job.findById(job3.jobId);
      const shotId = jobDoc.payment.screenshot.publicId;
      assert.ok(storage.getDriver()._mem.has(shotId));
      await Job.updateOne({ _id: jobDoc._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      await cleanupExpiredJobs();
      assert.equal(storage.getDriver()._mem.has(shotId), false);
      expect(await call('GET', `/shop/jobs/${job3.jobId}/payment-screenshot`, { token: shopToken }), 404);
      void sharma; void job4;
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

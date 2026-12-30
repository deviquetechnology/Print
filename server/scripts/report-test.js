/**
 * Earnings Report: jobs, pages (B&W vs colour), UPI vs cash, daily / monthly, PDF + Excel, survives job purge.
 *   node scripts/report-test.js        (ARM: MONGOMS_DISTRO=ubuntu-22.04 MONGOMS_VERSION=7.0.14 node scripts/report-test.js)
 */
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'report_test_secret_which_is_long_enough_123';
process.env.STORAGE_DRIVER = 'memory';
process.env.BREVO_SMTP_USER = 'u';
process.env.BREVO_SMTP_KEY = 'k';
process.env.BREVO_SENDER_EMAIL = 'no-reply@example.com';
const nodemailer = require('nodemailer');
let lastOtp;
nodemailer.createTransport = () => ({ sendMail: async (m) => { lastOtp = /code is (\d{6})/i.exec(`${m.text} ${m.html}`)?.[1]; return { accepted: [m.to], rejected: [] }; } });
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { PDFDocument } = require('pdf-lib');

let pass = 0;
const step = async (name, fn) => { await fn(); pass += 1; console.log(`  ✔ ${name}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const mongo = await MongoMemoryServer.create();
  const { connectDB } = require('../src/config/db');
  await connectDB(mongo.getUri());
  const models = require('../src/models');
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  const { createApp } = require('../src/app');
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, p, { token, body, form, raw } = {}) => {
    const h = {};
    if (token) h.Authorization = `Bearer ${token}`;
    let payload = form;
    if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(base + p, { method, headers: h, body: payload });
    if (raw) return r;
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : null };
  };
  const reg = async (email, shopName) => {
    const ag = (await call('GET', '/auth/agreements')).data.agreements.map((x) => ({ id: x.id || x._id, version: x.version }));
    const c = await call('POST', '/auth/register', { body: { shopName, name: 'Owner', email, password: 'Shop@12345', agreements: ag } });
    assert.equal(c.status, 202, JSON.stringify(c.data));
    return (await call('POST', '/auth/register/verify', { body: { email, otp: lastOtp } })).data;
  };
  const a = await reg('report@shop.in', 'Sharma Xerox');
  const b = await reg('other@shop.in', 'Other Xerox');
  await models.Shop.updateMany({}, { $set: { subscriptionEndsAt: new Date(Date.now() + 864e5) } });
  const { istDateString } = require('../src/utils/time');
  const today = istDateString();

  const pdf = async (n) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i += 1) d.addPage(); return new Blob([Buffer.from(await d.save())], { type: 'application/pdf' }); };
  const walkIn = async (token, files) => {
    const fd = new FormData();
    for (const f of files) fd.append('files', await pdf(f.pages), 'doc.pdf');
    fd.append('options', JSON.stringify(files.map((f) => ({ copies: f.copies, color: f.color, sides: 'single' }))));
    const r = await call('POST', '/shop/jobs/manual', { token, form: fd });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.job;
  };
  const q = `from=${today}&to=${today}&group=day`;

  try {
    await call('PUT', '/shop/pricing', { token: a.token, body: { rates: { A4: { bwSingle: 2, bwDouble: 1.5, colorSingle: 10, colorDouble: 8 } } } });

    const j1 = await walkIn(a.token, [{ pages: 5, copies: 2, color: 'bw' }]); // 10 B&W pages, ₹20
    const j2 = await walkIn(a.token, [{ pages: 3, copies: 1, color: 'color' }, { pages: 4, copies: 1, color: 'bw' }]); // 3 colour ₹30 + 4 B&W ₹8 = ₹38
    const j3 = await walkIn(a.token, [{ pages: 2, copies: 1, color: 'bw' }]); // ₹4, stays unpaid
    const j4 = await walkIn(a.token, [{ pages: 1, copies: 1, color: 'color' }]); // ₹10, deleted unpaid -> left out
    await walkIn(b.token, [{ pages: 9, copies: 1, color: 'bw' }]); // other shop, never in A's report

    await step('cash and UPI payments are recorded with their method', async () => {
      assert.equal((await call('PATCH', `/shop/jobs/${j1._id}/payment`, { token: a.token, body: { status: 'verified', method: 'cash' } })).status, 200);
      assert.equal((await call('PATCH', `/shop/jobs/${j2._id}/payment`, { token: a.token, body: { status: 'verified', method: 'upi' } })).status, 200);
      assert.equal((await call('DELETE', `/shop/jobs/${j4._id}`, { token: a.token })).status, 200);
      await sleep(300); // post-save hook is async
    });

    let rep;
    await step('daily report: jobs, B&W vs colour pages, UPI vs cash, due', async () => {
      const r = await call('GET', `/shop/reports/earnings?${q}`, { token: a.token });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      rep = r.data;
      const t = rep.totals;
      assert.equal(t.jobs, 3);
      assert.equal(t.bwPages, 16); // 10 + 4 + 2
      assert.equal(t.colorPages, 3);
      assert.equal(t.bwAmount, 32); assert.equal(t.colorAmount, 30);
      assert.equal(t.billed, 62); assert.equal(t.collected, 58);
      assert.equal(t.cash, 20); assert.equal(t.upi, 38); assert.equal(t.due, 4);
      assert.equal(rep.rows.length, 1); assert.equal(rep.rows[0].period, today);
    });

    await step('Undo payment drops it from earnings', async () => {
      await call('PATCH', `/shop/jobs/${j1._id}/payment`, { token: a.token, body: { status: 'unpaid' } });
      await sleep(200);
      const t = (await call('GET', `/shop/reports/earnings?${q}`, { token: a.token })).data.totals;
      assert.equal(t.cash, 0); assert.equal(t.collected, 38);
      await call('PATCH', `/shop/jobs/${j1._id}/payment`, { token: a.token, body: { status: 'verified' } }); // no UTR -> cash
      await sleep(200);
      assert.equal((await call('GET', `/shop/reports/earnings?${q}`, { token: a.token })).data.totals.cash, 20);
    });

    await step('monthly report groups by month', async () => {
      const m = today.slice(0, 7);
      const r = (await call('GET', `/shop/reports/earnings?from=${m}-01&to=${today}&group=month`, { token: a.token })).data;
      assert.equal(r.rows.length, 1); assert.equal(r.rows[0].period, m); assert.equal(r.totals.collected, 58);
    });

    await step('bad ranges are refused', async () => {
      assert.equal((await call('GET', `/shop/reports/earnings?from=2026-02-01&to=2026-01-01`, { token: a.token })).status, 400);
      assert.equal((await call('GET', `/shop/reports/earnings?from=2024-01-01&to=2026-01-01&group=day`, { token: a.token })).status, 400);
      assert.equal((await call('GET', `/shop/reports/earnings?from=x&to=y`, { token: a.token })).status, 400);
      assert.equal((await call('GET', `/shop/reports/earnings?${q}`)).status, 401);
    });

    await step('report survives the job purge', async () => {
      await models.Job.deleteMany({ shop: a.user.shop || (await models.Shop.findOne({ name: 'Sharma Xerox' }))._id });
      const t = (await call('GET', `/shop/reports/earnings?${q}`, { token: a.token })).data.totals;
      assert.equal(t.jobs, 3); assert.equal(t.collected, 58);
    });

    const out = path.join(__dirname, '..', '..', '..', 'report-samples');
    fs.mkdirSync(out, { recursive: true });
    await step('Excel download: Summary, Day Wise, All Jobs sheets', async () => {
      const r = await call('GET', `/shop/reports/earnings/export.xlsx?${q}`, { token: a.token, raw: true });
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-disposition'), /sharma-xerox-earnings-daily-.*\.xlsx/);
      const buf = Buffer.from(await r.arrayBuffer());
      fs.writeFileSync(path.join(out, 'sample.xlsx'), buf);
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
      assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Day Wise', 'All Jobs']);
      assert.equal(wb.getWorksheet('All Jobs').rowCount, 4);
    });
    await step('PDF download opens', async () => {
      const r = await call('GET', `/shop/reports/earnings/export.pdf?from=${today.slice(0, 7)}-01&to=${today}&group=day`, { token: a.token, raw: true });
      assert.equal(r.status, 200);
      const buf = Buffer.from(await r.arrayBuffer());
      fs.writeFileSync(path.join(out, 'sample.pdf'), buf);
      assert.ok((await PDFDocument.load(buf)).getPageCount() >= 1);
    });
    await step('shop B sees only its own numbers', async () => {
      const t = (await call('GET', `/shop/reports/earnings?${q}`, { token: b.token })).data.totals;
      assert.equal(t.jobs, 1); assert.equal(t.bwPages, 9); assert.equal(t.collected, 0);
    });
    // ---- shop open / closed / busy + wait ----
    const slug = (await models.Shop.findOne({ name: 'Sharma Xerox' })).slug;
    const pdfForm = async () => { const fd = new FormData(); fd.append('files', await pdf(1), 'a.pdf'); fd.append('options', JSON.stringify([{ copies: 1, color: 'bw', sides: 'single' }])); return fd; };
    await step('default: open, QR page shows status + wait', async () => {
      const r = (await call('GET', `/public/shops/${slug}`)).data;
      assert.equal(r.availability.open, true); assert.equal(r.availability.acceptsUploads, true);
      assert.ok('waitLabel' in r.availability);
    });
    await step('manual wait 10 min shows "~10 Min Wait", busy on', async () => {
      const r = await call('PUT', '/shop/availability', { token: a.token, body: { waitMode: 'manual', waitMinutes: 10, busy: 'on' } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      const p = (await call('GET', `/public/shops/${slug}`)).data.availability;
      assert.equal(p.waitLabel, '~10 Min Wait'); assert.equal(p.busy, true);
    });
    await step('close by hand for 30 min: customer upload refused with opening time', async () => {
      await call('PUT', '/shop/availability', { token: a.token, body: { manual: 'closed', manualMinutes: 30 } });
      const p = (await call('GET', `/public/shops/${slug}`)).data.availability;
      assert.equal(p.open, false); assert.match(p.opensLabel, /^(Today|Tomorrow) /);
      const up = await call('POST', `/public/shops/${slug}/jobs`, { form: await pdfForm() });
      assert.equal(up.status, 403); assert.equal(up.data.code, 'SHOP_CLOSED');
    });
    await step('accept uploads while closed works', async () => {
      await call('PUT', '/shop/availability', { token: a.token, body: { acceptWhenClosed: true } });
      assert.equal((await call('POST', `/public/shops/${slug}/jobs`, { form: await pdfForm() })).status, 201);
      await call('PUT', '/shop/availability', { token: a.token, body: { acceptWhenClosed: false, manual: 'auto' } });
    });
    await step('day-wise timing: all days closed -> closed, full week shown when turned on', async () => {
      const hours = Array.from({ length: 7 }, () => ({ closed: true, open: '09:00', close: '21:00' }));
      await call('PUT', '/shop/availability', { token: a.token, body: { useHours: true, hours, show: { hours: true } } });
      const p = (await call('GET', `/public/shops/${slug}`)).data.availability;
      assert.equal(p.open, false); assert.equal(p.week.length, 7);
      const all = Array.from({ length: 7 }, () => ({ closed: false, open: '00:00', close: '00:00' }));
      await call('PUT', '/shop/availability', { token: a.token, body: { hours: all, show: { status: false, busy: false, wait: false } } });
      const q2 = (await call('GET', `/public/shops/${slug}`)).data.availability;
      assert.equal(q2.open, true); assert.equal(q2.waitLabel, undefined); assert.equal(q2.busy, undefined);
    });
    await step('bad timing refused', async () => {
      assert.equal((await call('PUT', '/shop/availability', { token: a.token, body: { hours: [{ closed: false, open: '25:00', close: '1' }] } })).status, 400);
    });
    console.log(`\nReport test passed: ${pass} checks`);
  } catch (e) {
    console.error('\nFAILED:', e);
    process.exitCode = 1;
  } finally {
    server.close();
    await require('mongoose').disconnect();
    await mongo.stop();
    process.exit();
  }
})();

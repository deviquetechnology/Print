/**
 * Load / concurrency test (local, no real Cloudinary).
 *   npm run load
 * - 5 shops x 5 customers upload at the SAME time (2 files each, one ~4 MB PDF)
 * - every customer comes from ONE IP (shop Wi-Fi) with REAL rate limits on
 * - triple-click: 3 parallel requests with the same Idempotency-Key -> exactly 1 job
 * - retry after success -> same job back (no 2nd job, no 2nd upload)
 * - flaky Cloudinary (first upload fails) -> client retry with same key -> 1 job
 * - tokens unique + sequential per shop, shop A cannot read shop B jobs
 * - peak RSS while uploading (files are streamed from disk, not held in RAM)
 * Cloudinary is mocked by a driver that STREAMS the temp file like the real SDK and adds latency.
 */
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_TEST = '1'; // real production limits
process.env.JWT_SECRET = 'load_test_secret_which_is_long_enough';
process.env.STORAGE_DRIVER = 'memory';
process.env.SUPERADMIN_PASSWORD = 'ChangeMe@123';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { PDFDocument } = require('pdf-lib');

const SHOPS = 5;
const CUSTOMERS = 5;
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function makePdf(pages, padMb) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([595, 842]).drawText(`Page ${i + 1}`, { x: 50, y: 780, size: 24 });
  if (padMb) await doc.attach(crypto.randomBytes(padMb * 1024 * 1024), 'pad.bin', { mimeType: 'application/octet-stream' });
  return Buffer.from(await doc.save());
}

(async () => {
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const { createApp } = require('../src/app');
  const { seed } = require('./seed');
  const storage = require('../src/services/storage');
  const models = require('../src/models');
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  await seed({ log: () => {} });

  // ---- mocked Cloudinary: streams the file, 150-600 ms latency, optional failure ----
  const stored = new Map();
  let uploadCalls = 0;
  let failNext = 0;
  storage.setDriver({
    name: 'mock-cloudinary',
    async upload({ buffer, filePath, originalName, mimeType }) {
      uploadCalls += 1;
      await sleep(150 + Math.random() * 450);
      if (failNext > 0) { failNext -= 1; throw new Error('mock cloudinary 500'); }
      let size = 0;
      const hash = crypto.createHash('sha1');
      if (filePath) {
        await new Promise((res, rej) => fs.createReadStream(filePath).on('data', (c) => { size += c.length; hash.update(c); }).on('end', res).on('error', rej));
      } else { size = buffer.length; hash.update(buffer); }
      const publicId = `mock/${crypto.randomBytes(8).toString('hex')}`;
      stored.set(publicId, { size, sha1: hash.digest('hex') });
      return { publicId, resourceType: mimeType === 'application/pdf' ? 'image' : 'raw', deliveryType: 'private', format: path.extname(originalName).slice(1), size };
    },
    async download() { const { Readable } = require('stream'); return Readable.from(Buffer.from('x')); },
    async destroy(f) { stored.delete(f.publicId); return true; },
  });

  const app = createApp();
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, p, { token, body, form, headers = {} } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    let payload = form;
    if (body) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers: h, body: payload });
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    return { status: res.status, data, headers: res.headers };
  };

  // ---- sample files on disk (sent as file-backed blobs) ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-load-'));
  const bigPdf = path.join(dir, 'notes.pdf');
  fs.writeFileSync(bigPdf, await makePdf(12, 4));
  const smallPng = path.join(dir, 'photo.png');
  fs.writeFileSync(smallPng, Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D49444154789C6360000002000154A24F5D0000000049454E44AE426082', 'hex'));
  const bigBlob = await fs.openAsBlob(bigPdf, { type: 'application/pdf' });
  const pngBlob = await fs.openAsBlob(smallPng, { type: 'image/png' });
  const orderForm = (name, note) => {
    const fd = new FormData();
    fd.append('files', bigBlob, 'notes.pdf');
    fd.append('files', pngBlob, 'photo.png');
    fd.append('options', JSON.stringify([{ copies: 2 }, { color: 'color' }]));
    fd.append('customerName', name);
    fd.append('note', note);
    return fd;
  };
  const upload = (slug, fd, key) => call('POST', `/public/shops/${slug}/jobs`, { form: fd, headers: key ? { 'Idempotency-Key': key } : {} });
  const newKey = () => crypto.randomBytes(16).toString('hex');

  // ---- 5 shops with an active plan ----
  const admin = (await call('POST', '/auth/login', { body: { email: 'info@deviquetechnology.in', password: 'ChangeMe@123' } })).data.token;
  const plan = (await call('GET', '/admin/plans', { token: admin })).data.plans[0];
  const shops = [];
  for (let i = 0; i < SHOPS; i += 1) {
    const r = await call('POST', '/admin/shops', { token: admin, body: { ownerName: `Owner ${i}`, shopName: `Load Shop ${i}`, email: `shop${i}@load.test`, password: 'Shop@1234', planId: plan._id } });
    const login = await call('POST', '/auth/login', { body: { email: `shop${i}@load.test`, password: 'Shop@1234' } });
    shops.push({ slug: r.data.shop.slug, token: login.data.token });
  }
  console.log(`\nLoad test: ${SHOPS} shops x ${CUSTOMERS} customers, 2 files each (PDF ${(fs.statSync(bigPdf).size / 1048576).toFixed(1)} MB + PNG), all from one IP\n`);

  // ---- RSS sampler ----
  let peakRss = 0;
  const baseRss = process.memoryUsage().rss;
  const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 20);

  // ===== 1. 25 customers upload at the same time =====
  const t0 = Date.now();
  const jobs = await Promise.all(shops.flatMap((s, si) => Array.from({ length: CUSTOMERS }, (_, ci) =>
    upload(s.slug, orderForm(`Cust ${si}-${ci}`, `<script>alert(${ci})</script>`), newKey()).then((r) => ({ ...r, shop: si })))));
  const ms = Date.now() - t0;
  const created = jobs.filter((j) => j.status === 201);
  const limited = jobs.filter((j) => j.status === 429);
  check(`${SHOPS * CUSTOMERS} parallel uploads all created (201)`, created.length === SHOPS * CUSTOMERS, `${created.length} ok, ${limited.length} rate-limited, others: ${jobs.filter((j) => ![201, 429].includes(j.status)).map((j) => j.status).join(',') || 'none'}, ${ms} ms`);
  check('no customer blocked by rate limit on shared Wi-Fi IP', limited.length === 0);
  let tokensOk = true;
  for (let si = 0; si < SHOPS; si += 1) {
    const t = created.filter((j) => j.shop === si).map((j) => j.data.token).sort((a, b) => a - b);
    if (t.join() !== Array.from({ length: CUSTOMERS }, (_, i) => i + 1).join()) tokensOk = false;
  }
  check('tokens unique and sequential per shop (1..5 each)', tokensOk);
  check('server counted PDF pages (12) itself', created.every((j) => j.data.breakdown !== undefined) && (await models.Job.findOne()).files[0].totalPages === 12);

  // ===== 2. triple-click: same key, 3 requests together =====
  const key = newKey();
  const before = uploadCalls;
  const triple = await Promise.all([1, 2, 3].map(() => upload(shops[0].slug, orderForm('Triple Click', ''), key)));
  const ids = new Set(triple.filter((r) => r.status < 300).map((r) => String(r.data.jobId)));
  const jobsWithKey = await models.Job.countDocuments({ customerName: 'Triple Click' });
  check('triple-click -> all 3 answered OK', triple.every((r) => r.status === 201 || r.status === 200), triple.map((r) => r.status).join(','));
  check('triple-click -> exactly 1 job, same jobId + token for all', ids.size === 1 && jobsWithKey === 1, `jobs=${jobsWithKey}, token #${triple[0].data?.token}`);
  check('triple-click -> files uploaded to Cloudinary only once', uploadCalls - before === 2, `${uploadCalls - before} uploads for 2 files`);

  // ===== 3. retry after success (phone lost the response) =====
  const retry = await upload(shops[0].slug, orderForm('Triple Click', ''), key);
  check('retry with same key -> 200 replay of the same job', retry.status === 200 && String(retry.data.jobId) === [...ids][0] && retry.headers.get('idempotent-replay') === 'true');

  // ===== 4. Cloudinary fails once -> client retries same key -> 1 job =====
  const k2 = newKey();
  failNext = 1;
  const first = await upload(shops[1].slug, orderForm('Flaky', ''), k2);
  const second = await upload(shops[1].slug, orderForm('Flaky', ''), k2);
  check('storage error -> 502, retry with same key -> 201, 1 job', first.status === 502 && second.status === 201 && (await models.Job.countDocuments({ customerName: 'Flaky' })) === 1, `${first.status} then ${second.status}`);
  check('failed attempt left no orphan file in storage', stored.size === (await models.Job.find()).reduce((n, j) => n + j.files.length, 0), `${stored.size} stored files`);

  // ===== 5. isolation =====
  const bJob = created.find((j) => j.shop === 1).data.jobId;
  const cross = await call('GET', `/shop/jobs/${bJob}`, { token: shops[0].token });
  const crossFile = await call('GET', `/shop/jobs/${bJob}/files/000000000000000000000000`, { token: shops[0].token });
  const listA = await call('GET', '/shop/jobs', { token: shops[0].token });
  check('shop A cannot open shop B job or file (404)', cross.status === 404 && crossFile.status === 404);
  check("shop A's list has only shop A jobs", listA.data.jobs.length === CUSTOMERS + 1 && listA.data.jobs.every((j) => String(j.shop) === String(listA.data.jobs[0].shop)));
  const noKey = await call('GET', `/public/jobs/${bJob}?key=${'0'.repeat(32)}`);
  check('customer status needs the right access key (404)', noKey.status === 404);
  const inj = await call('POST', '/auth/login', { body: { email: { $gt: '' }, password: { $gt: '' } } });
  check('NoSQL injection in login rejected (400)', inj.status === 400);
  const xss = listA.data.jobs.find((j) => j.note.includes('<script>'));
  check('XSS note stored as plain text (React escapes on render)', !!xss && typeof xss.note === 'string');

  // ===== 6. 25 phones polling status from one IP =====
  const polls = await Promise.all(created.flatMap((j) => [1, 2, 3].map(() => call('GET', `/public/jobs/${j.data.jobId}?key=${j.data.accessKey}`))));
  check('75 status polls from one IP all OK', polls.every((p) => p.status === 200), `${polls.filter((p) => p.status !== 200).length} failed`);

  // ===== 7. busy hour: 60 more small orders to ONE shop from the same Wi-Fi IP within minutes =====
  const small = () => { const fd = new FormData(); fd.append('files', pngBlob, 'photo.png'); return fd; };
  const busy = [];
  for (let b = 0; b < 6; b += 1) busy.push(...await Promise.all(Array.from({ length: 10 }, () => upload(shops[2].slug, small(), newKey()))));
  check('busy hour: 60 more orders from one IP to one shop, none blocked', busy.every((r) => r.status === 201), `${busy.filter((r) => r.status === 429).length} got 429`);

  clearInterval(sampler);
  const leftTmp = fs.existsSync(path.join(os.tmpdir(), 'devique-uploads')) ? fs.readdirSync(path.join(os.tmpdir(), 'devique-uploads')).length : 0;
  await sleep(200);
  check('temp upload files cleaned after requests', leftTmp === 0 || fs.readdirSync(path.join(os.tmpdir(), 'devique-uploads')).length === 0);
  const peakMb = Math.round(peakRss / 1048576);
  const baseMb = Math.round(baseRss / 1048576);
  check('peak RSS stays well under Render FREE 512 MB', peakMb < 400, `base ${baseMb} MB, peak ${peakMb} MB incl. test client + in-memory Mongo driver`);

  const pass = results.filter((r) => r.ok).length;
  console.log(`\nResult: ${pass}/${results.length} passed${pass === results.length ? ' ✅' : ' ❌'}`);
  process.exitCode = pass === results.length ? 0 : 1;
  server.close();
  await mongoose.disconnect();
  await mongo.stop();
  fs.rmSync(dir, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });

// Earnings Report: daily / monthly totals of jobs, pages (B&W vs colour) and money (UPI vs cash),
// with PDF and Excel downloads. Reads EarningEntry lines, which outlive the job purge.
const ExcelJS = require('exceljs');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { env } = require('../config/env');
const { HttpError } = require('../utils/http');
const { istDateString } = require('../utils/time');

const models = () => require('../models'); // lazy: models/Job.js requires this file
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const MAX_DAYS = 366; // daily report
const MAX_MONTHS = 36; // monthly report

function pagesOf(f) {
  if (f.pages !== null && f.pages !== undefined) return f.pages;
  // older lines / no rate card: count from the document itself
  const { pagesInRange } = require('./jobPricing');
  return pagesInRange(f.totalPages, f.options?.pageRange);
}

/** How the shop was paid. Explicit choice wins; old jobs: a UTR means UPI, otherwise cash at the counter. */
function payMethodOf(job) {
  const p = job.payment || {};
  if (p.status !== 'verified') return null;
  if (p.method === 'upi' || p.method === 'cash') return p.method;
  return p.utr || p.claimedAt ? 'upi' : 'cash';
}

function entryFromJob(job) {
  let bwPages = 0; let colorPages = 0; let bwAmount = 0; let colorAmount = 0; let pagesUnknown = false;
  (job.files || []).forEach((f) => {
    const o = f.options || {};
    const pages = pagesOf(f);
    const copies = Number(o.copies) || 1;
    const isColor = o.color === 'color';
    if (pages === null || pages === undefined) pagesUnknown = true;
    else if (isColor) colorPages += pages * copies;
    else bwPages += pages * copies;
    if (f.price > 0) {
      if (isColor) colorAmount += f.price;
      else bwAmount += f.price;
    }
  });
  const servicesAmount = (job.services || []).reduce((s, x) => s + (Number(x.price) || 0), 0);
  const jobAt = job.createdAt || new Date();
  const verified = job.payment?.status === 'verified';
  return {
    shop: job.shop?._id || job.shop,
    day: job.tokenDate || istDateString(jobAt),
    token: job.token,
    origin: job.origin || 'customer',
    customerName: (job.customerName || '').slice(0, 60),
    jobAt,
    files: (job.files || []).length,
    bwPages,
    colorPages,
    pagesUnknown,
    bwAmount: round2(bwAmount),
    colorAmount: round2(colorAmount),
    servicesAmount: round2(servicesAmount),
    amount: round2(job.amount > 0 ? job.amount : 0),
    payStatus: job.payment?.status || 'none',
    payMethod: payMethodOf(job),
    paidAt: verified ? (job.payment.verifiedAt || null) : null,
    deleted: job.status === 'deleted',
    purgeAt: new Date(new Date(jobAt).getTime() + env.reportRetentionDays * 86400000),
  };
}

/** Called after every Job save (model hook). */
async function syncJob(job) {
  if (!job?._id || !job.shop) return;
  const { EarningEntry } = models();
  await EarningEntry.updateOne({ job: job._id }, { $set: entryFromJob(job) }, { upsert: true });
}

/** Boot: copy jobs that are still stored (from before this feature) into the ledger. Idempotent. */
async function backfillEarnings() {
  const { Job, EarningEntry } = models();
  let n = 0; let ops = [];
  const cursor = Job.find({}).select('shop token tokenDate origin customerName files.options files.pages files.totalPages files.price services amount payment.status payment.method payment.utr payment.claimedAt payment.verifiedAt status createdAt').lean().cursor();
  // eslint-disable-next-line no-restricted-syntax
  for await (const job of cursor) {
    ops.push({ updateOne: { filter: { job: job._id }, update: { $setOnInsert: entryFromJob(job) }, upsert: true } });
    if (ops.length >= 500) { const r = await EarningEntry.bulkWrite(ops, { ordered: false }); n += r.upsertedCount || 0; ops = []; }
  }
  if (ops.length) { const r = await EarningEntry.bulkWrite(ops, { ordered: false }); n += r.upsertedCount || 0; }
  return n;
}

// ---------- report ----------

const dayMs = 86400000;
const parseDay = (s) => new Date(`${s}T00:00:00Z`);
const fmtDay = (d) => d.toISOString().slice(0, 10);

function periodKeys(from, to, group) {
  const keys = [];
  if (group === 'month') {
    let [y, m] = from.slice(0, 7).split('-').map(Number);
    const end = to.slice(0, 7);
    for (;;) {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      keys.push(k);
      if (k >= end) break;
      m += 1; if (m > 12) { m = 1; y += 1; }
    }
  } else {
    for (let d = parseDay(from); d <= parseDay(to); d = new Date(d.getTime() + dayMs)) keys.push(fmtDay(d));
  }
  return keys;
}

function checkRange(from, to, group) {
  if (Number.isNaN(parseDay(from).getTime()) || Number.isNaN(parseDay(to).getTime())) throw new HttpError(400, 'Invalid Date', 'BAD_RANGE');
  if (from > to) throw new HttpError(400, 'From Date Must Be Before To Date', 'BAD_RANGE');
  const days = (parseDay(to) - parseDay(from)) / dayMs + 1;
  if (group === 'day' && days > MAX_DAYS) throw new HttpError(400, `Daily Report Can Cover At Most ${MAX_DAYS} Days. Use Monthly.`, 'BAD_RANGE');
  if (group === 'month' && periodKeys(from, to, 'month').length > MAX_MONTHS) throw new HttpError(400, `Monthly Report Can Cover At Most ${MAX_MONTHS} Months`, 'BAD_RANGE');
}

const emptyTotals = () => ({
  jobs: 0, walkIn: 0, files: 0, bwPages: 0, colorPages: 0, bwAmount: 0, colorAmount: 0, servicesAmount: 0, otherAmount: 0,
  billed: 0, collected: 0, upi: 0, cash: 0, due: 0, pagesUnknownJobs: 0,
});

function addEntry(t, e) {
  t.jobs += 1;
  if (e.origin === 'shop') t.walkIn += 1;
  t.files += e.files || 0;
  t.bwPages += e.bwPages || 0;
  t.colorPages += e.colorPages || 0;
  t.bwAmount += e.bwAmount || 0;
  t.colorAmount += e.colorAmount || 0;
  t.servicesAmount += e.servicesAmount || 0;
  // hand-typed amount / discount: the difference to the rate card lines
  t.otherAmount += (e.amount || 0) - (e.bwAmount || 0) - (e.colorAmount || 0) - (e.servicesAmount || 0);
  t.billed += e.amount || 0;
  if (e.payStatus === 'verified') {
    t.collected += e.amount || 0;
    if (e.payMethod === 'upi') t.upi += e.amount || 0;
    else t.cash += e.amount || 0;
  }
  if (e.pagesUnknown) t.pagesUnknownJobs += 1;
}

function finish(t) {
  ['bwAmount', 'colorAmount', 'servicesAmount', 'otherAmount', 'billed', 'collected', 'upi', 'cash'].forEach((k) => { t[k] = round2(t[k]); });
  t.due = round2(t.billed - t.collected);
  return t;
}

/**
 * Report for one shop. A job counts on the day it came in (its token date, IST).
 * Earnings = payments the shop verified (same as "Today's Earnings" on the dashboard).
 * Deleted jobs are left out unless their payment was verified (money taken stays in the report).
 */
async function buildReport(shopId, { from, to, group = 'day', withJobs = false }) {
  checkRange(from, to, group);
  const { EarningEntry } = models();
  const entries = await EarningEntry.find({
    shop: shopId,
    day: { $gte: from, $lte: to },
    $or: [{ deleted: false }, { payStatus: 'verified' }],
  }).sort({ day: 1, token: 1 }).lean();

  const keys = periodKeys(from, to, group);
  const map = new Map(keys.map((k) => [k, emptyTotals()]));
  const totals = emptyTotals();
  entries.forEach((e) => {
    const k = group === 'month' ? e.day.slice(0, 7) : e.day;
    if (!map.has(k)) map.set(k, emptyTotals());
    addEntry(map.get(k), e);
    addEntry(totals, e);
  });
  const rows = keys.map((k) => ({ period: k, ...finish(map.get(k)) }));
  const out = { from, to, group, rows, totals: finish(totals), generatedAt: new Date() };
  if (withJobs) {
    out.jobs = entries.map((e) => ({
      day: e.day, token: e.token, time: e.jobAt, customerName: e.customerName, walkIn: e.origin === 'shop', files: e.files,
      bwPages: e.bwPages, colorPages: e.colorPages, pagesUnknown: e.pagesUnknown, amount: e.amount,
      payStatus: e.payStatus, payMethod: e.payMethod, deleted: e.deleted,
    }));
  }
  return out;
}

// ---------- labels ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function periodLabel(k, group) {
  const [y, m, d] = k.split('-').map(Number);
  if (group === 'month') return `${MONTHS[m - 1]} ${y}`;
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}, ${WEEK[parseDay(k).getUTCDay()]}`;
}
const rangeLabel = (r) => (r.from === r.to ? periodLabel(r.from, 'day').split(',')[0] : `${periodLabel(r.from, 'day').split(',')[0]} to ${periodLabel(r.to, 'day').split(',')[0]}`);
const PAY_LABEL = { none: 'No Price', unpaid: 'Unpaid', claimed: 'Customer Says Paid', verified: 'Paid', at_shop: 'Pay At Shop' };
const payLabel = (j) => (j.payStatus === 'verified' ? `Paid (${j.payMethod === 'upi' ? 'UPI' : 'Cash'})` : PAY_LABEL[j.payStatus] || j.payStatus);
const istTime = (d) => (d ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(11, 16) : '');
const istStamp = (d) => `${istDateString(d)} ${istTime(d)} IST`;
const fileBase = (shop, r) => `${String(shop.slug || shop.name || 'shop').replace(/[^\w-]+/g, '-')}-earnings-${r.group === 'month' ? 'monthly' : 'daily'}-${r.from}-to-${r.to}`;

const COLUMNS = [
  ['jobs', 'Jobs', 'int'], ['bwPages', 'B&W Pages', 'int'], ['colorPages', 'Colour Pages', 'int'],
  ['bwAmount', 'B&W Amount', 'money'], ['colorAmount', 'Colour Amount', 'money'], ['servicesAmount', 'Services', 'money'],
  ['billed', 'Total Billed', 'money'], ['upi', 'UPI Received', 'money'], ['cash', 'Cash Received', 'money'],
  ['collected', 'Total Earned', 'money'], ['due', 'Not Collected', 'money'],
];

// ---------- Excel ----------

async function buildXlsx(shop, r) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Devique Print';
  wb.created = new Date();
  const money = '"₹"#,##0.00';
  const head = { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B55F5' } }, alignment: { vertical: 'middle', horizontal: 'center', wrapText: true } };

  // Sheet 1: summary
  const s = wb.addWorksheet('Summary');
  s.columns = [{ width: 30 }, { width: 20 }];
  s.addRow([`${shop.name} · Earnings Report`]).font = { bold: true, size: 14 };
  s.addRow([`${r.group === 'month' ? 'Monthly' : 'Daily'} · ${rangeLabel(r)}`]);
  s.addRow([`Generated ${istStamp(r.generatedAt)}`]).font = { color: { argb: 'FF8A94AE' } };
  s.addRow([]);
  const t = r.totals;
  const lines = [
    ['Total Jobs', t.jobs, 'int'], ['Walk-In Jobs', t.walkIn, 'int'], ['Files', t.files, 'int'],
    ['B&W Pages Printed', t.bwPages, 'int'], ['Colour Pages Printed', t.colorPages, 'int'],
    ['B&W Amount', t.bwAmount, 'money'], ['Colour Amount', t.colorAmount, 'money'], ['Services (Lamination, Binding...)', t.servicesAmount, 'money'],
    ['Manual Amount / Discount', t.otherAmount, 'money'], ['Total Billed', t.billed, 'money'],
    ['UPI Received', t.upi, 'money'], ['Cash Received', t.cash, 'money'], ['Total Earned (Verified)', t.collected, 'money'], ['Not Collected Yet', t.due, 'money'],
  ];
  lines.forEach(([k, v, type]) => {
    const row = s.addRow([k, v]);
    if (type === 'money') row.getCell(2).numFmt = money;
    if (k.startsWith('Total Earned')) row.font = { bold: true };
  });
  if (t.pagesUnknownJobs) s.addRow([`${t.pagesUnknownJobs} Job(s) had a file with no page count (e.g. .doc); their pages are not counted.`]).font = { italic: true, color: { argb: 'FF8A94AE' } };

  // Sheet 2: day-wise / month-wise
  const d = wb.addWorksheet(r.group === 'month' ? 'Month Wise' : 'Day Wise', { views: [{ state: 'frozen', ySplit: 1 }] });
  d.columns = [{ header: r.group === 'month' ? 'Month' : 'Date', key: 'period', width: 22 }, ...COLUMNS.map(([key, header, type]) => ({ header, key, width: type === 'money' ? 15 : 12 }))];
  d.getRow(1).eachCell((c) => Object.assign(c, head));
  d.getRow(1).height = 30;
  r.rows.forEach((row) => d.addRow({ ...row, period: periodLabel(row.period, r.group) }));
  const tr = d.addRow({ ...t, period: 'TOTAL' });
  tr.font = { bold: true };
  tr.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF5FF' } }; });
  COLUMNS.forEach(([key, , type]) => { if (type === 'money') d.getColumn(key).numFmt = money; });

  // Sheet 3: every job
  const j = wb.addWorksheet('All Jobs', { views: [{ state: 'frozen', ySplit: 1 }] });
  j.columns = [
    { header: 'Date', key: 'day', width: 12 }, { header: 'Time', key: 'time', width: 8 }, { header: 'Token', key: 'token', width: 8 },
    { header: 'Customer', key: 'customerName', width: 22 }, { header: 'Walk-In', key: 'walkIn', width: 9 }, { header: 'Files', key: 'files', width: 7 },
    { header: 'B&W Pages', key: 'bwPages', width: 11 }, { header: 'Colour Pages', key: 'colorPages', width: 12 },
    { header: 'Amount', key: 'amount', width: 12 }, { header: 'Payment', key: 'pay', width: 20 },
  ];
  j.getRow(1).eachCell((c) => Object.assign(c, head));
  (r.jobs || []).forEach((x) => j.addRow({
    ...x, time: istTime(x.time), walkIn: x.walkIn ? 'Yes' : '', pay: payLabel(x) + (x.deleted ? ' · Job Deleted' : ''),
    colorPages: x.colorPages, bwPages: x.pagesUnknown ? `${x.bwPages}+?` : x.bwPages,
  }));
  j.getColumn('amount').numFmt = money;

  return wb.xlsx.writeBuffer();
}

// ---------- PDF ----------

// Standard PDF fonts only know Latin-1: ₹ becomes "Rs", other scripts (Hindi names...) become "?"
const latin = (s) => String(s ?? '').replace(/₹/g, 'Rs ').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const rs = (n) => `Rs ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n) => Number(n || 0).toLocaleString('en-IN');

async function buildPdf(shop, r) {
  const doc = await PDFDocument.create();
  doc.setTitle(`${latin(shop.name)} Earnings Report`);
  doc.setProducer('Devique Print');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842; const H = 595; const M = 32; // A4 landscape
  const brand = rgb(0.106, 0.333, 0.961); const ink = rgb(0.06, 0.106, 0.24); const mute = rgb(0.54, 0.58, 0.68); const soft = rgb(0.933, 0.96, 1);
  let page; let y;
  const text = (s, x, yy, { size = 9, f = font, color = ink, align = 'left', width = 0 } = {}) => {
    const t = latin(s);
    const tw = f.widthOfTextAtSize(t, size);
    let xx = x;
    if (align === 'right') xx = x + width - tw;
    else if (align === 'center') xx = x + (width - tw) / 2;
    page.drawText(t, { x: xx, y: yy, size, font: f, color });
  };
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - M;
  };
  newPage();

  // header
  text(shop.name, M, y - 14, { size: 18, f: bold });
  text('Earnings Report', M, y - 32, { size: 11, f: bold, color: brand });
  text(`${r.group === 'month' ? 'Monthly' : 'Daily'} · ${rangeLabel(r)}`, M, y - 46, { size: 9, color: mute });
  text(`Generated ${istStamp(r.generatedAt)}`, W - M - 250, y - 14, { size: 8, color: mute, align: 'right', width: 250 });
  text('Devique Print', W - M - 250, y - 26, { size: 8, color: mute, align: 'right', width: 250 });
  y -= 64;

  // summary boxes
  const t = r.totals;
  const boxes = [
    ['Total Earned', rs(t.collected), true], ['UPI', rs(t.upi)], ['Cash', rs(t.cash)], ['Not Collected', rs(t.due)],
    ['Jobs', num(t.jobs)], ['B&W Pages', num(t.bwPages)], ['Colour Pages', num(t.colorPages)], ['Total Billed', rs(t.billed)],
  ];
  const bw = (W - 2 * M - 7 * 8) / 8;
  boxes.forEach(([label, value, hi], i) => {
    const x = M + i * (bw + 8);
    page.drawRectangle({ x, y: y - 44, width: bw, height: 44, color: hi ? brand : soft });
    text(label, x + 8, y - 15, { size: 7.5, color: hi ? rgb(1, 1, 1) : mute, f: bold });
    text(value, x + 8, y - 33, { size: value.length > 14 ? 10 : 12, f: bold, color: hi ? rgb(1, 1, 1) : ink });
  });
  y -= 56;
  text(`B&W Amount ${rs(t.bwAmount)}   ·   Colour Amount ${rs(t.colorAmount)}   ·   Services ${rs(t.servicesAmount)}${Math.abs(t.otherAmount) >= 0.01 ? `   ·   Manual Amount / Discount ${rs(t.otherAmount)}` : ''}   ·   Walk-In Jobs ${num(t.walkIn)}`, M, y - 4, { size: 8.5, color: mute });
  y -= 22;

  // table
  const first = r.group === 'month' ? 'Month' : 'Date';
  const widths = [96, 40, 56, 62, 70, 70, 62, 72, 70, 70, 72, 58];
  const scale = (W - 2 * M) / widths.reduce((a, b) => a + b, 0);
  const cw = widths.map((w) => w * scale);
  const headers = [first, ...COLUMNS.map((c) => c[1])];
  const drawHeader = () => {
    page.drawRectangle({ x: M, y: y - 20, width: W - 2 * M, height: 20, color: brand });
    let x = M;
    headers.forEach((h, i) => { text(h, x + 4, y - 13.5, { size: 7.5, f: bold, color: rgb(1, 1, 1), align: i ? 'right' : 'left', width: cw[i] - 8 }); x += cw[i]; });
    y -= 20;
  };
  const cell = (row, i) => {
    if (i === 0) return row.label;
    const [key, , type] = COLUMNS[i - 1];
    return type === 'money' ? Number(row[key] || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : num(row[key]);
  };
  drawHeader();
  const rows = r.rows.map((x) => ({ ...x, label: periodLabel(x.period, r.group) }));
  rows.push({ ...t, label: 'TOTAL', total: true });
  rows.forEach((row, idx) => {
    if (y - 16 < M + 20) {
      newPage();
      drawHeader();
    }
    if (row.total) page.drawRectangle({ x: M, y: y - 17, width: W - 2 * M, height: 17, color: soft });
    else if (idx % 2) page.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: rgb(0.98, 0.985, 0.995) });
    const quiet = !row.total && !row.jobs;
    let x = M;
    headers.forEach((_, i) => {
      text(cell(row, i), x + 4, y - 11.5, { size: 8, f: row.total ? bold : font, color: quiet ? mute : ink, align: i ? 'right' : 'left', width: cw[i] - 8 });
      x += cw[i];
    });
    y -= row.total ? 17 : 16;
  });

  y -= 14;
  const notes = [
    'Amounts in Rs (INR). Total Earned = payments you marked Paid / Verified. A job counts on the day it came in (IST).',
    'B&W / Colour Pages = printed pages x copies. B&W / Colour Amount = rate card price of those files.',
  ];
  if (t.pagesUnknownJobs) notes.push(`${t.pagesUnknownJobs} job(s) had a file with no page count (e.g. .doc); those pages are not counted.`);
  notes.forEach((n) => {
    if (y < M + 10) newPage();
    text(n, M, y, { size: 7.5, color: mute });
    y -= 11;
  });

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    text(`Page ${i + 1} of ${pages.length}`, W - M - 100, 16, { size: 7.5, color: mute, align: 'right', width: 100 });
  });
  return Buffer.from(await doc.save());
}

module.exports = { entryFromJob, syncJob, backfillEarnings, buildReport, buildXlsx, buildPdf, fileBase, payMethodOf };

/**
 * Customer print pricing (per shop rate card) + page counting + print formatting.
 * The server ALWAYS recalculates prices here; the client estimate is only for display.
 */
const zlib = require('zlib');
const { PDFDocument } = require('pdf-lib');

const RATE_SIZES = ['A4', 'A3', 'Legal', 'Letter'];
const RATE_KEYS = ['bwSingle', 'bwDouble', 'colorSingle', 'colorDouble'];
const EXTRA_SIZES = ['A3', 'Legal', 'Letter']; // simple mode: these pay "otherSizeExtra" per page

const PRINT_DEFAULTS = { fontSize: 12, lineHeight: 1.5, margin: 'normal', scale: 'fit', customScale: 100, orientation: 'auto' };
const PRINT_KEYS = Object.keys(PRINT_DEFAULTS);

const round2 = (n) => Math.round(Number(n) * 100) / 100;

const kindOf = (mimeType = '', name = '') => {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType === 'text/plain' || /\.txt$/i.test(name)) return 'text';
  if (/\.docx$/i.test(name)) return 'docx';
  if (/\.doc$/i.test(name)) return 'doc';
  return 'file';
};

// ---------- page counting ----------

// Reads one file out of a .docx (zip) without extra dependencies
function readZipEntry(buf, wanted) {
  // find End Of Central Directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (name === wanted) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(start, start + compSize);
      if (method === 0) return data.toString('utf8');
      if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: 2 * 1024 * 1024 }).toString('utf8'); // zip-bomb guard
      return null;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

/**
 * Returns { totalPages, estimated }.
 *  PDF  -> exact count (pdf-lib)
 *  image -> 1
 *  .txt -> estimate (~90 chars x 50 lines per page at 12pt)
 *  .docx/.doc/.odt/.rtf -> exact count after LibreOffice -> PDF
 *  unreadable / no LibreOffice -> null (price confirmed at shop)
 */
async function countPages(buffer, mimeType, name) {
  const kind = kindOf(mimeType, name);
  try {
    if (kind === 'image') return { totalPages: 1, estimated: false };
    if (kind === 'pdf') {
      const doc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
      const n = doc.getPageCount();
      return n > 0 ? { totalPages: n, estimated: false } : { totalPages: null, estimated: false };
    }
    if (kind === 'text') {
      const lines = buffer.toString('utf8').split(/\r?\n/).reduce((s, l) => s + Math.max(1, Math.ceil(l.length / 90)), 0);
      return { totalPages: Math.max(1, Math.ceil(lines / 50)), estimated: true };
    }
    if (kind === 'docx' || kind === 'doc' || /\.(odt|rtf)$/i.test(name)) {
      // Bug #10: docProps/app.xml <Pages> is often stale (a 3 page file said 1 page).
      // Convert with LibreOffice and count the real PDF pages; if that is not possible -> price at shop.
      try {
        const { convertBuffer } = require('./wordToPdf');
        const ext = (/\.[a-z]+$/i.exec(name) || ['.docx'])[0].toLowerCase();
        const pdf = await convertBuffer(buffer, ext, Number(process.env.WORD_COUNT_TIMEOUT_MS) || 25000);
        const doc = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false });
        const n = doc.getPageCount();
        if (n > 0) return { totalPages: n, estimated: false };
      } catch {
        /* no LibreOffice / conversion failed -> unknown, shop confirms the price */
      }
      return { totalPages: null, estimated: false };
    }
  } catch {
    /* unreadable -> unknown */
  }
  return { totalPages: null, estimated: false };
}

/** "1-3,5" on a 4 page doc -> 4 (pages 1,2,3 + 5 is outside -> ignored). '' -> all. */
function pagesInRange(totalPages, pageRange) {
  if (!totalPages) return null;
  if (!pageRange) return totalPages;
  const set = new Set();
  String(pageRange).split(',').forEach((part) => {
    const [a, b] = part.split('-').map((x) => parseInt(String(x).trim(), 10));
    if (!a) return;
    const lo = Math.min(a, b || a); const hi = Math.max(a, b || a);
    for (let p = lo; p <= Math.min(hi, totalPages); p += 1) set.add(p);
  });
  return set.size;
}

// ---------- pricing ----------

function printRatesConfigured(pricing) {
  if (!pricing || !pricing.rates) return false;
  return RATE_SIZES.some((s) => RATE_KEYS.some((k) => Number(pricing.rates?.[s]?.[k]) > 0));
}

// ---------- services catalogue (lamination, binding, spiral, photo prints, passport photos, custom) ----------

const MAX_SERVICE_LINES = 20;

/** Services the shop offers right now (on + priced) */
/** multipart body field "services" (JSON string) -> array, never throws */
function parseServicesField(v) {
  try {
    const r = JSON.parse(v || '[]');
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
}

function activeServices(pricing) {
  return (pricing?.services || []).filter((s) => s && s.active !== false && s.key && Number(s.price) > 0);
}

function servicesConfigured(pricing) {
  return activeServices(pricing).length > 0;
}

/** Rate card has print rates OR at least one priced service */
function pricingConfigured(pricing) {
  return printRatesConfigured(pricing) || servicesConfigured(pricing);
}

/**
 * Customer / shopkeeper picks [{ key, qty }] -> job service lines with the shop's CURRENT rate.
 * allowInactive: the shopkeeper may add a service that is switched off for customers.
 */
function buildServices(raw, pricing, { allowInactive = false } = {}) {
  if (!Array.isArray(raw)) return [];
  const list = (pricing?.services || []).filter((s) => s && s.key && (allowInactive || (s.active !== false && Number(s.price) > 0)));
  const byKey = new Map(list.map((s) => [String(s.key), s]));
  const merged = new Map();
  raw.slice(0, MAX_SERVICE_LINES).forEach((r) => {
    const key = String(r?.key || '');
    const qty = Math.floor(Number(r?.qty));
    const svc = byKey.get(key);
    if (!svc || !(qty >= 1)) return;
    merged.set(key, Math.min(500, (merged.get(key) || 0) + qty));
  });
  return [...merged.entries()].map(([key, qty]) => {
    const s = byKey.get(key);
    const unitPrice = round2(Number(s.price) || 0);
    return { key, name: s.name, unit: s.unit || '', qty, unitPrice, price: round2(qty * unitPrice) };
  });
}

function rateKey(o) {
  return `${o.color === 'color' ? 'color' : 'bw'}${o.sides === 'double' ? 'Double' : 'Single'}`;
}

/** INR per printed page for these options */
function rateFor(pricing, o) {
  const key = rateKey(o);
  const a4 = Number(pricing.rates?.A4?.[key]) || 0;
  if (pricing.mode === 'perSize') {
    const size = RATE_SIZES.includes(o.paperSize) ? o.paperSize : 'A4'; // A5 uses the A4 rate
    const r = Number(pricing.rates?.[size]?.[key]) || 0;
    return r > 0 ? r : a4;
  }
  return a4 + (EXTRA_SIZES.includes(o.paperSize) ? Number(pricing.otherSizeExtra) || 0 : 0);
}

/**
 * Recomputes pages + price for every file of a job (mutates the files) and returns
 * { amount, partial }. amount = null when the shop has no rate card.
 */
function priceFiles(files, pricing, services = []) {
  const on = pricingConfigured(pricing);
  const printOn = printRatesConfigured(pricing);
  let amount = 0;
  let partial = false;
  files.forEach((f) => {
    const o = f.options || {};
    f.pages = pagesInRange(f.totalPages, o.pageRange);
    // 0 pages only happens for an estimated count (exact counts are refused by the routes): price at shop, never ₹0
    if (printOn && f.pages !== null && f.pages !== undefined && f.pages > 0) {
      f.price = round2(f.pages * (o.copies || 1) * rateFor(pricing, o));
      amount += f.price;
    } else {
      f.price = null;
      if (printOn) partial = true;
    }
  });
  // service lines keep the rate they were added with (a later rate change does not reprice old orders)
  const lines = services || [];
  lines.forEach((s) => {
    s.price = round2((Number(s.qty) || 0) * (Number(s.unitPrice) || 0));
    amount += s.price;
  });
  const anyPriced = on || lines.some((s) => s.price > 0);
  // print rate card empty but services priced: file prices are set at the shop
  if (anyPriced && !printOn && files.length) partial = true;
  return anyPriced ? { amount: round2(amount), partial } : { amount: null, partial: false };
}

/** Public part of the rate card the customer page needs for its live estimate */
function publicPricing(shop) {
  const p = shop.pricing || {};
  const configured = pricingConfigured(p);
  const upiReady = !!(p.acceptUpi && p.upiId);
  const pm = p.payMethods || {};
  const on = (v) => v !== false; // missing = on (old shops)
  const out = {
    showPrice: !!(p.showPrice && configured),
    acceptUpi: !!(upiReady && configured),
    paymentWhen: p.paymentWhen === 'after_print' ? 'after_print' : 'upload',
    showBill: on(p.showBill),
    payMethods: { upiApp: on(pm.upiApp), qr: on(pm.qr), shopQr: on(pm.shopQr), cash: on(pm.cash) },
    // Bug #1: app intent only for a business VPA with a saved MCC, personal UPI gets QR + copy only
    upiMerchant: !!(p.upiMerchant && /^\d{4}$/.test(p.upiMcc || '')),
  };
  // services the customer can add to the order (price only when the shop shows prices)
  out.services = activeServices(p).map((s) => ({ key: s.key, name: s.name, unit: s.unit || '', ...(out.showPrice ? { price: Number(s.price) } : {}) }));
  // shop turned every online method off -> treat as cash only
  if (!out.payMethods.upiApp && !out.payMethods.qr && !out.payMethods.shopQr) out.acceptUpi = false;
  if (out.showPrice) {
    out.printRates = printRatesConfigured(p); // false = only services priced, page price set at the shop
    out.mode = p.mode || 'simple';
    out.otherSizeExtra = Number(p.otherSizeExtra) || 0;
    out.rates = {};
    RATE_SIZES.forEach((s) => { out.rates[s] = {}; RATE_KEYS.forEach((k) => { out.rates[s][k] = Number(p.rates?.[s]?.[k]) || 0; }); });
  }
  return out;
}

// ---------- print formatting ----------

/** shop defaults + per-file override (nulls ignored) */
function effectivePrint(shopDefaults, override) {
  const base = { ...PRINT_DEFAULTS };
  PRINT_KEYS.forEach((k) => {
    if (shopDefaults && shopDefaults[k] !== undefined && shopDefaults[k] !== null) base[k] = shopDefaults[k];
  });
  PRINT_KEYS.forEach((k) => {
    if (override && override[k] !== undefined && override[k] !== null) base[k] = override[k];
  });
  return base;
}

// ---------- UPI ----------

function upiParams(shop, job) {
  const p = shop.pricing || {};
  const params = {
    pa: p.upiId,
    pn: (p.upiPayeeName || shop.name || '').slice(0, 50),
    am: Number(job.amount || 0).toFixed(2),
    cu: 'INR',
    tn: `Token${job.token}`,
    // Bug #1: unique transaction reference per order (alphanumeric, max 35)
    tr: `DP${String(job._id || '').slice(-12)}T${job.token}`.replace(/[^A-Za-z0-9]/g, '').slice(0, 35),
  };
  if (p.upiMerchant && /^\d{4}$/.test(p.upiMcc || '')) params.mc = p.upiMcc;
  return params;
}

function upiLink(params) {
  // keep "@" readable in the UPI id - some UPI apps do not decode %40
  const q = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, '@')}`).join('&');
  return `upi://pay?${q}`;
}

module.exports = {
  RATE_SIZES, RATE_KEYS, PRINT_DEFAULTS, PRINT_KEYS,
  kindOf, countPages, pagesInRange, pricingConfigured, printRatesConfigured, servicesConfigured, activeServices, buildServices, parseServicesField, MAX_SERVICE_LINES, rateFor, priceFiles, publicPricing, effectivePrint, upiParams, upiLink,
};

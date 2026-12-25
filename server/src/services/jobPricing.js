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
 *  .docx -> estimate from docProps/app.xml <Pages> (written by MS Word when saved)
 *  .doc / unreadable -> null (price confirmed at shop)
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
    if (kind === 'docx') {
      const xml = readZipEntry(buffer, 'docProps/app.xml');
      const m = xml && /<Pages>(\d+)<\/Pages>/.exec(xml);
      if (m && Number(m[1]) > 0) return { totalPages: Number(m[1]), estimated: true };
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

function pricingConfigured(pricing) {
  if (!pricing || !pricing.rates) return false;
  return RATE_SIZES.some((s) => RATE_KEYS.some((k) => Number(pricing.rates?.[s]?.[k]) > 0));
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
function priceFiles(files, pricing) {
  const on = pricingConfigured(pricing);
  let amount = 0;
  let partial = false;
  files.forEach((f) => {
    const o = f.options || {};
    f.pages = pagesInRange(f.totalPages, o.pageRange);
    if (on && f.pages !== null && f.pages !== undefined) {
      f.price = round2(f.pages * (o.copies || 1) * rateFor(pricing, o));
      amount += f.price;
    } else {
      f.price = null;
      if (on) partial = true;
    }
  });
  return on ? { amount: round2(amount), partial } : { amount: null, partial: false };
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
    upiMerchant: !!p.upiMerchant,
  };
  // shop turned every online method off -> treat as cash only
  if (!out.payMethods.upiApp && !out.payMethods.qr && !out.payMethods.shopQr) out.acceptUpi = false;
  if (out.showPrice) {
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
  return {
    pa: p.upiId,
    pn: (p.upiPayeeName || shop.name || '').slice(0, 50),
    am: Number(job.amount || 0).toFixed(2),
    cu: 'INR',
    tn: `Token${job.token}`,
  };
}

function upiLink(params) {
  // keep "@" readable in the UPI id - some UPI apps do not decode %40
  const q = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%40/g, '@')}`).join('&');
  return `upi://pay?${q}`;
}

module.exports = {
  RATE_SIZES, RATE_KEYS, PRINT_DEFAULTS, PRINT_KEYS,
  kindOf, countPages, pagesInRange, pricingConfigured, rateFor, priceFiles, publicPricing, effectivePrint, upiParams, upiLink,
};

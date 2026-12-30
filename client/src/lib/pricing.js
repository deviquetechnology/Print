/**
 * Customer-side price ESTIMATE (display only). The server recalculates every price;
 * this mirrors server/src/services/jobPricing.js.
 */
export const RATE_SIZES = ['A4', 'A3', 'Legal', 'Letter'];
export const RATE_KEYS = [['bwSingle', 'B&W Single'], ['bwDouble', 'B&W Double'], ['colorSingle', 'Colour Single'], ['colorDouble', 'Colour Double']];
const EXTRA_SIZES = ['A3', 'Legal', 'Letter'];

export function rateFor(pricing, o) {
  const key = `${o.color === 'color' ? 'color' : 'bw'}${o.sides === 'double' ? 'Double' : 'Single'}`;
  const a4 = Number(pricing?.rates?.A4?.[key]) || 0;
  if (pricing?.mode === 'perSize') {
    const size = RATE_SIZES.includes(o.paperSize) ? o.paperSize : 'A4';
    const r = Number(pricing.rates?.[size]?.[key]) || 0;
    return r > 0 ? r : a4;
  }
  return a4 + (EXTRA_SIZES.includes(o.paperSize) ? Number(pricing?.otherSizeExtra) || 0 : 0);
}

export function pagesInRange(total, range) {
  if (!total) return null;
  if (!range) return total;
  const set = new Set();
  String(range).split(',').forEach((part) => {
    const [a, b] = part.split('-').map((x) => parseInt(String(x).trim(), 10));
    if (!a) return;
    const lo = Math.min(a, b || a); const hi = Math.max(a, b || a);
    for (let p = lo; p <= Math.min(hi, total); p += 1) set.add(p);
  });
  return set.size;
}

/** { totalPages, estimated } for a File picked on the upload page */
export async function countFilePages(file) {
  try {
    if (file.type.startsWith('image/')) return { totalPages: 1, estimated: false };
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const { PDFDocument } = await import('pdf-lib');
      const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true, updateMetadata: false });
      const n = doc.getPageCount();
      return { totalPages: n || null, estimated: false };
    }
    if (file.type === 'text/plain' || /\.txt$/i.test(file.name)) {
      const text = await file.text();
      const lines = text.split(/\r?\n/).reduce((s, l) => s + Math.max(1, Math.ceil(l.length / 90)), 0);
      return { totalPages: Math.max(1, Math.ceil(lines / 50)), estimated: true };
    }
  } catch { /* unknown */ }
  return { totalPages: null, estimated: false }; // Word: server estimates .docx, else price at shop
}

export const round2 = (n) => Math.round(n * 100) / 100;

/** Ready-made services a shop can add to its rate card (shop sets its own rate) */
export const SERVICE_PRESETS = [
  { key: 'lamination', name: 'Lamination', unit: 'Per Sheet', price: 0, active: true },
  { key: 'binding', name: 'Binding', unit: 'Per Book', price: 0, active: true },
  { key: 'spiral', name: 'Spiral Binding', unit: 'Per Book', price: 0, active: true },
  { key: 'photo-print', name: 'Photo Print (4×6)', unit: 'Per Photo', price: 0, active: true },
  { key: 'passport-photo', name: 'Passport Photos', unit: 'Set Of 8', price: 0, active: true },
];

/** Estimate of the chosen services: [{ key, qty }] x shop services (with price) */
export function servicesTotal(picked, services) {
  const by = new Map((services || []).map((s) => [s.key, s]));
  return round2((picked || []).reduce((sum, p) => sum + (Number(by.get(p.key)?.price) || 0) * (p.qty || 0), 0));
}

/** UPI app buttons, all built from the same params the server sent */
export function upiApps(upi) {
  const q = ['pa', 'pn', 'mc', 'tr', 'am', 'cu', 'tn'].filter((k) => upi[k]).map((k) => `${k}=${encodeURIComponent(upi[k] ?? '').replace(/%40/g, '@')}`).join('&');
  // Only the standard upi:// intent. App-specific schemes (tez://, phonepe://, paytmmp://) are
  // deprecated and are the ones most often blocked as "risky" by the banks.
  return [{ id: 'any', label: 'Pay With UPI App', href: `upi://pay?${q}`, primary: true }];
}

export const PAYMENT_LABELS = {
  none: 'No Payment',
  unpaid: 'Unpaid',
  claimed: 'Customer Says Paid',
  verified: 'Paid · Verified',
  at_shop: 'Pay At Shop',
};

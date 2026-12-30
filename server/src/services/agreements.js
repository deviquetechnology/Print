const { Agreement, AgreementAcceptance, Setting } = require('../models');
const { HttpError } = require('../utils/http');

const DEFAULTS = [
  {
    slug: 'terms-of-service',
    title: 'Terms of Service',
    sortOrder: 1,
    content: 'By using Devique Print, you agree to use the service lawfully and to provide accurate account and shop information. '
      + 'You are responsible for the documents your customers upload to your shop and for printing them only with their permission. '
      + 'Subscriptions are prepaid and are not refundable once activated. Devique Technology may suspend shops that misuse the service.',
  },
  {
    slug: 'privacy-and-data-protection',
    title: 'Privacy & Data Protection Notice',
    sortOrder: 2,
    content: 'Devique Print processes account, shop, customer and print job information to provide, protect and improve the service. '
      + 'Customer files are deleted automatically after the time chosen at upload (1 to 24 hours). '
      + 'Shop owners are responsible for handling customer documents and personal data with care and must not copy or share them.',
  },
  {
    slug: 'security-and-acceptable-use',
    title: 'Security & Acceptable Use Policy',
    sortOrder: 3,
    content: 'Keep your login private, use a strong password and report suspicious access. '
      + 'Do not probe, overload, reverse engineer or scrape the service, upload malware, or access another person\'s data without permission.',
  },
];

/** Creates the 3 default agreements once (first start). Deleting them later does not bring them back. */
async function seedDefaultAgreements() {
  if (await Setting.exists({ key: 'agreements-seeded' })) return;
  if ((await Agreement.countDocuments()) === 0) await Agreement.insertMany(DEFAULTS);
  await Setting.updateOne({ key: 'agreements-seeded' }, { $setOnInsert: { key: 'agreements-seeded' } }, { upsert: true });
}

const publicView = (a) => ({ id: a._id, slug: a.slug, title: a.title, content: a.content, version: a.version, required: a.required, publishedAt: a.publishedAt });

async function activeAgreements() {
  await seedDefaultAgreements();
  return Agreement.find({ active: true }).sort({ sortOrder: 1, createdAt: 1 }).lean();
}

/**
 * accepted = [{ id, version }] from the form. Throws unless every active REQUIRED agreement
 * is accepted at its CURRENT version. Returns the list to store.
 */
async function checkAccepted(accepted) {
  const list = Array.isArray(accepted) ? accepted : [];
  const active = await activeAgreements();
  const missing = active.filter((a) => a.required && !list.some((x) => String(x.id) === String(a._id) && Number(x.version) === a.version));
  if (missing.length) {
    throw new HttpError(400, `Please Accept The ${missing.map((m) => m.title).join(', ')} To Continue`, 'AGREEMENT_REQUIRED');
  }
  return active
    .filter((a) => list.some((x) => String(x.id) === String(a._id) && Number(x.version) === a.version))
    .map((a) => ({ id: a._id, version: a.version }));
}

async function recordAcceptance(userId, accepted, meta = {}) {
  if (!accepted?.length) return;
  const docs = await Agreement.find({ _id: { $in: accepted.map((a) => a.id) } }).lean();
  const ops = accepted.map((a) => {
    const doc = docs.find((d) => String(d._id) === String(a.id));
    if (!doc) return null;
    return {
      updateOne: {
        filter: { user: userId, agreement: doc._id, version: a.version },
        update: { $setOnInsert: { user: userId, agreement: doc._id, slug: doc.slug, title: doc.title, version: a.version, ip: meta.ip || '', userAgent: meta.userAgent || '', acceptedAt: new Date() } },
        upsert: true,
      },
    };
  }).filter(Boolean);
  if (ops.length) await AgreementAcceptance.bulkWrite(ops, { ordered: false });
}

/** Active required agreements this user has NOT accepted at the current version (new version published). */
async function pendingFor(userId) {
  const active = (await activeAgreements()).filter((a) => a.required);
  if (!active.length) return [];
  const done = await AgreementAcceptance.find({ user: userId, agreement: { $in: active.map((a) => a._id) } }).select('agreement version').lean();
  return active.filter((a) => !done.some((d) => String(d.agreement) === String(a._id) && d.version === a.version));
}

module.exports = { seedDefaultAgreements, activeAgreements, checkAccepted, recordAcceptance, pendingFor, publicView };

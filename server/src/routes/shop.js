const express = require('express');
const QRCode = require('qrcode');
const S = require('./schemas');
const { validate } = require('../utils/validate');
const { asyncHandler, HttpError } = require('../utils/http');
const { istDateString } = require('../utils/time');
const { requireAuth, requireRole, loadShop, requireNotSuspended, requireActiveSubscription } = require('../middleware/auth');
const { Job } = require('../models');
const storage = require('../services/storage');
const { deleteJobFiles } = require('../services/cleanup');
const { publicShop } = require('./auth');
const { env } = require('../config/env');

const router = express.Router();
router.use(requireAuth, requireRole('shopkeeper'), loadShop);

router.get('/me', asyncHandler(async (req, res) => {
  await req.shop.populate('currentPlan', 'name durationDays');
  res.json({ user: req.user, shop: publicShop(req.shop) });
}));

router.put('/profile', requireNotSuspended, validate(S.shopProfile), asyncHandler(async (req, res) => {
  Object.assign(req.shop, req.body);
  await req.shop.save();
  res.json({ shop: publicShop(req.shop) });
}));

router.get('/qr', requireNotSuspended, asyncHandler(async (req, res) => {
  const url = `${env.publicWebUrl}/s/${req.shop.slug}`;
  const opts = { errorCorrectionLevel: 'H', margin: 2, width: 1024, color: { dark: '#0B3D91', light: '#FFFFFF' } };
  const dataUrl = await QRCode.toDataURL(url, opts);
  const svg = await QRCode.toString(url, { ...opts, type: 'svg' });
  res.json({ url, dataUrl, svg, shopName: req.shop.name });
}));

// ---- everything below needs an active subscription ----
router.use(requireNotSuspended, requireActiveSubscription);

const jobView = (j) => {
  const o = j.toJSON ? j.toJSON() : j;
  delete o.accessKey;
  delete o.purgeAt;
  o.downloadable = !o.filesDeleted && new Date(o.expiresAt) > new Date() && !['expired', 'deleted'].includes(o.status);
  if (!o.downloadable && o.status !== 'deleted' && o.status !== 'expired' && new Date(o.expiresAt) <= new Date()) o.status = 'expired';
  o.files = (o.files || []).map((f) => ({
    _id: f._id, originalName: f.originalName, mimeType: f.mimeType, size: f.size, format: f.format, options: f.options,
  }));
  return o;
};

router.get('/stats', asyncHandler(async (req, res) => {
  const today = istDateString();
  const [todayCount, pending] = await Promise.all([
    Job.countDocuments({ shop: req.shop._id, tokenDate: today }),
    Job.countDocuments({ shop: req.shop._id, status: 'pending', expiresAt: { $gt: new Date() } }),
  ]);
  res.json({ today: todayCount, pending });
}));

router.get('/jobs', asyncHandler(async (req, res) => {
  const filter = { shop: req.shop._id, status: { $ne: 'deleted' } };
  const view = String(req.query.view || 'active');
  const now = new Date();
  if (view === 'active') {
    filter.status = { $in: ['pending', 'printed'] };
    filter.expiresAt = { $gt: now };
  } else if (['pending', 'printed', 'done'].includes(view)) {
    filter.status = view;
    filter.expiresAt = { $gt: now };
  } else if (view === 'expired') {
    filter.$or = [{ status: 'expired' }, { expiresAt: { $lte: now } }];
  }
  if (req.query.since) {
    const d = new Date(String(req.query.since));
    if (!Number.isNaN(d.getTime())) filter.createdAt = { $gt: d };
  }
  const limit = Math.min(200, Number(req.query.limit) || 100);
  const jobs = await Job.find(filter).sort({ createdAt: -1 }).limit(limit);
  res.json({ jobs: jobs.map(jobView), serverTime: now });
}));

async function getJob(req) {
  const job = await Job.findOne({ _id: req.params.id, shop: req.shop._id });
  if (!job || job.status === 'deleted') throw new HttpError(404, 'Job Not Found', 'NOT_FOUND');
  return job;
}

router.get('/jobs/:id', asyncHandler(async (req, res) => {
  res.json({ job: jobView(await getJob(req)) });
}));

router.patch('/jobs/:id/status', validate(S.z.object({ status: S.z.enum(['pending', 'printed', 'done']) })), asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.isDownloadable() && req.body.status !== 'done') throw new HttpError(410, 'Job Has Expired', 'EXPIRED');
  job.status = req.body.status;
  if (job.status === 'printed') job.printedAt = new Date();
  if (job.status === 'done') job.doneAt = new Date();
  await job.save();
  res.json({ job: jobView(job) });
}));

router.delete('/jobs/:id', asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.filesDeleted) {
    const ok = await deleteJobFiles(job);
    job.filesDeleted = ok; // if not ok, cron retries (status deleted keeps it hidden + undownloadable)
  }
  job.status = 'deleted';
  await job.save();
  res.json({ ok: true });
}));

// Streams the private file. Expired files can never be downloaded.
router.get('/jobs/:id/files/:fileId', asyncHandler(async (req, res) => {
  const job = await getJob(req);
  if (!job.isDownloadable()) throw new HttpError(410, 'File Has Expired And Was Deleted', 'EXPIRED');
  const file = job.files.id(req.params.fileId);
  if (!file) throw new HttpError(404, 'File Not Found', 'NOT_FOUND');
  const stream = await storage.download(file);
  const disposition = req.query.download ? 'attachment' : 'inline';
  const safeName = file.originalName.replace(/[^\w.\- ()]/g, '_');
  res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  stream.on('error', (e) => { console.error('[download]', e.message); res.destroy(e); });
  stream.pipe(res);
}));

module.exports = router;

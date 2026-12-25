const cron = require('node-cron');
const { env } = require('../config/env');
const { Job, Payment } = require('../models');
const storage = require('./storage');
const { getRedis, redisReady } = require('../config/redis');

async function deleteJobFiles(job) {
  let ok = true;
  const list = [...job.files];
  if (job.payment?.screenshot?.publicId) list.push(job.payment.screenshot); // customer payment screenshot too
  for (const f of list) {
    if (!f.storageProvider || f.storageProvider === 'cloudinary') {
      console.warn('[cleanup] skipped legacy Cloudinary file; Cloudinary support is disabled');
      continue;
    }
    try {
      await storage.destroy(f);
    } catch (e) {
      ok = false;
      console.error('[cleanup] could not delete file', f.publicId, e.message);
    }
  }
  return ok;
}

/** Deletes files of expired jobs from storage and marks the jobs expired. */
async function cleanupExpiredJobs({ batch = 200 } = {}) {
  const now = new Date();
  const jobs = await Job.find({ expiresAt: { $lte: now }, filesDeleted: false }).limit(batch);
  let cleaned = 0;
  for (const job of jobs) {
    const ok = await deleteJobFiles(job);
    if (!ok) continue; // retry next run
    await Job.updateOne(
      { _id: job._id },
      { $set: { filesDeleted: true, ...(job.status === 'deleted' ? {} : { status: 'expired' }) } }
    );
    cleaned += 1;
  }
  // Razorpay orders never paid within 24h -> failed
  await Payment.updateMany(
    { method: 'razorpay', status: 'created', createdAt: { $lt: new Date(now - 86400000) } },
    { $set: { status: 'failed' } }
  );
  return { checked: jobs.length, cleaned };
}

// With 2+ instances only ONE runs each cleanup (Redis lock). No Redis = single instance, always run.
async function runLocked(fn) {
  if (!redisReady()) return fn();
  const ok = await getRedis().set('lock:cleanup', String(process.pid), 'PX', 4 * 60 * 1000, 'NX').catch(() => 'OK');
  if (ok !== 'OK') return { checked: 0, cleaned: 0, skipped: true };
  try { return await fn(); } finally { await getRedis().del('lock:cleanup').catch(() => {}); }
}

let task = null;
function startCleanupCron() {
  if (task) return task;
  task = cron.schedule(env.cleanupCron, () => {
    runLocked(() => cleanupExpiredJobs())
      .then((r) => r.checked && console.log(`[cleanup] expired jobs cleaned: ${r.cleaned}/${r.checked}`))
      .catch((e) => console.error('[cleanup] failed', e));
  });
  // run once at boot too
  runLocked(() => cleanupExpiredJobs()).catch((e) => console.error('[cleanup] boot run failed', e.message));
  return task;
}

function stopCleanupCron() { if (task) task.stop(); task = null; }

module.exports = { stopCleanupCron, cleanupExpiredJobs, deleteJobFiles, startCleanupCron };

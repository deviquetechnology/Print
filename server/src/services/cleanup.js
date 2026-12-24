const cron = require('node-cron');
const { env } = require('../config/env');
const { Job, Payment } = require('../models');
const storage = require('./storage');

async function deleteJobFiles(job) {
  let ok = true;
  const list = [...job.files];
  if (job.payment?.screenshot?.publicId) list.push(job.payment.screenshot); // customer payment screenshot too
  for (const f of list) {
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

let task = null;
function startCleanupCron() {
  if (task) return task;
  task = cron.schedule(env.cleanupCron, () => {
    cleanupExpiredJobs()
      .then((r) => r.checked && console.log(`[cleanup] expired jobs cleaned: ${r.cleaned}/${r.checked}`))
      .catch((e) => console.error('[cleanup] failed', e));
  });
  // run once at boot too
  cleanupExpiredJobs().catch((e) => console.error('[cleanup] boot run failed', e.message));
  return task;
}

module.exports = { cleanupExpiredJobs, deleteJobFiles, startCleanupCron };

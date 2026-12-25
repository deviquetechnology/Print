/**
 * Web Push: notification arrives even when the tab is in the background, the browser is
 * minimised or the phone is locked (Socket.IO only works while the page is alive).
 * Off when VAPID keys are not set. Never throws: push is best-effort, sockets + polling stay.
 */
const webpush = require('web-push');
const { env } = require('../config/env');
const { PushSub } = require('../models');

const enabled = () => !!(env.vapid.publicKey && env.vapid.privateKey);
let configured = false;
function setup() {
  if (configured || !enabled()) return;
  webpush.setVapidDetails(env.vapid.subject, env.vapid.publicKey, env.vapid.privateKey);
  configured = true;
}

async function save({ subscription, shop = null, job = null, days }) {
  const sub = subscription || {};
  if (!enabled() || !sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) return false;
  if (!/^https:\/\//.test(sub.endpoint)) return false;
  await PushSub.updateOne(
    { endpoint: sub.endpoint, shop, job },
    { $set: { keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, expireAt: new Date(Date.now() + days * 864e5) } },
    { upsert: true }
  );
  return true;
}

async function sendTo(filter, payload) {
  if (!enabled()) return;
  setup();
  const subs = await PushSub.find(filter).limit(50).lean();
  const body = JSON.stringify(payload);
  await Promise.allSettled(subs.map((s) =>
    webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, { TTL: 3600, urgency: 'high', timeout: 10000 })
      .catch((e) => {
        if (e.statusCode === 404 || e.statusCode === 410) return PushSub.deleteOne({ _id: s._id }); // phone unsubscribed
        console.error('[push]', e.statusCode || '', e.message);
        return null;
      })));
}

const pushToShop = (shopId, payload) => sendTo({ shop: shopId, job: null }, payload).catch((e) => console.error('[push]', e.message));
const pushToJob = (jobId, payload) => sendTo({ job: jobId }, payload).catch((e) => console.error('[push]', e.message));

module.exports = { enabled, save, pushToShop, pushToJob, publicKey: () => env.vapid.publicKey };

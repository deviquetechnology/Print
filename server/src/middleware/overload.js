/**
 * Load shedding. When this instance is overloaded (event loop lag > MAX_EVENT_LOOP_LAG_MS),
 * new requests get a fast 503 + Retry-After instead of everyone waiting 30s and timing out.
 * The client already retries GETs on 503, and uploads use an Idempotency-Key, so a retry is safe.
 */
const { monitorEventLoopDelay } = require('perf_hooks');
const { env } = require('../config/env');

const h = monitorEventLoopDelay({ resolution: 20 });
h.enable();
let lagMs = 0;
setInterval(() => {
  lagMs = h.percentile(99) / 1e6;
  h.reset();
}, 1000).unref();

const currentLag = () => Math.round(lagMs);

function shedLoad(req, res, next) {
  if (!env.maxEventLoopLagMs || env.isTest) return next();
  if (lagMs > env.maxEventLoopLagMs) {
    res.set('Retry-After', '3');
    return res.status(503).json({ error: 'Server Busy. Retrying…', code: 'OVERLOADED' });
  }
  return next();
}

module.exports = { shedLoad, currentLag };

/**
 * Circuit breaker + timeout + retry for outside services (ImageKit, Razorpay).
 *
 * CLOSED   : calls go through. If >= 50% of calls fail (min 5 calls in 30s) -> OPEN
 * OPEN     : calls fail at once for 30s (no waiting 60s on a dead service, no pile-up of
 *            hanging requests that would eat all RAM / sockets) -> then HALF-OPEN
 * HALF-OPEN: one trial call. Success -> CLOSED, failure -> OPEN again
 */
const CircuitBreaker = require('opossum');
const { env } = require('../config/env');

const breakers = new Map();

function breakerFor(name, opts = {}) {
  if (breakers.has(name)) return breakers.get(name);
  const b = new CircuitBreaker((fn) => fn(), {
    timeout: opts.timeout ?? env.externalTimeoutMs,
    errorThresholdPercentage: 50,
    volumeThreshold: 5,
    rollingCountTimeout: 30000,
    resetTimeout: 30000,
    // 4xx = our fault (bad file, not found) -> does not count as the service being down
    errorFilter: (e) => !!(e && (e.status === 404 || e.status === 400 || e.http_code === 400 || e.http_code === 404)),
    ...opts,
  });
  b.on('open', () => console.error(`[breaker] ${name} OPEN (service failing, fast-fail for 30s)`));
  b.on('halfOpen', () => console.warn(`[breaker] ${name} HALF-OPEN (testing)`));
  b.on('close', () => console.log(`[breaker] ${name} CLOSED (healthy)`));
  breakers.set(name, b);
  return b;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run fn through the named breaker, retrying transient failures with backoff + jitter */
async function callExternal(name, fn, { retries = 1, ...opts } = {}) {
  const b = breakerFor(name, opts);
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await b.fire(fn);
    } catch (e) {
      lastErr = e;
      const clientErr = e && (e.status === 400 || e.status === 404 || e.http_code === 400 || e.http_code === 404);
      if (b.opened || clientErr || attempt === retries) break;
      // eslint-disable-next-line no-await-in-loop
      await sleep(300 * 2 ** attempt + Math.random() * 200);
    }
  }
  if (b.opened && lastErr && !lastErr.status) lastErr.status = 503;
  throw lastErr;
}

const isOpen = (name) => !!breakers.get(name)?.opened;

function breakerStats() {
  const out = {};
  for (const [name, b] of breakers) out[name] = b.opened ? 'open' : b.halfOpen ? 'half-open' : 'closed';
  return out;
}

module.exports = { callExternal, isOpen, breakerStats };

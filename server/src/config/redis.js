/**
 * Optional shared Redis (Render Key Value / Upstash / any redis:// URL).
 * REDIS_URL set   -> rate limits, captcha one-time check, Socket.IO rooms and the cleanup
 *                    cron are shared across ALL API instances (needed to run 2+ instances).
 * REDIS_URL empty -> everything falls back to in-memory (fine for ONE instance only).
 * Redis down at runtime never takes the API down: callers fall back / fail open.
 */
const Redis = require('ioredis');
const { env } = require('./env');

let client = null;

function getRedis() {
  if (!env.redisUrl) return null;
  if (client) return client;
  client = new Redis(env.redisUrl, {
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false, // fail fast instead of piling commands up while Redis is down
    connectTimeout: 5000,
    retryStrategy: (times) => Math.min(times * 500, 5000), // keep reconnecting forever
    lazyConnect: false,
  });
  client.on('error', (e) => console.error('[redis]', e.message));
  client.on('ready', () => console.log('[redis] connected'));
  return client;
}

const redisReady = () => !!client && client.status === 'ready';

async function closeRedis() {
  if (client) await client.quit().catch(() => client.disconnect());
}

module.exports = { getRedis, redisReady, closeRedis };

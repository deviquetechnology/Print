const { env, assertEnv } = require('./config/env');
const { connectDB } = require('./config/db');
const mongoose = require('mongoose');
const { createApp, shuttingDown } = require('./app');
const { getRedis, closeRedis } = require('./config/redis');
const { closePagePool } = require('./services/pagePool');
const { startCleanupCron, stopCleanupCron } = require('./services/cleanup');
const models = require('./models');
const { initRealtime, closeRealtime } = require('./services/realtime');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connectDBWithRetry() {
  let delay = 1000;
  for (;;) {
    try {
      await connectDB(env.mongoUri, { poolSize: env.mongoPoolSize });
      return;
    } catch (e) {
      if (!/\b(ETIMEOUT|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH)\b/i.test(e.message || '')) throw e;
      console.error(`[db] MongoDB connection failed: ${e.message}. Retrying in ${delay / 1000}s.`);
      await sleep(delay);
      delay = Math.min(delay * 2, 30000);
    }
  }
}

async function main() {
  assertEnv();
  await connectDBWithRetry();
  getRedis(); // connects when REDIS_URL is set
  // TTL + unique + query indexes for every model (autoIndex alone is not reliable in production)
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  console.log('[db] connected');
  // shop health: fill lastJobAt for shops from before this feature (runs in background, never blocks boot)
  require('./services/shopHealth').backfillShopActivity()
    .then((n) => n && console.log(`[health] last activity filled for ${n} shops`))
    .catch((e) => console.error('[health] backfill failed', e.message));
  // earnings report: copy jobs still stored into the report ledger (background, idempotent)
  require('./services/earnings').backfillEarnings()
    .then((n) => n && console.log(`[earnings] report lines filled for ${n} jobs`))
    .catch((e) => console.error('[earnings] backfill failed', e.message));
  const app = createApp();
  const server = app.listen(env.port, () => console.log(`[api] Devique Print API running on :${env.port} (storage: ${env.storageDriver})`));
  // Slow mobile uploads of several files can take minutes: do not cut them at Node's 5 min default
  server.requestTimeout = 15 * 60 * 1000;
  server.headersTimeout = 65 * 1000;
  server.keepAliveTimeout = 61 * 1000; // > Render/Cloudflare idle timeout, avoids random 502s
  initRealtime(server); // live notifications: new job -> shop, printed / done -> customer
  startCleanupCron();

  // Graceful shutdown (deploy / scale down): stop new work, finish in-flight uploads, close pools
  let closing = false;
  const shutdown = async (sig) => {
    if (closing) return;
    closing = true;
    shuttingDown.value = true; // /api/health/ready -> 503, LB stops routing here
    console.log(`[api] ${sig} received, draining`);
    setTimeout(() => process.exit(1), 25000).unref();
    stopCleanupCron();
    await closeRealtime().catch(() => {});
    await new Promise((r) => server.close(() => r()));
    await Promise.allSettled([mongoose.connection.close(), closeRedis(), closePagePool()]);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
process.on('uncaughtException', (e) => { console.error('[uncaughtException]', e); process.exit(1); });

main().catch((e) => {
  console.error('[fatal]', e.message);
  process.exit(1);
});

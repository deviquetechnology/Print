const { env, assertEnv } = require('./config/env');
const { connectDB } = require('./config/db');
const { createApp } = require('./app');
const { startCleanupCron } = require('./services/cleanup');
const models = require('./models');
const { initRealtime } = require('./services/realtime');

async function main() {
  assertEnv();
  await connectDB(env.mongoUri);
  // TTL + unique + query indexes for every model (autoIndex alone is not reliable in production)
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  console.log('[db] connected');
  const app = createApp();
  const server = app.listen(env.port, () => console.log(`[api] Devique Print API running on :${env.port} (storage: ${env.storageDriver})`));
  // Slow mobile uploads of several files can take minutes: do not cut them at Node's 5 min default
  server.requestTimeout = 15 * 60 * 1000;
  server.headersTimeout = 65 * 1000;
  server.keepAliveTimeout = 61 * 1000; // > Render/Cloudflare idle timeout, avoids random 502s
  initRealtime(server); // live notifications: new job -> shop, printed / done -> customer
  startCleanupCron();

  const shutdown = (sig) => {
    console.log(`[api] ${sig} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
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

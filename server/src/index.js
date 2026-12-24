const { env, assertEnv } = require('./config/env');
const { connectDB } = require('./config/db');
const { createApp } = require('./app');
const { startCleanupCron } = require('./services/cleanup');
const { Job, Payment, Counter } = require('./models');

async function main() {
  assertEnv();
  await connectDB(env.mongoUri);
  await Promise.all([Job.syncIndexes(), Payment.syncIndexes(), Counter.syncIndexes()]); // TTL + unique indexes
  console.log('[db] connected');
  const app = createApp();
  const server = app.listen(env.port, () => console.log(`[api] Devique Print API running on :${env.port} (storage: ${env.storageDriver})`));
  startCleanupCron();

  const shutdown = (sig) => {
    console.log(`[api] ${sig} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  console.error('[fatal]', e.message);
  process.exit(1);
});

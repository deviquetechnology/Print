/**
 * Burst test: 10 shops x 100 customers hit the API at the SAME moment (1000 requests).
 *   MONGOMS_DISTRO=ubuntu-22.04 MONGOMS_VERSION=7.0.14 node scripts/burst-test.js
 * Real rate limits on, each shop's customers come from their own shop Wi-Fi IP.
 */
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_TEST = '1';
process.env.JWT_SECRET = 'burst_test_secret_which_is_long_enough_1234';
process.env.STORAGE_DRIVER = 'memory';
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

(async () => {
  const mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri();
  const { connectDB } = require('../src/config/db');
  await connectDB(process.env.MONGODB_URI, { poolSize: 30 });
  const models = require('../src/models');
  await Promise.all(Object.values(models).map((m) => m.syncIndexes()));
  const { createApp } = require('../src/app');
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const { Shop, User } = models;
  const slugs = [];
  for (let i = 1; i <= 10; i += 1) {
    const u = await User.create({ name: 'o', email: `o${i}@t.in`, role: 'shopkeeper', passwordHash: 'x' });
    const s = await Shop.create({ name: `Shop ${i}`, slug: `shop-${i}`, owner: u._id, subscriptionEndsAt: new Date(Date.now() + 864e5) });
    slugs.push(s.slug);
  }
  const reqs = [];
  const t0 = Date.now();
  slugs.forEach((slug, si) => {
    for (let c = 0; c < 100; c += 1) {
      reqs.push(fetch(`${base}/public/shops/${slug}`, { headers: { 'X-Forwarded-For': `10.0.${si}.1` } })
        .then((r) => r.status).catch(() => 0));
    }
  });
  const st = await Promise.all(reqs);
  const ms = Date.now() - t0;
  const count = st.reduce((m, s) => ({ ...m, [s]: (m[s] || 0) + 1 }), {});
  console.log(`1000 concurrent requests in ${ms} ms ->`, count);
  const ok = (count[200] || 0) === 1000;
  console.log(ok ? 'PASS  all 1000 answered 200' : 'FAIL');
  server.close(); await mongoose.disconnect(); await mongo.stop();
  process.exit(ok ? 0 : 1);
})();

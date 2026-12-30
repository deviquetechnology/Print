const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const compression = require('compression');
const { env } = require('./config/env');
const { apiLimiter, clientIp } = require('./middleware/rateLimit');
const { errorHandler, notFound } = require('./middleware/error');
const mongoose = require('mongoose');
const { shedLoad, currentLag } = require('./middleware/overload');
const { redisReady } = require('./config/redis');
const { breakerStats } = require('./services/resilience');

const shuttingDown = { value: false };

function createApp() {
  const app = express();
  app.set('trust proxy', env.trustProxy); // Render: Cloudflare + Render LB in front (TRUST_PROXY, default 3)
  app.disable('x-powered-by');

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin(origin, cb) {
        // no origin = curl / server-to-server / Razorpay webhook
        if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: false,
      exposedHeaders: ['Content-Disposition', 'Retry-After', 'RateLimit', 'RateLimit-Policy'],
      maxAge: 600,
    })
  );
  // gzip JSON / text responses (job lists shrink ~8x on slow mobile data). Files that are already
  // compressed (PDF, images) are skipped by the default filter; tiny bodies are left as they are.
  app.use(compression({
    threshold: 1024,
    filter: (req, res) => (req.headers['x-no-compression'] ? false : compression.filter(req, res)),
  }));
  // never write the customer access key (?key=) into logs
  morgan.token('url', (req) => String(req.originalUrl || req.url).replace(/([?&]key=)[^&]*/gi, '$1***'));
  if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'));

  // Webhook needs the RAW body for signature check -> mount before express.json
  app.use('/api/webhooks', require('./routes/webhook'));

  app.use(express.json({ limit: '100kb' }));
  // health is mounted before the limiter so wake-up pings are never rate limited
  app.get('/api/health', (req, res) => res.json({ ok: true, service: 'devique-print', time: new Date().toISOString() }));
  // readiness: the load balancer stops sending traffic to an instance whose DB link is down
  app.get('/api/health/ready', (req, res) => {
    const db = mongoose.connection.readyState === 1;
    res.status(db && !shuttingDown.value ? 200 : 503).json({
      ok: db && !shuttingDown.value, db, redis: env.redisUrl ? redisReady() : 'not-used', eventLoopLagMs: currentLag(), breakers: breakerStats(),
    });
  });
  app.use('/api', shedLoad);
  app.use('/api', apiLimiter);
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/public', require('./routes/public'));
  app.use('/api/shop/support', require('./routes/shopSupport'));
  app.use('/api/shop', require('./routes/shop'));
  app.use('/api/billing', require('./routes/billing'));
  app.use('/api/admin/support', require('./routes/adminSupport'));
  app.use('/api/admin/sessions', require('./routes/adminSessions'));
  app.use('/api/admin/health', require('./routes/adminHealth'));
  app.use('/api/admin', require('./routes/admin'));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp, shuttingDown };

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const { env } = require('./config/env');
const { apiLimiter } = require('./middleware/rateLimit');
const { errorHandler, notFound } = require('./middleware/error');

function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Render / Railway sit behind a proxy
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
      exposedHeaders: ['Content-Disposition'],
    })
  );
  if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'));

  // Webhook needs the RAW body for signature check -> mount before express.json
  app.use('/api/webhooks', require('./routes/webhook'));

  app.use(express.json({ limit: '100kb' }));
  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'devique-print', time: new Date().toISOString() }));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/public', require('./routes/public'));
  app.use('/api/shop', require('./routes/shop'));
  app.use('/api/billing', require('./routes/billing'));
  app.use('/api/admin', require('./routes/admin'));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };

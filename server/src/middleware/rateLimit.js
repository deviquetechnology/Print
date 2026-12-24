const rateLimit = require('express-rate-limit');
const { env } = require('../config/env');

const make = (windowMin, max, message) =>
  rateLimit({
    windowMs: windowMin * 60 * 1000,
    limit: env.isTest ? 10000 : max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: message, code: 'RATE_LIMITED' },
  });

module.exports = {
  authLimiter: make(15, 30, 'Too Many Login Attempts. Please Try After 15 Minutes.'),
  uploadLimiter: make(15, 40, 'Too Many Uploads. Please Try After Some Time.'),
  paymentLimiter: make(15, 30, 'Too Many Payment Requests. Please Try After Some Time.'),
  apiLimiter: make(1, 300, 'Too Many Requests.'),
};

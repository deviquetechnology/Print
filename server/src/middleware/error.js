const multer = require('multer');
const { env } = require('../config/env');

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let status = err.status || 500;
  let message = err.message || 'Something Went Wrong';
  let code = err.code || 'SERVER_ERROR';

  if (err instanceof multer.MulterError) {
    status = 400;
    code = err.code;
    if (err.code === 'LIMIT_FILE_SIZE') message = `File Too Large. Max ${env.maxFileMb} MB Per File.`;
    else if (err.code === 'LIMIT_FILE_COUNT') message = `Too Many Files. Max ${env.maxFilesPerJob} Files.`;
  } else if (err.name === 'CastError') {
    status = 400; code = 'BAD_ID'; message = 'Invalid Id';
  } else if (err.code === 11000) {
    status = 409; code = 'DUPLICATE'; message = `Already Exists: ${Object.keys(err.keyPattern || {}).join(', ')}`;
  } else if (err.name === 'ValidationError') {
    status = 400; code = 'VALIDATION_ERROR';
  } else if (err.type === 'entity.parse.failed') {
    status = 400; code = 'BAD_JSON'; message = 'Invalid JSON';
  }

  if (status >= 500) {
    console.error('[error]', req.method, req.originalUrl, err);
    if (env.isProd) message = 'Something Went Wrong';
  }
  res.status(status).json({ error: message, code });
}

function notFound(req, res) {
  res.status(404).json({ error: 'Route Not Found', code: 'NOT_FOUND' });
}

module.exports = { errorHandler, notFound };

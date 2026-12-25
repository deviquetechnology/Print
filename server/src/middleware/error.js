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
    status = 409; code = 'DUPLICATE'; message = 'Already Exists';
  } else if (err.name === 'ValidationError') {
    status = 400; code = 'VALIDATION_ERROR';
  } else if (err.type === 'request.aborted' || err.message === 'Request aborted' || err.code === 'ECONNRESET') {
    status = 400; code = 'ABORTED'; message = 'Upload Interrupted. Please Try Again.';
  } else if (err.type === 'entity.too.large') {
    status = 413; code = 'TOO_LARGE'; message = 'Request Too Large';
  } else if (err.type === 'entity.parse.failed') {
    status = 400; code = 'BAD_JSON'; message = 'Invalid JSON';
  }

  if (status >= 500) {
    console.error('[error]', req.method, req.originalUrl, err);
    if (env.isProd) message = 'Something Went Wrong';
  }
  if (res.headersSent) return res.destroy();
  if (status === 503 || status === 429) res.set('Retry-After', '5');
  res.status(status).json({ error: message, code });
}

function notFound(req, res) {
  res.status(404).json({ error: 'Route Not Found', code: 'NOT_FOUND' });
}

module.exports = { errorHandler, notFound };

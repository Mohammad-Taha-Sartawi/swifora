const { ERROR_ID_HEADER, logServerError } = require('../services/errorLog');

const INTERNAL_SERVER_ERROR = 'Server error';
const DATABASE_UNAVAILABLE = 'Database temporarily unavailable';

/**
 * Writes [err] to the server log with the request it broke, and puts the
 * log's error id on the response (header X-Error-Id) so a complaint can be
 * matched to it. The body stays the fixed generic message.
 */
function logFailure(res, err) {
  const id = logServerError(err, { req: res.req });
  if (!res.headersSent && typeof res.setHeader === 'function') res.setHeader(ERROR_ID_HEADER, id);
}

function sendInternalServerError(res, err) {
  logFailure(res, err);
  return res.status(500).json({
    error: INTERNAL_SERVER_ERROR,
  });
}

function sendInternalServerFailure(res, err) {
  logFailure(res, err);
  return res.status(500).json({
    success: false,
    message: INTERNAL_SERVER_ERROR,
  });
}

function isDatabaseUnavailableError(error) {
  const name = error?.name || '';
  const message = typeof error?.message === 'string'
    ? error.message
    : '';

  return name === 'MongoServerSelectionError'
    || name === 'MongooseServerSelectionError'
    || name === 'MongoNetworkError'
    || name === 'MongoTopologyClosedError'
    || /buffering timed out/i.test(message)
    || /Mongo(?:ServerSelection|Network|TopologyClosed)Error/.test(message);
}

function sendDatabaseUnavailable(res) {
  return res.status(503).json({
    error: DATABASE_UNAVAILABLE,
    code: 'DATABASE_UNAVAILABLE',
  });
}

module.exports = {
  INTERNAL_SERVER_ERROR,
  DATABASE_UNAVAILABLE,
  sendInternalServerError,
  sendInternalServerFailure,
  isDatabaseUnavailableError,
  sendDatabaseUnavailable,
};

/**
 * Express 5 leaves req.body undefined when a request carries no body (or a
 * content type no parser reads). Routes read fields with req.body.x, which
 * then threw and answered 500 instead of the route's own "missing field"
 * reply. Mounted right after the body parsers, every route sees an object.
 */
function emptyBody(req, res, next) {
  if (req.body === undefined || req.body === null) req.body = {};
  next();
}

module.exports = emptyBody;

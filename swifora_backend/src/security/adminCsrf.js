const crypto = require('node:crypto');

const SAFE_METHODS = new Set([
  'GET',
  'HEAD',
  'OPTIONS',
]);

const TOKEN_BYTES = 32;

const STALE_LOGIN_PAGE_MESSAGE =
  'صفحة الدخول كانت قديمة، وحدّثناها الآن. أدخل كلمة المرور مرة أخرى واضغط تسجيل الدخول.';

function generateAdminCsrfToken() {
  return crypto
    .randomBytes(TOKEN_BYTES)
    .toString('base64url');
}

function ensureAdminCsrfToken(req) {
  if (!req.session) {
    throw new Error(
      'Admin CSRF protection requires session middleware',
    );
  }

  if (
    typeof req.session.adminCsrfToken !== 'string'
    || !req.session.adminCsrfToken
  ) {
    req.session.adminCsrfToken =
      generateAdminCsrfToken();
  }

  return req.session.adminCsrfToken;
}

function suppliedAdminCsrfToken(req) {
  const header =
    typeof req.get === 'function'
      ? req.get('x-csrf-token')
      : req.headers?.['x-csrf-token'];

  if (
    typeof header === 'string'
    && header
  ) {
    return header;
  }

  const bodyToken = req.body?._csrf;

  return typeof bodyToken === 'string'
    ? bodyToken
    : '';
}

function csrfTokensMatch(expected, supplied) {
  if (
    typeof expected !== 'string'
    || typeof supplied !== 'string'
    || !expected
    || !supplied
  ) {
    return false;
  }

  const expectedBuffer =
    Buffer.from(expected);

  const suppliedBuffer =
    Buffer.from(supplied);

  if (
    expectedBuffer.length
    !== suppliedBuffer.length
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    expectedBuffer,
    suppliedBuffer,
  );
}

function adminCsrfProtection(req, res, next) {
  // A request the owner approved, run by the server itself
  // (services/staffRequestRunner.js): no browser, no form to forge.
  if (req.staffRun && req.adminUser) return next();

  let expected;

  try {
    expected = ensureAdminCsrfToken(req);
  } catch (err) {
    return next(err);
  }

  res.locals = res.locals || {};
  res.locals.csrfToken = expected;

  const method =
    String(req.method || 'GET')
      .toUpperCase();

  if (SAFE_METHODS.has(method)) {
    return next();
  }

  const supplied =
    suppliedAdminCsrfToken(req);

  if (
    csrfTokensMatch(
      expected,
      supplied,
    )
  ) {
    return next();
  }

  if (
    req.originalUrl === '/admin/login'
  ) {
    // A sign-in form left open (another tab, the back button, a page the
    // browser kept) holds the token of an older session. If this browser
    // is already signed in, the form has nothing left to do.
    if (req.session.admin) {
      return res.redirect(303, '/admin');
    }

    // Otherwise the page comes back with a fresh token and the email
    // already typed, so one more press signs in.
    const identifier =
      typeof req.body?.identifier === 'string'
        ? req.body.identifier.trim().slice(0, 254)
        : '';

    if (typeof res.set === 'function') {
      res.set('Cache-Control', 'no-store');
    }

    return res
      .status(403)
      .render(
        'login',
        {
          error:
            STALE_LOGIN_PAGE_MESSAGE,
          identifier,
        },
      );
  }

  return res.status(403).json({
    error: 'Invalid CSRF token',
    code: 'CSRF_INVALID',
  });
}

module.exports = {
  SAFE_METHODS,
  TOKEN_BYTES,
  STALE_LOGIN_PAGE_MESSAGE,
  generateAdminCsrfToken,
  ensureAdminCsrfToken,
  suppliedAdminCsrfToken,
  csrfTokensMatch,
  adminCsrfProtection,
};

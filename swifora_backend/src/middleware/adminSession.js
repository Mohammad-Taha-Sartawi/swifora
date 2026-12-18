const session = require('express-session');
const MongoStore = require('connect-mongo').default;

// A second copy of the dashboard on the same address with another port
// (there was a staging copy until 2026-12-15) would share the live one's
// cookies: browsers keep cookies per host, not per port. With
// ADMIN_COOKIE_NAMESPACE set its cookies get their own names and never
// replace the live dashboard's.
function adminCookieName(base, env = process.env) {
  const namespace = String(env.ADMIN_COOKIE_NAMESPACE || '').trim();
  if (!namespace) return base;
  if (!/^[a-z0-9-]{1,20}$/.test(namespace)) {
    throw new Error('ADMIN_COOKIE_NAMESPACE must be 1-20 lowercase letters, digits or dashes');
  }
  return `${base}.${namespace}`;
}

const ADMIN_SESSION_COOKIE = adminCookieName('swifora_admin.sid');
// Long enough for a saved device (7 days, requireAdminSession.js); each
// session's own cookie is set to its real length at sign-in (adminAuth.js).
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function createAdminSessionOptions({ mongoUri, sessionSecret, store, clientPromise, isProduction = process.env.NODE_ENV === 'production' }) {
  let sessionStore = store;

  if (!sessionStore) {
    if (clientPromise) {
      sessionStore = MongoStore.create({
        clientPromise,
        collectionName: 'admin_sessions',
        ttl: SESSION_TTL_SECONDS,
      });
    } else {
      sessionStore = MongoStore.create({
        mongoUrl: mongoUri,
        collectionName: 'admin_sessions',
        ttl: SESSION_TTL_SECONDS,
      });
    }
  }

  return {
    name: ADMIN_SESSION_COOKIE,
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
      maxAge: SESSION_TTL_SECONDS * 1000,
    },
  };
}

function createAdminSessionMiddleware(options) {
  return session(createAdminSessionOptions(options));
}

module.exports = { ADMIN_SESSION_COOKIE, adminCookieName, createAdminSessionOptions, createAdminSessionMiddleware };
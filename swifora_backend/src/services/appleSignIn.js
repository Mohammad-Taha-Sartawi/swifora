// Sign in with Apple for the mobile apps (iPhone).
//
// The app asks Apple to sign the person in, with a random value (the nonce)
// whose SHA-256 goes inside Apple's identity token. It sends the token and
// the nonce here. We accept the token only when Apple's signature checks
// out (Apple's published keys), it was issued by Apple for one of our apps
// (APPLE_CLIENT_IDS, comma-separated bundle IDs, e.g. com.swifora.app), it
// has not expired, and its nonce is the SHA-256 of the one we were sent (so
// a token caught on its way cannot be replayed).
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const KEYS_TTL_MS = 24 * 60 * 60 * 1000;

// The app's bundle ID, when APPLE_CLIENT_IDS is not set (as on the live
// server since the parallel release 1b296a6, 2026-12-11).
const DEFAULT_CLIENT_IDS = ['com.swifora.app'];

function configuredClientIds(env = process.env) {
  const ids = String(env.APPLE_CLIENT_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.length > 0 ? ids : DEFAULT_CLIENT_IDS;
}

function isAppleSignInConfigured(env = process.env) {
  return configuredClientIds(env).length > 0;
}

class AppleTokenError extends Error {}

let verifierForTests = null;
let keysCache = { keys: [], fetchedAt: 0 };
let fetchKeys = async () => {
  const response = await fetch(APPLE_KEYS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Apple keys: HTTP ${response.status}`);
  const body = await response.json();
  return Array.isArray(body?.keys) ? body.keys : [];
};

/** Tests replace Apple's check with their own (never in production). */
function setAppleTokenVerifierForTests(fn) {
  verifierForTests = fn;
}

/** Tests serve their own keys instead of Apple's. */
function setAppleKeysFetcherForTests(fn) {
  fetchKeys = fn;
  keysCache = { keys: [], fetchedAt: 0 };
}

/** Apple's public key [kid], fetched again once a day or for a new key. */
async function appleKey(kid) {
  const fresh = Date.now() - keysCache.fetchedAt < KEYS_TTL_MS;
  let key = fresh ? keysCache.keys.find((item) => item.kid === kid) : null;
  if (!key) {
    keysCache = { keys: await fetchKeys(), fetchedAt: Date.now() };
    key = keysCache.keys.find((item) => item.kid === kid);
  }
  if (!key) throw new AppleTokenError('Unknown Apple key');
  return crypto.createPublicKey({ key, format: 'jwk' });
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Apple sends these as booleans or as the strings "true"/"false". */
function appleFlag(value) {
  return value === true || value === 'true';
}

/**
 * Returns { sub, email, name } for a valid Apple identity token, or throws
 * AppleTokenError. [email] is '' when the token has none (Apple gives it
 * on every sign-in once the person shared it, but not always). [name] is
 * not in Apple's token: the app sends it (Apple gives it to the app on
 * the first sign-in only).
 */
async function verifyAppleIdentityToken(identityToken, rawNonce, env = process.env) {
  if (typeof identityToken !== 'string' || identityToken.length < 20 || identityToken.length > 8192) {
    throw new AppleTokenError('Invalid Apple token');
  }
  if (typeof rawNonce !== 'string' || rawNonce.length < 16 || rawNonce.length > 200) {
    throw new AppleTokenError('Invalid Apple token');
  }
  const audience = configuredClientIds(env);
  if (audience.length === 0) throw new AppleTokenError('Apple sign-in is not configured');

  let payload;
  try {
    if (verifierForTests) {
      payload = await verifierForTests(identityToken, audience);
    } else {
      const decoded = jwt.decode(identityToken, { complete: true });
      if (!decoded?.header?.kid || decoded.header.alg !== 'RS256') {
        throw new AppleTokenError('Invalid Apple token');
      }
      const key = await appleKey(decoded.header.kid);
      payload = jwt.verify(identityToken, key, {
        algorithms: ['RS256'],
        issuer: APPLE_ISSUER,
        audience,
      });
    }
  } catch (_) {
    throw new AppleTokenError('Invalid Apple token');
  }

  if (
    !payload
    || payload.iss !== APPLE_ISSUER
    || !audience.includes(payload.aud)
    || typeof payload.sub !== 'string'
    || !payload.sub
    || typeof payload.nonce !== 'string'
    || payload.nonce !== sha256Hex(rawNonce)
  ) {
    throw new AppleTokenError('Invalid Apple token');
  }

  let email = '';
  if (typeof payload.email === 'string' && payload.email) {
    // Apple proves its addresses (the person's own or a private relay).
    if (!appleFlag(payload.email_verified)) {
      throw new AppleTokenError('Apple email is not verified');
    }
    email = payload.email;
  }
  return { sub: payload.sub, email, name: '' };
}

module.exports = {
  configuredClientIds,
  isAppleSignInConfigured,
  verifyAppleIdentityToken,
  setAppleTokenVerifierForTests,
  setAppleKeysFetcherForTests,
  AppleTokenError,
  sha256Hex,
};

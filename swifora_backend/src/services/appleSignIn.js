// Sign in with Apple for the iPhone app.
//
// The app asks Apple for an identity token (a JWT signed by Apple) with a
// nonce: it sends Apple the SHA-256 of a random value and sends us the
// value itself. We accept the token only when Apple's signature checks out
// (keys from appleid.apple.com), it was issued by Apple for our app
// (APPLE_CLIENT_IDS, comma-separated; by default the app's bundle ID), it
// has not expired, its nonce matches, and it carries a verified email.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const DEFAULT_CLIENT_IDS = ['com.swifora.app'];
const KEYS_MAX_AGE_MS = 60 * 60 * 1000;
// Apple rotates keys; an unknown key id fetches them again, at most this often.
const KEYS_REFRESH_MIN_MS = 60 * 1000;

function configuredAppleClientIds(env = process.env) {
  const ids = String(env.APPLE_CLIENT_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.length > 0 ? ids : DEFAULT_CLIENT_IDS;
}

class AppleTokenError extends Error {}

let verifierForTests = null;

/** Tests replace Apple's check with their own (never in production). */
function setAppleTokenVerifierForTests(fn) {
  verifierForTests = fn;
}

let cachedKeys = [];
let cachedAt = 0;

async function fetchAppleKeys() {
  const response = await fetch(APPLE_KEYS_URL, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Apple keys: HTTP ${response.status}`);
  const body = await response.json();
  if (!Array.isArray(body?.keys)) throw new Error('Apple keys: no keys');
  cachedKeys = body.keys;
  cachedAt = Date.now();
}

async function applePublicKey(kid) {
  const age = Date.now() - cachedAt;
  if (age > KEYS_MAX_AGE_MS) await fetchAppleKeys();
  let jwk = cachedKeys.find((key) => key.kid === kid);
  if (!jwk && Date.now() - cachedAt > KEYS_REFRESH_MIN_MS) {
    await fetchAppleKeys();
    jwk = cachedKeys.find((key) => key.kid === kid);
  }
  if (!jwk) throw new AppleTokenError('Unknown Apple key');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sameText(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Returns { sub, email, name } for a valid Apple identity token, or throws
 * AppleTokenError. Apple gives the person's name to the app only the first
 * time, never in the token: the app sends it as [fullName].
 */
async function verifyAppleIdentityToken(identityToken, rawNonce, fullName = '', env = process.env) {
  if (typeof identityToken !== 'string' || identityToken.length < 20 || identityToken.length > 4096) {
    throw new AppleTokenError('Invalid Apple token');
  }
  if (typeof rawNonce !== 'string' || rawNonce.length < 16 || rawNonce.length > 128) {
    throw new AppleTokenError('Invalid Apple token');
  }
  const audience = configuredAppleClientIds(env);

  let payload;
  try {
    if (verifierForTests) {
      payload = await verifierForTests(identityToken, audience);
    } else {
      const decoded = jwt.decode(identityToken, { complete: true });
      if (!decoded?.header?.kid || decoded.header.alg !== 'RS256') {
        throw new AppleTokenError('Invalid Apple token');
      }
      const key = await applePublicKey(decoded.header.kid);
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
    || !sameText(payload.nonce, sha256Hex(rawNonce))
  ) {
    throw new AppleTokenError('Invalid Apple token');
  }
  // Apple checks the addresses it gives (also "Hide My Email" relay ones);
  // the claim is a boolean or the text "true".
  const verified = payload.email_verified === true || payload.email_verified === 'true';
  if (!verified || typeof payload.email !== 'string' || !payload.email) {
    throw new AppleTokenError('Apple email is not verified');
  }
  return {
    sub: payload.sub,
    email: payload.email,
    name: typeof fullName === 'string' ? fullName.trim().slice(0, 80) : '',
  };
}

module.exports = {
  configuredAppleClientIds,
  verifyAppleIdentityToken,
  setAppleTokenVerifierForTests,
  sha256Hex,
  AppleTokenError,
};

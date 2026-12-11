// Sign in with Apple: the identity token is checked against Apple's keys
// (here a test key served the same way), for our app only, unexpired, and
// with the nonce the app sent.
const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const {
  configuredClientIds,
  isAppleSignInConfigured,
  verifyAppleIdentityToken,
  setAppleKeysFetcherForTests,
  AppleTokenError,
  sha256Hex,
} = require('../src/services/appleSignIn');

const env = { APPLE_CLIENT_IDS: ' com.swifora.app , com.swifora.app.staging ,' };
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key-1', alg: 'RS256', use: 'sig' };
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

let fetches = 0;
setAppleKeysFetcherForTests(async () => {
  fetches += 1;
  return [jwk];
});
after(() => setAppleKeysFetcherForTests(async () => []));

const RAW_NONCE = 'a-random-nonce-made-by-the-app-1234';

function token(claims = {}, { key = privateKey, kid = 'test-key-1', expiresIn = '5m' } = {}) {
  return jwt.sign(
    {
      iss: 'https://appleid.apple.com',
      aud: 'com.swifora.app',
      sub: '001234.abcdef.1234',
      email: 'someone@privaterelay.appleid.com',
      email_verified: 'true',
      nonce: sha256Hex(RAW_NONCE),
      ...claims,
    },
    key,
    { algorithm: 'RS256', keyid: kid, expiresIn },
  );
}

const refused = (promise) => assert.rejects(promise, AppleTokenError);

test("the app ids come from APPLE_CLIENT_IDS, else the app's bundle ID", () => {
  assert.deepEqual(configuredClientIds(env), ['com.swifora.app', 'com.swifora.app.staging']);
  assert.equal(isAppleSignInConfigured(env), true);
  // As on the live server (release 1b296a6): no setting, the bundle ID.
  assert.deepEqual(configuredClientIds({}), ['com.swifora.app']);
  assert.equal(isAppleSignInConfigured({}), true);
});

test("a token Apple signed for our app is accepted, with Apple's id and the email", async () => {
  assert.deepEqual(await verifyAppleIdentityToken(token(), RAW_NONCE, env), {
    sub: '001234.abcdef.1234',
    email: 'someone@privaterelay.appleid.com',
    name: '',
  });
  // The staging app too, and Apple's boolean form of the flag.
  const staging = token({ aud: 'com.swifora.app.staging', email_verified: true });
  assert.equal((await verifyAppleIdentityToken(staging, RAW_NONCE, env)).sub, '001234.abcdef.1234');
  // Without an email (not shared): accepted, the email is empty.
  const noEmail = token({ email: undefined, email_verified: undefined });
  assert.equal((await verifyAppleIdentityToken(noEmail, RAW_NONCE, env)).email, '');
});

test('forged, foreign, expired or replayed tokens are refused', async () => {
  await refused(verifyAppleIdentityToken(token({}, { key: other.privateKey }), RAW_NONCE, env));
  await refused(verifyAppleIdentityToken(token({ aud: 'com.someone.else' }), RAW_NONCE, env));
  await refused(verifyAppleIdentityToken(token({ iss: 'https://evil.example' }), RAW_NONCE, env));
  await refused(verifyAppleIdentityToken(token({}, { expiresIn: '-1m' }), RAW_NONCE, env));
  // Another nonce than the one inside: a token caught and sent again.
  await refused(verifyAppleIdentityToken(token(), 'another-nonce-from-someone-else', env));
  await refused(verifyAppleIdentityToken(token({ nonce: undefined }), RAW_NONCE, env));
  await refused(verifyAppleIdentityToken(token({ email_verified: 'false' }), RAW_NONCE, env));
  await refused(verifyAppleIdentityToken(token({}, { kid: 'unknown-key' }), RAW_NONCE, env));
  // HS256 with the public key as a secret (algorithm confusion).
  const confused = jwt.sign({ iss: 'https://appleid.apple.com', aud: 'com.swifora.app', sub: 'x', nonce: sha256Hex(RAW_NONCE) }, 'secret', { algorithm: 'HS256', keyid: 'test-key-1' });
  await refused(verifyAppleIdentityToken(confused, RAW_NONCE, env));
  await refused(verifyAppleIdentityToken('short', RAW_NONCE, env));
  await refused(verifyAppleIdentityToken(token(), '', env));
});

test("without APPLE_CLIENT_IDS only a token for the app's bundle ID is accepted", async () => {
  await verifyAppleIdentityToken(token(), RAW_NONCE, {});
  await refused(verifyAppleIdentityToken(token({ aud: 'com.someone.else' }), RAW_NONCE, {}));
});

test("Apple's keys are fetched once and kept, then again for a new key", async () => {
  fetches = 0;
  setAppleKeysFetcherForTests(async () => {
    fetches += 1;
    return [jwk];
  });
  await verifyAppleIdentityToken(token(), RAW_NONCE, env);
  await verifyAppleIdentityToken(token(), RAW_NONCE, env);
  assert.equal(fetches, 1);
  await refused(verifyAppleIdentityToken(token({}, { kid: 'rotated-key' }), RAW_NONCE, env));
  assert.equal(fetches, 2, 'an unknown key asks Apple again');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  linkBaseUrl,
  isAllowedWhileUnverified,
  emailVerificationPending,
  verificationPageHtml,
  LINK_TTL_MS,
  RESEND_COOLDOWN_MS,
  DAILY_SEND_LIMIT,
} = require('../src/services/emailVerification');

function req(host, protocol = 'https') {
  return { protocol, get: (name) => (name.toLowerCase() === 'host' ? host : undefined) };
}

test('the owner\'s limits: 24-hour link, one minute between emails, five a day', () => {
  assert.equal(LINK_TTL_MS, 24 * 60 * 60 * 1000);
  assert.equal(RESEND_COOLDOWN_MS, 60 * 1000);
  assert.equal(DAILY_SEND_LIMIT, 5);
});

test('the link points at the server, never at a made-up Host header', () => {
  const saved = process.env.EMAIL_LINK_BASE_URL;
  delete process.env.EMAIL_LINK_BASE_URL;
  try {
    assert.equal(linkBaseUrl(req('api.swifora.com')), 'https://api.swifora.com');
    assert.equal(linkBaseUrl(req('api.swifora.com:8443', 'http')), 'https://api.swifora.com:8443');
    assert.equal(linkBaseUrl(req('localhost:3000', 'http')), 'http://localhost:3000');
    assert.equal(linkBaseUrl(req('evil.example')), 'https://api.swifora.com');
    assert.equal(linkBaseUrl(req('api.swifora.com.evil.example')), 'https://api.swifora.com');
    assert.equal(linkBaseUrl(null), 'https://api.swifora.com');
    process.env.EMAIL_LINK_BASE_URL = 'https://example.org/';
    assert.equal(linkBaseUrl(req('evil.example')), 'https://example.org');
  } finally {
    if (saved === undefined) delete process.env.EMAIL_LINK_BASE_URL;
    else process.env.EMAIL_LINK_BASE_URL = saved;
  }
});

test('an unconfirmed account reads, and does only the few allowed actions', () => {
  const r = (method, baseUrl, path) => ({ method, baseUrl, path });
  assert.equal(isAllowedWhileUnverified(r('GET', '/api/orders', '/my')), true);
  assert.equal(isAllowedWhileUnverified(r('POST', '/api/auth', '/logout')), true);
  assert.equal(isAllowedWhileUnverified(r('POST', '/api/auth', '/email-verification/resend')), true);
  assert.equal(isAllowedWhileUnverified(r('PUT', '/api/users', '/email')), true);
  assert.equal(isAllowedWhileUnverified(r('PUT', '/api/notifications', '/read-all')), true);
  assert.equal(isAllowedWhileUnverified(r('POST', '/api/chat', '/send')), true);
  assert.equal(isAllowedWhileUnverified(r('POST', '/api/orders', '/')), false);
  assert.equal(isAllowedWhileUnverified(r('POST', '/api/store-orders', '/')), false);
  assert.equal(isAllowedWhileUnverified(r('PUT', '/api/provider', '/availability')), false);
  assert.equal(isAllowedWhileUnverified(r('PUT', '/api/users', '/profile')), false);
});

test('only new accounts that have not opened the link are held', () => {
  assert.equal(emailVerificationPending({ emailVerificationRequired: true, verified: false }), true);
  assert.equal(emailVerificationPending({ emailVerificationRequired: true, verified: true }), false);
  assert.equal(emailVerificationPending({ verified: false }), false);
  assert.equal(emailVerificationPending(null), false);
});

test('the page says what happened, in Arabic, right to left', () => {
  const ok = verificationPageHtml('verified');
  assert.match(ok, /<html lang="ar" dir="rtl">/);
  assert.match(ok, /تم تأكيد بريدك الإلكتروني/);
  assert.match(verificationPageHtml('expired'), /انتهت صلاحية الرابط/);
  assert.match(verificationPageHtml('nonsense'), /الرابط غير صالح/);
});

test('paused (EMAIL_VERIFICATION=off): an account waiting for its link is not held', () => {
  const saved = process.env.EMAIL_VERIFICATION;
  const waiting = { emailVerificationRequired: true, verified: false };
  try {
    process.env.EMAIL_VERIFICATION = 'off';
    assert.equal(emailVerificationPending(waiting), false);
    process.env.EMAIL_VERIFICATION = 'on';
    assert.equal(emailVerificationPending(waiting), true, 'held again when switched back on');
  } finally {
    if (saved === undefined) delete process.env.EMAIL_VERIFICATION;
    else process.env.EMAIL_VERIFICATION = saved;
  }
});

// A second dashboard on the live address with another port (the staging
// copy, until 2026-12-15) would share its cookies: browsers keep cookies
// per host, not per port, so
// with ADMIN_COOKIE_NAMESPACE set its dashboard cookies get their own names
// and opening one dashboard never signs the other out. Without it the
// names are the live ones.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');

function cookieNames(namespace) {
  const env = { ...process.env };
  delete env.ADMIN_COOKIE_NAMESPACE;
  if (namespace !== undefined) env.ADMIN_COOKIE_NAMESPACE = namespace;
  const out = execFileSync(process.execPath, ['-e', `
    const s = require('./src/middleware/adminSession');
    const fs = require('fs');
    const auth = fs.readFileSync('./src/routes/adminAuth.js', 'utf8');
    const device = auth.match(/const DEVICE_COOKIE = adminCookieName\\('([^']+)'\\);/);
    console.log(JSON.stringify({
      session: s.ADMIN_SESSION_COOKIE,
      options: s.createAdminSessionOptions({ sessionSecret: 'x', store: {} }).name,
      device: device && s.adminCookieName(device[1]),
    }));
  `], { cwd: root, env, encoding: 'utf8' });
  return JSON.parse(out);
}

test('the live dashboard keeps its cookie names', () => {
  assert.deepEqual(cookieNames(), {
    session: 'swifora_admin.sid',
    options: 'swifora_admin.sid',
    device: 'swifora_admin.device',
  });
});

test('the staging dashboard\'s cookies have their own names', () => {
  assert.deepEqual(cookieNames('staging'), {
    session: 'swifora_admin.sid.staging',
    options: 'swifora_admin.sid.staging',
    device: 'swifora_admin.device.staging',
  });
});

test('a namespace that is not a plain word is refused', () => {
  const { adminCookieName } = require('../src/middleware/adminSession');
  assert.throws(() => adminCookieName('swifora_admin.sid', { ADMIN_COOKIE_NAMESPACE: 'a b;c' }), /ADMIN_COOKIE_NAMESPACE/);
  assert.equal(adminCookieName('swifora_admin.sid', { ADMIN_COOKIE_NAMESPACE: ' ' }), 'swifora_admin.sid');
});

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET =
  'store-app-tour-test-secret-2026-a1b2c3d4';
process.env.SESSION_SECRET =
  'store-app-tour-session-secret-2026-e5f6';

const usersRouter = require('../src/routes/users');

// The router opens with router.use(auth, roleGate): the second middleware
// layer (no route) decides which roles may go on.
const roleGate = usersRouter.stack.filter((layer) => !layer.route)[1].handle;

function pass(role, method, path) {
  let status = 200;
  let wentOn = false;
  const res = {
    status(code) { status = code; return this; },
    json() { return this; },
  };
  roleGate({ userRole: role, method, path }, res, () => { wentOn = true; });
  return wentOn ? 'next' : status;
}

test('a store can save that it saw the app tour (no 403)', () => {
  assert.equal(pass('store', 'PUT', '/app-tour'), 'next');
});

test('customers and drivers still save the tour', () => {
  assert.equal(pass('customer', 'PUT', '/app-tour'), 'next');
  assert.equal(pass('provider', 'PUT', '/app-tour'), 'next');
});

test('a store still cannot reach the customer-only routes', () => {
  assert.equal(pass('store', 'GET', '/away-drivers'), 403);
  assert.equal(pass('store', 'PUT', '/profile'), 403);
  assert.equal(pass('store', 'GET', '/app-tour'), 403);
});

test('a store keeps its other allowed routes', () => {
  assert.equal(pass('store', 'PUT', '/password'), 'next');
  assert.equal(pass('store', 'POST', '/push-token'), 'next');
});

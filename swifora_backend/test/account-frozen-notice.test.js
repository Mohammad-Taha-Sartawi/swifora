const test = require('node:test');
const assert = require('node:assert/strict');

// The app's red window (the owner, 2026-12-16): a refused sign-in says which
// refusal it is, and the open app hears why the account was frozen.
const { inactiveAccountState, notifyAccountStatus } = require('../src/services/accountFreeze');
const mobileNotifications = require('../src/services/mobileNotifications');

test('a refused sign-in says which refusal it is', () => {
  assert.equal(inactiveAccountState({ deleted: true, status: 'blocked' }), 'deleted');
  assert.equal(inactiveAccountState({ status: 'blocked' }), 'frozen');
  assert.equal(inactiveAccountState({ status: 'inactive' }), 'frozen');
  assert.equal(inactiveAccountState({ status: 'pending', reviewHold: true }), 'review');
  assert.equal(inactiveAccountState({ status: 'pending' }), 'inactive');
  assert.equal(inactiveAccountState({ status: 'suspended' }), 'inactive');
  assert.equal(inactiveAccountState(null), 'inactive');
});

test('freezing tells the open app why', async (t) => {
  const created = [];
  t.mock.method(mobileNotifications, 'createUserNotification', async (n) => { created.push(n); return n; });
  // accountFreeze took the function when it loaded: load it again.
  delete require.cache[require.resolve('../src/services/accountFreeze')];
  const fresh = require('../src/services/accountFreeze');
  const emitted = [];
  const io = { to: (room) => ({ emit: (event, payload) => emitted.push({ room, event, payload }) }) };

  await fresh.notifyAccountStatus({ io, userId: 'u1', status: 'blocked', reason: 'نشاط مشبوه.' });
  assert.deepEqual(emitted, [{
    room: 'user:u1',
    event: 'account_frozen',
    payload: { title: 'تم تجميد حسابك', message: 'تم تجميد حسابك. السبب: نشاط مشبوه. للاستفسار تواصل مع فريق الدعم.' },
  }]);
  assert.equal(created.length, 1);
  assert.equal(created[0].type, 'account_status');

  // No connection to tell (a job without io): only the notice.
  await fresh.notifyAccountStatus({ io: null, userId: 'u1', status: 'blocked' });
  assert.equal(emitted.length, 1);
  assert.equal(created.length, 2);
  assert.equal(typeof notifyAccountStatus, 'function');
});

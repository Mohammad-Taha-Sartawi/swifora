// A live mobile connection (socket.io) at the expiry of the token it opened
// with: the app renews its token in the background without reconnecting,
// so the server checks the account again instead of cutting the connection
// (which the app reads as a revoked session and signs the person out).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  SESSION_RECHECK_MS,
  SESSION_RETRY_MS,
  watchSocketSessionExpiry,
  stopSocketSessionExpiry,
} = require('../src/socket/socketSessionExpiry');

const HOUR = 60 * 60 * 1000;

function fakeSocket() {
  return {
    connected: true,
    disconnects: 0,
    disconnect(close) {
      assert.equal(close, true);
      this.disconnects += 1;
      this.connected = false;
    },
  };
}

// Lets the awaited account check finish after a timer fired.
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

function withClock(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  return {
    now: () => Date.now(),
    async advance(ms) {
      t.mock.timers.tick(ms);
      await settle();
    },
  };
}

test('a renewed session keeps its connection past the old token expiry', async (t) => {
  const clock = withClock(t);
  const socket = fakeSocket();
  let checks = 0;
  watchSocketSessionExpiry(socket, {
    expiresAt: clock.now() + 12 * HOUR,
    sessionStillValid: async () => { checks += 1; return true; },
    now: clock.now,
  });

  await clock.advance(12 * HOUR - 1);
  assert.equal(checks, 0, 'nothing happens before the expiry');

  await clock.advance(1);
  assert.equal(checks, 1, 'the account is checked at the expiry');
  assert.equal(socket.disconnects, 0, 'the driver stays signed in');
  assert.equal(socket.connected, true);

  // Checked again later, still connected.
  await clock.advance(SESSION_RECHECK_MS);
  assert.equal(checks, 2);
  assert.equal(socket.disconnects, 0);
});

test('a session that is gone at the expiry ends the connection', async (t) => {
  const clock = withClock(t);
  const socket = fakeSocket();
  let valid = true;
  watchSocketSessionExpiry(socket, {
    expiresAt: clock.now() + HOUR,
    sessionStillValid: async () => valid,
    now: clock.now,
  });

  await clock.advance(HOUR);
  assert.equal(socket.disconnects, 0);

  // Signed out everywhere, blocked, or the password was changed.
  valid = false;
  await clock.advance(SESSION_RECHECK_MS);
  assert.equal(socket.disconnects, 1);

  // Nothing more is scheduled.
  await clock.advance(10 * SESSION_RECHECK_MS);
  assert.equal(socket.disconnects, 1);
});

test('an account that cannot be read is tried again, not signed out', async (t) => {
  const clock = withClock(t);
  const socket = fakeSocket();
  let attempts = 0;
  watchSocketSessionExpiry(socket, {
    expiresAt: clock.now() + HOUR,
    sessionStillValid: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('database unreachable');
      return true;
    },
    now: clock.now,
  });

  await clock.advance(HOUR);
  assert.equal(attempts, 1);
  assert.equal(socket.disconnects, 0);

  await clock.advance(SESSION_RETRY_MS);
  assert.equal(attempts, 2);
  assert.equal(socket.disconnects, 0);
});

test('a closed connection is no longer checked', async (t) => {
  const clock = withClock(t);
  const socket = fakeSocket();
  let checks = 0;
  watchSocketSessionExpiry(socket, {
    expiresAt: clock.now() + HOUR,
    sessionStillValid: async () => { checks += 1; return false; },
    now: clock.now,
  });

  stopSocketSessionExpiry(socket);
  assert.equal(socket.sessionExpiryTimer, null);
  await clock.advance(2 * HOUR);
  assert.equal(checks, 0);

  const other = fakeSocket();
  watchSocketSessionExpiry(other, {
    expiresAt: clock.now() + HOUR,
    sessionStillValid: async () => { checks += 1; return false; },
    now: clock.now,
  });
  other.connected = false;
  await clock.advance(HOUR);
  assert.equal(checks, 0);
  assert.equal(other.disconnects, 0);
});

test('an expiry further away than a timer can wait is still reached', async (t) => {
  const clock = withClock(t);
  const socket = fakeSocket();
  let checks = 0;
  const days = 30;
  watchSocketSessionExpiry(socket, {
    expiresAt: clock.now() + days * 24 * HOUR,
    sessionStillValid: async () => { checks += 1; return true; },
    now: clock.now,
  });

  await clock.advance(25 * 24 * HOUR);
  assert.equal(checks, 0);
  await clock.advance(5 * 24 * HOUR);
  assert.equal(checks, 1);
});

test('the socket server checks the account at expiry instead of cutting the connection', () => {
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  const auth = index.slice(index.indexOf('io.use(async (socket, next)'), index.indexOf("io.on('connection'"));
  assert.match(auth, /watchSocketSessionExpiry\(socket, \{/);
  assert.match(auth, /sessionStillValid: \(\) => mobileSocketSessionValid\(identity\)/);
  // The old timer cut the connection outright at the token's expiry.
  assert.doesNotMatch(auth, /socket\.disconnect\(true\)/);
  assert.match(index, /stopSocketSessionExpiry\(socket\)/);

  // The same check as when the connection opened.
  const check = index.slice(index.indexOf('async function mobileSocketSessionValid'), index.indexOf('io.use(async (socket, next)'));
  assert.match(check, /mobileSessionVersionMatches\(/);
  assert.match(check, /isActiveMobileAccount\(/);
  assert.match(check, /mustChangePassword !== true/);
});

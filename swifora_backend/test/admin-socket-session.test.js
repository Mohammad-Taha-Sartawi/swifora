// A dashboard's live connection follows its session: it is refused and
// later dropped once the session is signed out, older than 12 hours or
// unused for 30 minutes, and support messages stop as soon as the account
// may no longer read the chats.
const test = require('node:test');
const assert = require('node:assert/strict');
const session = require('express-session');

const {
  adminSessionProblem,
  canReadSupportChat,
  applySupportChatAccess,
  watchAdminSocket,
} = require('../src/socket/adminSocketSession');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 3, 12);

const admin = (extra = {}) => ({
  id: '507f1f77bcf86cd799439011',
  role: 'admin',
  sessionVersion: 0,
  loginAt: NOW - HOUR,
  lastActiveAt: NOW - MINUTE,
  ...extra,
});

test('a session allows a live connection only within its limits', () => {
  assert.equal(adminSessionProblem(admin(), NOW), null);
  assert.equal(adminSessionProblem(admin({ loginAt: NOW - 12 * HOUR - MINUTE }), NOW), 'expired');
  assert.equal(adminSessionProblem(admin({ lastActiveAt: NOW - 31 * MINUTE }), NOW), 'idle');
  // A saved device: never idle, ends 7 days after sign-in.
  assert.equal(adminSessionProblem(admin({ remembered: true, lastActiveAt: NOW - 48 * HOUR, loginAt: NOW - 6 * 24 * HOUR }), NOW), null);
  assert.equal(adminSessionProblem(admin({ remembered: true, loginAt: NOW - 7 * 24 * HOUR - MINUTE }), NOW), 'expired');
  assert.equal(adminSessionProblem(undefined, NOW), 'signed-out');
  assert.equal(adminSessionProblem({ id: 'x', role: 'customer' }, NOW), 'signed-out');
  // Sessions from before these rules (no times yet) are not cut off.
  assert.equal(adminSessionProblem(admin({ loginAt: undefined, lastActiveAt: undefined }), NOW), null);
});

/** A socket whose session lives in a real express-session store. */
function socketWithSession(store, sessionId, data) {
  return new Promise((resolve, reject) => {
    store.set(sessionId, { cookie: { originalMaxAge: null }, ...data }, (error) => {
      if (error) return reject(error);
      const request = { sessionStore: store, sessionID: sessionId };
      store.createSession(request, { cookie: { originalMaxAge: null }, ...data });
      const handlers = {};
      const socket = {
        request,
        connected: true,
        disconnects: 0,
        disconnect() { this.connected = false; this.disconnects += 1; handlers.disconnect?.(); },
        on(event, handler) { handlers[event] = handler; },
      };
      resolve(socket);
    });
  });
}

test('an open connection ends when its stored session goes idle, expires or is signed out', async () => {
  const store = new session.MemoryStore();
  let now = NOW;
  const clock = () => now;

  const socket = await socketWithSession(store, 's1', { admin: admin() });
  const watch = watchAdminSocket(socket, { everyMs: HOUR, clock });
  assert.equal(await watch.check(), true);
  assert.equal(socket.connected, true);

  // 31 minutes later with no use recorded in the session.
  now = NOW + 31 * MINUTE;
  assert.equal(await watch.check(), false);
  assert.equal(socket.connected, false);
  watch.stop();

  // In use, but 12 hours after sign-in.
  now = NOW;
  const long = await socketWithSession(store, 's2', {
    admin: admin({ loginAt: NOW - 12 * HOUR + MINUTE, lastActiveAt: NOW }),
  });
  const longWatch = watchAdminSocket(long, { everyMs: HOUR, clock });
  assert.equal(await longWatch.check(), true);
  now = NOW + 2 * MINUTE;
  assert.equal(await longWatch.check(), false);
  longWatch.stop();

  // Signed out elsewhere (the session was destroyed).
  now = NOW;
  const signedOut = await socketWithSession(store, 's3', { admin: admin() });
  const outWatch = watchAdminSocket(signedOut, { everyMs: HOUR, clock });
  await new Promise((resolve) => { store.destroy('s3', resolve); });
  assert.equal(await outWatch.check(), false);
  assert.equal(signedOut.connected, false);
  outWatch.stop();
});

test('use recorded by the dashboard keeps the connection open', async () => {
  const store = new session.MemoryStore();
  let now = NOW;
  const socket = await socketWithSession(store, 's4', { admin: admin({ lastActiveAt: NOW }) });
  const watch = watchAdminSocket(socket, { everyMs: HOUR, clock: () => now });

  // The person keeps working: requests move lastActiveAt in the store.
  now = NOW + 25 * MINUTE;
  await new Promise((resolve) => {
    store.set('s4', { cookie: { originalMaxAge: null }, admin: admin({ lastActiveAt: NOW + 20 * MINUTE }) }, resolve);
  });
  now = NOW + 45 * MINUTE;
  assert.equal(await watch.check(), true);
  assert.equal(socket.connected, true);
  watch.stop();
});

/** Records what is done to each room's sockets. */
function fakeIo() {
  const calls = [];
  return {
    calls,
    in: (room) => ({
      socketsJoin: (target) => calls.push(`${room} join ${target}`),
      socketsLeave: (target) => calls.push(`${room} leave ${target}`),
    }),
  };
}

test('taking away the chat permission takes the open dashboards out of the support room', () => {
  const id = '507f1f77bcf86cd799439012';
  const io = fakeIo();
  applySupportChatAccess(io, { _id: id, permissions: ['drivers.view'] });
  assert.deepEqual(io.calls, [`admin:${id} leave support`]);

  const again = fakeIo();
  applySupportChatAccess(again, { _id: id, permissions: ['chat.view'] });
  assert.deepEqual(again.calls, [`admin:${id} join support`]);

  // Allowed, but the account still has to set a new password first.
  assert.equal(canReadSupportChat({ permissions: ['chat.view'], mustChangePassword: true }), false);
  assert.equal(canReadSupportChat({ isOwner: true, permissions: [] }), true);
});

test('the server applies these rules to every dashboard connection', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  // Refused at connection time when the session is past its limits...
  assert.match(index, /if \(adminSessionProblem\(socket\.request\?\.session\?\.admin\)\)/);
  // ...joins the support room only when allowed...
  assert.match(index, /socket\.adminSupportRoom = canReadSupportChat\(admin\) \? supportRoomOf\(admin\) : '';/);
  // ...and is watched while it stays open.
  assert.match(index, /watchAdminSocket\(socket\);/);
});

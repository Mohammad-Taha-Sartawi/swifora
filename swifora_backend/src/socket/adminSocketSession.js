// A dashboard's live connection follows the same rules as its requests
// (middleware/requireAdminSession.js): it ends when the session does (12
// hours after sign-in, 30 minutes without use, or signed out; a saved
// device: 24 hours, never idle), and support
// messages reach it only while the account may read the chats.
const { adminSessionLimits } = require('../middleware/requireAdminSession');
const { mustSetupTwoFactor } = require('../services/adminAccounts');
const { adminCan } = require('../services/adminPermissions');
const { permissionsOf } = require('../services/permissionVersions');
const { EVERYONE, limitedRooms, supportRoomOf } = require('../services/supportLive');

// How often an open connection re-reads its session.
const CHECK_EVERY_MS = 60 * 1000;

/**
 * Why the dashboard session [sessionAdmin] no longer allows a connection at
 * [now]: 'signed-out', 'expired' (12 hours from sign-in), 'idle' (30 minutes
 * without use), or null when it does.
 */
function adminSessionProblem(sessionAdmin, now = Date.now()) {
  if (!sessionAdmin?.id || sessionAdmin.role !== 'admin') return 'signed-out';
  const limits = adminSessionLimits(sessionAdmin);
  const loginAt = Number(sessionAdmin.loginAt);
  if (Number.isFinite(loginAt) && loginAt > 0 && now - loginAt > limits.maxAgeMs) {
    return 'expired';
  }
  const lastActiveAt = Number(sessionAdmin.lastActiveAt);
  if (limits.idleMs !== null && Number.isFinite(lastActiveAt) && lastActiveAt > 0 && now - lastActiveAt > limits.idleMs) {
    return 'idle';
  }
  return null;
}

/**
 * Whether [admin] gets the support messages live: allowed to read the
 * chats, with a new password and two-factor sign-in set up.
 */
function canReadSupportChat(admin) {
  if (!admin) return false;
  return admin.mustChangePassword !== true
    && !mustSetupTwoFactor(admin)
    && adminCan(
      {
        isOwner: admin.isOwner === true,
        permissions: permissionsOf(admin),
      },
      'chat.view',
    );
}

/**
 * After [admin]'s permissions changed: their open dashboards join or leave
 * the support room at once (the page also reloads to show the new menus,
 * but the room must not wait for it), and hear of their governorates only.
 */
function applySupportChatAccess(io, admin) {
  if (!io || !admin?._id) return;
  const sockets = io.in(`admin:${admin._id}`);
  const room = canReadSupportChat(admin) ? supportRoomOf(admin) : '';
  [EVERYONE, ...limitedRooms(io)].filter((other) => other !== room).forEach((other) => sockets.socketsLeave(other));
  if (room) sockets.socketsJoin(room);
}

/**
 * Re-reads [socket]'s session every [everyMs] and disconnects it once the
 * session is gone, past 12 hours, or idle for 30 minutes. Returns the check
 * (for tests) and a stop function; stops by itself on disconnect.
 */
function watchAdminSocket(socket, { everyMs = CHECK_EVERY_MS, clock = Date.now } = {}) {
  const end = () => {
    if (socket.connected) socket.disconnect(true);
  };
  const check = () => new Promise((resolve) => {
    const session = socket.request?.session;
    if (!session || typeof session.reload !== 'function') {
      end();
      resolve(false);
      return;
    }
    session.reload((error) => {
      // reload() replaces request.session with the stored one.
      const fresh = socket.request?.session;
      if (error || adminSessionProblem(fresh?.admin, clock())) {
        end();
        resolve(false);
        return;
      }
      resolve(true);
    });
  });
  const timer = setInterval(() => { check().catch(() => {}); }, everyMs);
  timer.unref?.();
  const stop = () => clearInterval(timer);
  if (typeof socket.on === 'function') socket.on('disconnect', stop);
  return { check, stop };
}

module.exports = {
  CHECK_EVERY_MS,
  adminSessionProblem,
  canReadSupportChat,
  applySupportChatAccess,
  watchAdminSocket,
};

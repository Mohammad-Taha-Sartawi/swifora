// Who is in the dashboard right now, for the owner's staff page.
//
// Each open dashboard tab keeps a socket.io connection and reports
// whether it is on screen and whether its person used it in the last two
// minutes (main.js). An account's state is the best of its tabs:
//   active  - on screen and in use
//   idle    - on screen, nobody using it
//   hidden  - open, but minimized or behind another tab or window
//   offline - no dashboard open (lastSeenAt says since when)
// Kept in memory: one server process serves the dashboard.
const Admin = require('../models/Admin');

const STATES = Object.freeze(['active', 'idle', 'hidden', 'offline']);

const tabs = new Map(); // adminId -> Map(socketId -> { visible, active })
const current = new Map(); // adminId -> { state, since }
let notifier = null;
let clock = () => Date.now();

function stateFrom(sockets) {
  if (!sockets || sockets.size === 0) return 'offline';
  let best = 'hidden';
  for (const tab of sockets.values()) {
    if (tab.visible && tab.active) return 'active';
    if (tab.visible) best = 'idle';
  }
  return best;
}

function view(adminId) {
  const entry = current.get(adminId);
  return {
    id: adminId,
    state: entry ? entry.state : 'offline',
    since: entry ? new Date(entry.since).toISOString() : null,
  };
}

function recompute(adminId) {
  const state = stateFrom(tabs.get(adminId));
  const before = current.get(adminId);
  if (before && before.state === state) return;
  const now = clock();
  current.set(adminId, { state, since: now });
  if (state === 'offline') {
    tabs.delete(adminId);
    Admin.updateOne({ _id: adminId }, { $set: { lastSeenAt: new Date(now) } }).catch(() => {});
  }
  if (notifier) {
    try {
      notifier(view(adminId));
    } catch {
      // A failed broadcast never breaks the socket handlers.
    }
  }
}

/** A dashboard tab of [adminId] connected: just opened, so in use. */
function connect(adminId, socketId) {
  const id = String(adminId);
  if (!tabs.has(id)) tabs.set(id, new Map());
  tabs.get(id).set(socketId, { visible: true, active: true });
  recompute(id);
}

/** The tab reports whether it is on screen and in use. */
function report(adminId, socketId, data) {
  const id = String(adminId);
  const sockets = tabs.get(id);
  if (!sockets || !sockets.has(socketId)) return;
  sockets.set(socketId, {
    visible: data?.visible === true,
    active: data?.visible === true && data?.active === true,
  });
  recompute(id);
}

function disconnect(adminId, socketId) {
  const id = String(adminId);
  const sockets = tabs.get(id);
  if (sockets) sockets.delete(socketId);
  recompute(id);
}

/** Current state of every account in [ids]. */
function presenceOf(ids) {
  return new Map(ids.map((id) => [String(id), view(String(id))]));
}

/** Called with { id, state, since } whenever an account's state changes. */
function setNotifier(fn) {
  notifier = typeof fn === 'function' ? fn : null;
}

function resetForTesting({ now } = {}) {
  tabs.clear();
  current.clear();
  notifier = null;
  clock = typeof now === 'function' ? now : () => Date.now();
}

module.exports = {
  STATES,
  connect,
  disconnect,
  presenceOf,
  report,
  resetForTesting,
  setNotifier,
};

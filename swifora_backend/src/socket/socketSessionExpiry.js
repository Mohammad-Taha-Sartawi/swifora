// What happens to a live mobile connection (socket.io) when the token it
// opened with expires.
//
// The app renews its token in the background (POST /auth/renew, about once
// a day) but keeps the connection it opened with the older token. Cutting
// the connection at that token's expiry signed drivers and customers out
// in the middle of their work: the app reads a disconnect by the server as
// a revoked session. So at expiry the account is checked again instead:
// while it still holds this session (same session version, active, no
// forced password change) the connection stays and is checked again later;
// otherwise it ends as before.
//
// Revoking a session (sign-out everywhere, password change, block,
// deletion) still ends the connection at once: those routes disconnect the
// user's sockets themselves.

/** How long a connection that passed a check stays before the next one. */
const SESSION_RECHECK_MS = 12 * 60 * 60 * 1000;

/** The wait before trying again when the account could not be read. */
const SESSION_RETRY_MS = 5 * 60 * 1000;

// Node timers overflow above about 24.8 days; a longer wait is split.
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Keeps [socket] connected past [expiresAt] (ms) while
 * [sessionStillValid]() resolves true. Resolving false ends the
 * connection; a failure (database unreachable) tries again after
 * SESSION_RETRY_MS. The pending timer is kept on socket.sessionExpiryTimer
 * so a disconnect can clear it.
 */
function watchSocketSessionExpiry(
  socket,
  {
    expiresAt,
    sessionStillValid,
    now = () => Date.now(),
    recheckMs = SESSION_RECHECK_MS,
    retryMs = SESSION_RETRY_MS,
  },
) {
  const schedule = (delay) => {
    socket.sessionExpiryTimer = setTimeout(
      // eslint-disable-next-line no-use-before-define
      check,
      Math.min(Math.max(0, delay), MAX_TIMER_MS),
    );
  };

  async function check() {
    socket.sessionExpiryTimer = null;
    if (!socket.connected) return;

    // A split wait that has not reached the expiry yet.
    const left = expiresAt - now();
    if (left > 0) {
      schedule(left);
      return;
    }

    let valid;
    try {
      valid = await sessionStillValid();
    } catch {
      if (socket.connected) schedule(retryMs);
      return;
    }

    if (!socket.connected) return;
    if (valid === true) {
      schedule(recheckMs);
    } else {
      socket.disconnect(true);
    }
  }

  schedule(expiresAt - now());
}

function stopSocketSessionExpiry(socket) {
  if (socket.sessionExpiryTimer) {
    clearTimeout(socket.sessionExpiryTimer);
    socket.sessionExpiryTimer = null;
  }
}

module.exports = {
  SESSION_RECHECK_MS,
  SESSION_RETRY_MS,
  watchSocketSessionExpiry,
  stopSocketSessionExpiry,
};

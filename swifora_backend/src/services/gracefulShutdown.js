// Orderly stop on SIGTERM/SIGINT (systemd restart, Ctrl+C).
//
// `server.close()` on its own only stops accepting new connections and then
// waits for every open one to end. Socket.IO clients (the apps and the
// dashboard) and keep-alive HTTP connections never end by themselves, so the
// old handler waited until systemd killed the process (TimeoutStopSec).
//
// Here, in order: stop the background timers, stop accepting connections,
// close the Socket.IO clients and idle keep-alive connections, give requests
// already running a short grace to finish, cut what is left, close MongoDB,
// exit. A timer exits anyway after `forceExitMs` should any step hang.

const DEFAULT_GRACE_MS = 3000;
const DEFAULT_FORCE_EXIT_MS = 10000;

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise.then(() => true, () => true),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

function errorLine(error) {
  return String(error?.message || error).split('\n')[0];
}

/**
 * @param {object} options
 * @param {() => import('http').Server | null} options.getServer
 * @param {() => import('socket.io').Server | null} [options.getIo]
 * @param {Array<{ name: string, stop: () => unknown }>} [options.tasks]
 *   background work to stop first (intervals, change streams)
 * @param {() => Promise<unknown>} [options.closeDatabase]
 * @param {number} [options.graceMs] how long running requests may finish
 * @param {number} [options.forceExitMs] safety net: exit(1) after this
 * @param {(code: number) => void} [options.exit]
 * @param {{ log: Function, error: Function }} [options.log]
 * @returns {(signal?: string) => Promise<number>} resolves with the exit code
 */
function createGracefulShutdown({
  getServer,
  getIo = () => null,
  tasks = [],
  closeDatabase = async () => {},
  graceMs = DEFAULT_GRACE_MS,
  forceExitMs = DEFAULT_FORCE_EXIT_MS,
  exit = (code) => process.exit(code),
  log = console,
}) {
  let running = null;

  const run = async (signal) => {
    const startedAt = Date.now();
    log.log(`${signal || 'Shutdown'} received; shutting down`);

    const forceTimer = setTimeout(() => {
      log.error(`Shutdown still running after ${Math.round(forceExitMs / 1000)}s; forcing exit`);
      exit(1);
    }, forceExitMs);

    // 1. Background timers and the change stream: nothing new starts.
    for (const task of tasks) {
      try {
        await task.stop();
      } catch (error) {
        log.error(`Stopping ${task.name} failed:`, errorLine(error));
      }
    }

    // 2. HTTP: stop accepting, drop idle keep-alive connections.
    const server = getServer();
    let serverClosed = Promise.resolve();
    if (server && server.listening) {
      serverClosed = new Promise((resolve) => {
        server.close(() => resolve());
      });
    }
    server?.closeIdleConnections?.();

    // 3. Socket.IO: disconnect every client and close the engine (websocket
    // and polling transports). Its own `httpServer.close()` call is
    // harmless: the server is already closing.
    const io = getIo();
    if (io) {
      io.close().catch((error) => {
        log.error('Closing Socket.IO failed:', errorLine(error));
      });
    }

    // 4. Requests already running get `graceMs`; then the rest is cut. A
    // keep-alive connection whose request ends meanwhile turns idle and is
    // closed on the next pass.
    const idleSweep = setInterval(() => server?.closeIdleConnections?.(), 100);
    const drained = await withTimeout(serverClosed, graceMs);
    clearInterval(idleSweep);
    if (!drained) {
      log.error('Open HTTP connections after grace; closing them');
      server?.closeAllConnections?.();
      await withTimeout(serverClosed, 1000);
    }

    // 5. MongoDB (mongoose and the admin session store share one client).
    try {
      await closeDatabase();
    } catch (error) {
      log.error('Closing MongoDB failed:', errorLine(error));
    }

    clearTimeout(forceTimer);
    log.log(`Shutdown complete in ${Date.now() - startedAt}ms`);
    exit(0);
    return 0;
  };

  return function shutdown(signal) {
    // A second signal while stopping changes nothing: the first run (and its
    // safety-net timer) is already under way.
    if (!running) running = run(signal);
    return running;
  };
}

module.exports = {
  DEFAULT_FORCE_EXIT_MS,
  DEFAULT_GRACE_MS,
  createGracefulShutdown,
};

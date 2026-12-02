// SIGTERM must finish in seconds even with Socket.IO clients and keep-alive
// connections open (systemd used to wait the full TimeoutStopSec and kill).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { createGracefulShutdown } = require('../src/services/gracefulShutdown');

const quietLog = { log() {}, error() {} };

async function startServer(handler) {
  const server = http.createServer(handler);
  const io = new Server(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, io, port: server.address().port };
}

// A raw Engine.IO websocket, as the apps keep open all day.
function openWebSocket(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    const closed = new Promise((done) => ws.addEventListener('close', () => done()));
    ws.addEventListener('message', () => resolve({ ws, closed }), { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
}

function get(port, agent, path = '/') {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, agent }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

test('shutdown closes sockets, keep-alive connections, timers and the database, then exits 0', async () => {
  const { server, io, port } = await startServer((req, res) => {
    if (req.url === '/slow') {
      setTimeout(() => res.end('slow done'), 300);
      return;
    }
    res.end('ok');
  });

  const { ws, closed: wsClosed } = await openWebSocket(port);
  const agent = new http.Agent({ keepAlive: true });
  assert.equal((await get(port, agent)).body, 'ok'); // idle keep-alive socket
  const slow = get(port, agent, '/slow'); // still running at SIGTERM

  let ticks = 0;
  const interval = setInterval(() => { ticks += 1; }, 5);
  const order = [];
  const exits = [];

  const shutdown = createGracefulShutdown({
    getServer: () => server,
    getIo: () => io,
    tasks: [{
      name: 'interval',
      stop: () => {
        clearInterval(interval);
        order.push('tasks');
      },
    }],
    closeDatabase: async () => { order.push('database'); },
    exit: (code) => exits.push(code),
    log: quietLog,
  });

  const started = Date.now();
  await new Promise((r) => setTimeout(r, 30));
  const code = await shutdown('SIGTERM');
  const elapsed = Date.now() - started;

  assert.equal(code, 0);
  assert.deepEqual(exits, [0]);
  assert.ok(elapsed < 2500, `took ${elapsed}ms`);
  assert.equal(server.listening, false);
  assert.deepEqual(order, ['tasks', 'database']);
  assert.deepEqual(await slow, { status: 200, body: 'slow done' }, 'running request finished');

  await wsClosed;
  assert.equal(ws.readyState, WebSocket.CLOSED);
  const ticksAfter = ticks;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ticks, ticksAfter, 'interval stopped');
  agent.destroy();
});

test('a request that outlives the grace is cut, and exit still comes', async () => {
  const { server, io, port } = await startServer(() => {}); // never answers
  const hanging = get(port, new http.Agent()).catch((error) => error);
  await new Promise((r) => setTimeout(r, 50));
  const exits = [];

  const started = Date.now();
  await createGracefulShutdown({
    getServer: () => server,
    getIo: () => io,
    graceMs: 200,
    exit: (code) => exits.push(code),
    log: quietLog,
  })('SIGTERM');

  assert.ok(Date.now() - started < 1500);
  assert.deepEqual(exits, [0]);
  assert.ok(await hanging instanceof Error, 'hanging request was closed');
});

test('a step that hangs is cut by the safety-net exit(1)', async () => {
  const { server, io } = await startServer((req, res) => res.end());
  const exits = [];
  let release;

  const shutdown = createGracefulShutdown({
    getServer: () => server,
    getIo: () => io,
    closeDatabase: () => new Promise((resolve) => { release = resolve; }),
    forceExitMs: 150,
    exit: (code) => exits.push(code),
    log: quietLog,
  });

  const done = shutdown('SIGTERM');
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(exits, [1]);
  release();
  await done;
});

test('a second signal does not start a second shutdown', async () => {
  const { server, io } = await startServer((req, res) => res.end());
  let stops = 0;
  const exits = [];
  const shutdown = createGracefulShutdown({
    getServer: () => server,
    getIo: () => io,
    tasks: [{ name: 'count', stop: () => { stops += 1; } }],
    exit: (code) => exits.push(code),
    log: quietLog,
  });

  const first = shutdown('SIGTERM');
  const second = shutdown('SIGINT');
  assert.equal(first, second);
  await first;
  assert.equal(stops, 1);
  assert.deepEqual(exits, [0]);
});

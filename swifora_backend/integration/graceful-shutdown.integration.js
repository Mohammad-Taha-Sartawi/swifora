// The real server (src/index.js) with MongoDB, live updates, an open
// Socket.IO websocket and a keep-alive HTTP connection stops within seconds
// of SIGTERM and exits 0 (systemd used to wait 30s and kill it).
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const backendRoot = path.join(__dirname, '..');
let replSet;
let child;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: {
      version: '8.2.6',
      downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries'),
    },
  });
});

after(async () => {
  if (child && child.exitCode === null) child.kill('SIGKILL');
  if (replSet) await replSet.stop();
});

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function get(port, agent, urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: urlPath, agent }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    }).on('error', reject);
  });
}

test('SIGTERM stops the real server in a few seconds with exit code 0', async () => {
  const port = await freePort();
  // On Windows a real SIGTERM cannot be caught, so the child raises it on
  // itself when asked over IPC; on Linux (production) it is a real signal.
  const harness = [
    `require(${JSON.stringify(path.join(backendRoot, 'src', 'index.js'))});`,
    "process.on('message', (m) => { if (m === 'SIGTERM') process.emit('SIGTERM', 'SIGTERM'); });",
  ].join('\n');

  child = spawn(process.execPath, ['-e', harness], {
    cwd: backendRoot,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      MONGODB_URI: replSet.getUri('swifora_shutdown'),
      JWT_SECRET: crypto.randomBytes(32).toString('hex'),
      SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
      PASSWORD_RECOVERY_SECRET: crypto.randomBytes(32).toString('hex'),
    },
  });

  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });

  const waitForOutput = async (pattern, ms = 60000) => {
    const started = Date.now();
    while (!pattern.test(output)) {
      if (child.exitCode !== null) throw new Error(`server exited early:\n${output}`);
      if (Date.now() - started > ms) throw new Error(`timed out waiting for ${pattern}:\n${output}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  await waitForOutput(/Server running on/);
  await waitForOutput(/Live updates started/);

  // What production has open at restart time: an app's websocket and a
  // keep-alive connection from nginx.
  const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
  await new Promise((resolve, reject) => {
    ws.addEventListener('message', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const wsClosed = new Promise((resolve) => ws.addEventListener('close', resolve));
  const agent = new http.Agent({ keepAlive: true });
  assert.equal(await get(port, agent, '/api/health'), 200);

  const started = Date.now();
  if (process.platform === 'win32') child.send('SIGTERM');
  else child.kill('SIGTERM');

  const result = await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 10000)),
  ]);
  const elapsed = Date.now() - started;
  agent.destroy();

  assert.notEqual(result, 'timeout', `server still running 10s after SIGTERM:\n${output}`);
  assert.deepEqual(result, { code: 0, signal: null }, output);
  assert.ok(elapsed < 5000, `shutdown took ${elapsed}ms`);
  assert.match(output, /SIGTERM received; shutting down/);
  assert.match(output, /Shutdown complete in \d+ms/);
  assert.doesNotMatch(output, /forcing exit/);
  await wsClosed;
});

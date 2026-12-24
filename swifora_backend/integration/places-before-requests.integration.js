// The real server (src/index.js) started on a database where the owner added
// a village: no app request is answered before his places are read, so the
// village is in the first list a phone gets after a restart. A first reading
// that fails does not keep the app closed.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const { seedLocationCatalog } = require('../src/services/locationCatalog');
const { addPlace } = require('../src/services/placeChanges');

const backendRoot = path.join(__dirname, '..');
const VILLAGE = 'خربة الانتظار';
let replSet;
let child;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
});

afterEach(async () => {
  if (child && child.exitCode === null) {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
  }
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

after(async () => {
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

/** Starts the server on [uri] and asks for the places until it answers. */
async function firstList(uri) {
  const port = await freePort();
  child = spawn(process.execPath, [path.join(backendRoot, 'src', 'index.js')], {
    cwd: backendRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      MONGODB_URI: uri,
      JWT_SECRET: crypto.randomBytes(32).toString('hex'),
      SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
      PASSWORD_RECOVERY_SECRET: crypto.randomBytes(32).toString('hex'),
    },
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const started = Date.now();
  while (Date.now() - started < 180000) {
    if (child.exitCode !== null) throw new Error(`server exited early:\n${output}`);
    const res = await fetch(`http://127.0.0.1:${port}/api/locations/governorates`).catch(() => null);
    if (res?.status === 200) return { list: await res.json(), output: () => output };
    if (res) assert.equal((await res.json()).code, 'DATABASE_UNAVAILABLE');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`no answer:\n${output}`);
}

test('the first list after a restart has the village the owner added', async () => {
  const uri = replSet.getUri('swifora_places_first');
  await mongoose.connect(uri);
  await seedLocationCatalog();
  await addPlace({ governorate: 'نابلس', name: VILLAGE });
  const { list } = await firstList(uri);
  const cities = list.find((row) => row.name === 'Nablus').cities.map((city) => city.native);
  assert.ok(cities.includes(VILLAGE));
});

test('his places cannot be read: said in the log, and the app opens with the shipped list', async () => {
  const uri = replSet.getUri('swifora_places_broken');
  await mongoose.connect(uri);
  await seedLocationCatalog();
  // A view that fails when it is read.
  const { db } = mongoose.connection;
  await db.dropCollection('placechanges').catch(() => {});
  await db.createCollection('placechanges', { viewOn: 'location_governorates', pipeline: [{ $project: { broken: { $toInt: '$name' } } }] });
  const { list, output } = await firstList(uri);
  assert.equal(list.length, 16);
  assert.match(output(), /Place changes not read/);
});

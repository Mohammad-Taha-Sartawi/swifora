// The nightly copy on the server itself (deployment/mongodb/
// swifora-mongo-backup), run for real with a stand-in for mongodump: the
// database, the uploads and the drivers' documents, kept 14 days (the
// owner, 2026-12-23). And /app/ sent compressed by nginx.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEPLOYMENT = path.resolve(__dirname, '..', '..', 'deployment');
const SCRIPT = path.join(DEPLOYMENT, 'mongodb', 'swifora-mongo-backup');
const BASH = (process.platform === 'win32'
  ? ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe']
  : ['/bin/bash', '/usr/bin/bash']).find((file) => fs.existsSync(file));
const skip = BASH ? false : 'bash is not available';
// As Git Bash reads them: /c/... (tar takes "C:" for a host name).
const unix = (file) => file.split(path.sep).join('/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
const DAY = 24 * 60 * 60 * 1000;

function server() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-mongo-backup-'));
  const dirs = Object.fromEntries(['bin', 'etc', 'data', 'out', 'seen'].map((name) => [name, path.join(root, name)]));
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir);
  for (const [folder, file] of [['uploads', 'item.jpg'], ['provider-documents', 'licence.jpg']]) {
    fs.mkdirSync(path.join(dirs.data, folder));
    fs.writeFileSync(path.join(dirs.data, folder, file), folder);
  }
  fs.writeFileSync(path.join(dirs.etc, 'mongodb-local.env'), "MONGO_ROOT_USER=root1\nMONGO_ROOT_PASSWORD='p4ss'\n");
  fs.writeFileSync(path.join(dirs.bin, 'mongodump'), `#!/usr/bin/env bash
for arg; do case $arg in --archive=*) out=\${arg#--archive=};; --config=*) cfg=\${arg#--config=};; esac; done
echo "$*" > "$SEEN/args"; cat "$cfg" > "$SEEN/config"
[[ -n \${FAKE_FAIL:-} ]] && exit 3
echo dump > "$out"
`, { mode: 0o755 });
  const status = path.join(root, 'status', 'status.json');
  const said = () => JSON.parse(fs.readFileSync(status, 'utf8'));
  const run = (env = {}) => spawnSync(BASH, [unix(SCRIPT)], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${unix(dirs.bin)}:/usr/bin:/bin:${process.env.PATH}`,
      SWIFORA_ETC_DIRS: unix(dirs.etc),
      SWIFORA_DATA_DIRS: `${unix(path.join(root, 'none'))} ${unix(dirs.data)}`,
      SWIFORA_MONGO_BACKUP_DIR: unix(dirs.out),
      SWIFORA_BACKUP_FREE_KB: '1',
      SWIFORA_BACKUP_STATUS: unix(status),
      SEEN: unix(dirs.seen),
      ...env,
    },
  });
  const files = () => fs.readdirSync(dirs.out).sort();
  return { ...dirs, root, run, files, status, said };
}

test('the nightly copy holds the database, the uploads and the documents, for 14 days', { skip }, () => {
  const s = server();
  for (const [name, days] of [['stars_delivery-old.archive.gz', 16], ['files-old.tar.gz', 16], ['files-new.tar.gz', 10], ['notes.txt', 90], ['daily-old.archive.gz', 16], ['pre-deploy-old.archive.gz', 90]]) {
    fs.writeFileSync(path.join(s.out, name), 'x');
    const time = new Date(Date.now() - days * DAY);
    fs.utimesSync(path.join(s.out, name), time, time);
  }
  const result = s.run();
  assert.equal(result.status, 0, result.stderr);
  const files = s.files();
  const dump = files.find((name) => /^stars_delivery-\d{8}-\d{6}\.archive\.gz$/.test(name));
  const archive = files.find((name) => /^files-\d{8}-\d{6}\.tar\.gz$/.test(name));
  assert.deepEqual(files, [archive, 'files-new.tar.gz', 'notes.txt', 'pre-deploy-old.archive.gz', dump].sort(), 'old nightly copies gone, hand-made ones kept, no work folder left');
  const listed = spawnSync(BASH, ['-c', 'tar -tzf "$1"', '-', unix(path.join(s.out, archive))], { encoding: 'utf8' });
  assert.match(listed.stdout, /^uploads\/item\.jpg$/m);
  assert.match(listed.stdout, /^provider-documents\/licence\.jpg$/m);
  // The password is never on a command line.
  assert.doesNotMatch(fs.readFileSync(path.join(s.seen, 'args'), 'utf8'), /p4ss/);
  assert.match(fs.readFileSync(path.join(s.seen, 'config'), 'utf8'), /root1:p4ss@127\.0\.0\.1/);
  if (process.platform !== 'win32') {
    for (const name of [dump, archive]) assert.equal(fs.statSync(path.join(s.out, name)).mode & 0o777, 0o600);
  }
});

test('a failed dump leaves nothing; missing files or room fail loudly after the database', { skip }, () => {
  const failed = server();
  assert.notEqual(failed.run({ FAKE_FAIL: '1' }).status, 0);
  assert.deepEqual(failed.files(), []);

  const full = server();
  const noRoom = full.run({ SWIFORA_BACKUP_FREE_KB: '99999999999999' });
  assert.notEqual(noRoom.status, 0);
  assert.match(noRoom.stderr, /not enough free disk space/);
  assert.equal(full.files().length, 1);

  const missing = server();
  fs.rmSync(path.join(missing.data, 'uploads'), { recursive: true });
  const result = missing.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no uploads folder/);
  assert.equal(missing.files().length, 1);
});

test('each run leaves the dashboard its time, result and size', { skip }, () => {
  const s = server();
  assert.equal(s.run().status, 0);
  const good = s.said();
  assert.deepEqual(Object.keys(good), ['result', 'at', 'lastGoodAt', 'lastGoodBytes']);
  const kept = s.files().reduce((sum, name) => sum + fs.statSync(path.join(s.out, name)).size, 0);
  assert.deepEqual([good.result, good.lastGoodAt, good.lastGoodBytes], ['ok', good.at, kept]);
  if (process.platform !== 'win32') assert.equal(fs.statSync(s.status).mode & 0o777, 0o644);

  fs.writeFileSync(s.status, JSON.stringify({ ...good, at: '2026-12-23T00:15:09Z', lastGoodAt: '2026-12-23T00:15:09Z' }));
  assert.notEqual(s.run({ FAKE_FAIL: '1' }).status, 0);
  assert.deepEqual({ ...s.said(), at: '' }, { result: 'failed', at: '', lastGoodAt: '2026-12-23T00:15:09Z', lastGoodBytes: kept });
  assert.equal(s.files().filter((name) => name.startsWith('.work')).length, 0);

  // Even before the work starts, and with no earlier word of one.
  const bare = server();
  fs.rmSync(path.join(bare.etc, 'mongodb-local.env'));
  assert.notEqual(bare.run().status, 0);
  assert.deepEqual({ ...bare.said(), at: '' }, { result: 'failed', at: '', lastGoodAt: null, lastGoodBytes: 0 });
});

test('it is mode 0600 by its umask, runs nightly, and /app/ is sent compressed', () => {
  assert.match(fs.readFileSync(SCRIPT, 'utf8'), /^umask 077\b/m);
  assert.doesNotMatch(fs.readFileSync(SCRIPT, 'utf8'), /\r/);
  assert.match(
    fs.readFileSync(path.join(DEPLOYMENT, 'mongodb', 'swifora-mongo-backup.cron'), 'utf8'),
    /^15 0 \* \* \* root \/usr\/local\/sbin\/swifora-mongo-backup\b/m,
  );
  const nginx = fs.readFileSync(path.join(DEPLOYMENT, 'nginx', 'swifora.conf'), 'utf8');
  const app = nginx.slice(nginx.indexOf('location ^~ /app/'), nginx.indexOf('location / {'));
  assert.match(app, /gzip on;/);
  const types = app.match(/gzip_types ([^;]+);/)[1].split(/\s+/);
  for (const type of ['application/javascript', 'application/wasm', 'application/json', 'text/css', 'font/otf', 'font/ttf']) {
    assert.ok(types.includes(type), type);
  }
});

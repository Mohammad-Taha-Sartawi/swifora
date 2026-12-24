// The nightly backup script (deployment/backup/swifora-backup), run for real
// with stand-ins for mongodump, restic and node that record what they were
// asked to do. Configuration directories and the state folder are moved
// into a temporary folder through SWIFORA_ETC_DIRS / SWIFORA_BACKUP_STATE_DIR.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '..', '..', 'deployment', 'backup', 'swifora-backup');

function findBash() {
  const candidates = process.platform === 'win32'
    ? ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe']
    : ['/bin/bash', '/usr/bin/bash'];
  return candidates.find((file) => fs.existsSync(file)) || null;
}
const BASH = findBash();
const skip = BASH ? false : 'bash is not available';

/** Forward slashes, which both Git Bash and Linux bash read. */
const unix = (file) => file.split(path.sep).join('/');

const FAKES = {
  mongodump: `#!/usr/bin/env bash
for arg; do case $arg in --archive=*) out=\${arg#--archive=};; --config=*) cfg=\${arg#--config=};; esac; done
echo "mongodump $* | $(cat "$cfg")" >> "$FAKE_LOG"
[[ -n \${FAKE_MONGODUMP_FAIL:-} ]] && exit 3
echo dump > "$out"
`,
  restic: `#!/usr/bin/env bash
echo "restic $*" >> "$FAKE_LOG"
if [[ $1 == backup ]]; then
  for arg; do [[ -d $arg && $arg == */staging ]] && echo "staging holds: $(ls "$arg" | tr '\\n' ' ')" >> "$FAKE_LOG"; done
fi
exit 0
`,
  node: `#!/usr/bin/env bash
echo "node $* | to=\${BACKUP_ALERT_TO:-}" >> "$FAKE_LOG"
`,
};

/**
 * A server laid out under [etcName] (swifora or stars-delivery) with the
 * given backend environment lines. Returns paths and a run(args) helper.
 */
function server({ etcName = 'swifora', appEnv = [], backupEnv = [], mongoLocal = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-backup-'));
  const bin = path.join(root, 'bin');
  const etc = path.join(root, 'etc', etcName);
  const otherEtc = path.join(root, 'etc', etcName === 'swifora' ? 'stars-delivery' : 'swifora');
  const state = path.join(root, 'state');
  const status = path.join(root, 'status', 'status.json');
  const docs = path.join(root, 'provider-docs-store');
  const uploads = path.join(root, 'uploads-store');
  const app = path.join(root, 'app');
  const log = path.join(root, 'calls.log');
  for (const dir of [bin, etc, docs, uploads, app]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(docs, 'licence.jpg'), 'x');
  fs.writeFileSync(path.join(uploads, 'ad.png'), 'x');
  for (const [name, body] of Object.entries(FAKES)) {
    fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  }
  const passwordFile = path.join(etc, 'backup-restic-password');
  fs.writeFileSync(passwordFile, 'restic-secret\n');
  fs.writeFileSync(path.join(etc, 'backup.env'), [
    `RESTIC_REPOSITORY=${unix(path.join(root, 'repo'))}`,
    `RESTIC_PASSWORD_FILE=${unix(passwordFile)}`,
    `NODE_BIN=${unix(path.join(bin, 'node'))}`,
    `APP_DIR=${unix(app)}`,
    `UPLOADS_DIR=${unix(uploads)}`,
    'BACKUP_ALERT_TO=ops@example.test',
    ...backupEnv,
    '',
  ].join('\n'));
  const envName = etcName === 'swifora' ? 'swifora.env' : 'stars-delivery.env';
  fs.writeFileSync(path.join(etc, envName), [
    'MONGODB_URI="mongodb://app:apppw@127.0.0.1:27017/stars_delivery?replicaSet=rs0&authSource=admin"',
    'SMTP_FROM=Swifora <no-reply@swifora.com>',
    `PROVIDER_DOCUMENTS_DIR=${unix(docs)}`,
    ...appEnv,
    '',
  ].join('\n'));
  if (mongoLocal) {
    fs.writeFileSync(path.join(etc, 'mongodb-local.env'), 'MONGO_ROOT_USER=swifora_root\nMONGO_ROOT_PASSWORD=rootpw\n');
  }

  function run(args = [], extraEnv = {}) {
    if (fs.existsSync(log)) fs.rmSync(log);
    const result = spawnSync(BASH, [unix(SCRIPT), ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${unix(bin)}:/usr/bin:/bin:${process.env.PATH}`,
        SWIFORA_ETC_DIRS: `${unix(etc)} ${unix(otherEtc)}`,
        SWIFORA_BACKUP_STATE_DIR: unix(state),
        SWIFORA_BACKUP_STATUS: unix(status),
        FAKE_LOG: unix(log),
        ...extraEnv,
      },
    });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
    return { ...result, calls };
  }

  const said = () => JSON.parse(fs.readFileSync(status, 'utf8'));
  return { root, etc, state, status, said, docs, uploads, run, stamp: path.join(state, 'last-backup') };
}

test('a server under the earlier stars-delivery names is backed up whole', { skip }, () => {
  const s = server({ etcName: 'stars-delivery' });
  const { status, stderr, calls } = s.run();
  assert.equal(status, 0, stderr);

  // The database, with the local root account, through a private file.
  const dump = calls.find((line) => line.startsWith('mongodump '));
  assert.match(dump, /--db=stars_delivery /);
  assert.match(dump, /uri: "mongodb:\/\/swifora_root:rootpw@127\.0\.0\.1:27017\/\?replicaSet=rs0&authSource=admin"/);
  assert.doesNotMatch(dump.split(' | ')[0], /rootpw/, 'the password is not on the command line');

  // One encrypted snapshot: the dump, the documents, the images, the settings.
  const backup = calls.find((line) => line.startsWith('restic backup '));
  assert.match(backup, /--tag swifora-app/);
  assert.match(backup, /\/staging /);
  assert.match(backup, /provider-docs-store/);
  assert.match(backup, /uploads-store/);
  assert.match(backup, /etc\/stars-delivery/);
  assert.match(backup, /--exclude \S*backup-restic-password/);
  const staged = calls.find((line) => line.startsWith('staging holds: '));
  assert.match(staged, /database\.archive\.gz/);
  assert.match(staged, /contents\.txt/);
  assert.doesNotMatch(staged, /mongodump\.yaml/, 'the database password is not kept in the backup');

  assert.ok(calls.some((line) => /^restic forget --tag swifora-app --prune --keep-daily 14 --keep-weekly 8 --keep-monthly 6$/.test(line)));
  assert.ok(fs.existsSync(s.stamp), 'a successful run is recorded');
  assert.equal(fs.existsSync(path.join(s.state, 'staging')), false, 'the staging copy is removed');
  // Still on this server's disk: said on every run.
  assert.match(stderr, /backups are on this server's disk only/);
});

test('a server moved to /etc/swifora, on its own database address, works the same', { skip }, () => {
  const s = server({ etcName: 'swifora', mongoLocal: false });
  const { status, stderr, calls } = s.run();
  assert.equal(status, 0, stderr);
  assert.match(calls.find((line) => line.startsWith('mongodump ')), /uri: "mongodb:\/\/app:apppw@127\.0\.0\.1:27017\/stars_delivery\?replicaSet=rs0&authSource=admin"/);
  assert.match(calls.find((line) => line.startsWith('restic backup ')), /etc\/swifora/);
});

test('a failed database dump fails the run and backs up nothing', { skip }, () => {
  const s = server();
  const { status, calls } = s.run([], { FAKE_MONGODUMP_FAIL: '1' });
  assert.notEqual(status, 0);
  assert.equal(calls.some((line) => line.startsWith('restic backup')), false);
  assert.equal(fs.existsSync(s.stamp), false);
});

test('a documents folder that is configured but missing fails the run', { skip }, () => {
  const s = server();
  fs.rmSync(s.docs, { recursive: true });
  const { status, stderr, calls } = s.run();
  assert.notEqual(status, 0);
  assert.match(stderr, /PROVIDER_DOCUMENTS_DIR .* does not exist/);
  assert.equal(calls.some((line) => line.startsWith('restic backup')), false);
});

test('the daily check emails an alert only when the last backup is too old', { skip }, () => {
  const s = server();
  // Never backed up.
  let run = s.run(['--check-age']);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.calls.join('\n'), /^node \S+backupAlert\.js late --env-file \S+swifora\.env --last none --max-age-hours 26 --host \S+ --local-repository \| to=ops@example\.test$/m);

  // Backed up an hour ago: quiet.
  fs.mkdirSync(s.state, { recursive: true });
  fs.writeFileSync(s.stamp, '');
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(s.stamp, hourAgo, hourAgo);
  run = s.run(['--check-age']);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.calls, []);

  // Two days ago: alert, with the time of that backup.
  const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
  fs.utimesSync(s.stamp, twoDaysAgo, twoDaysAgo);
  run = s.run(['--check-age']);
  assert.match(run.calls.join('\n'), / late .*--last \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ /);
});

test('a failed run (systemd OnFailure) emails the failure alert', { skip }, () => {
  const s = server({ backupEnv: ['RESTIC_REPOSITORY=b2:bucket:swifora-app'] });
  const { status, stderr, calls } = s.run(['--alert-failed']);
  assert.equal(status, 0, stderr);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /backupAlert\.js failed /);
  assert.doesNotMatch(calls[0], /--local-repository/, 'off-server storage is not reported as local');
});

test('systemd runs the backup nightly and the alert on failure', () => {
  const dir = path.resolve(__dirname, '..', '..', 'deployment', 'backup');
  const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
  assert.match(read('swifora-backup.service'), /^OnFailure=swifora-backup-alert\.service$/m);
  assert.match(read('swifora-backup.service'), /^ExecStart=\/usr\/local\/sbin\/swifora-backup$/m);
  assert.match(read('swifora-backup-alert.service'), /^ExecStart=\/usr\/local\/sbin\/swifora-backup --alert-failed$/m);
  assert.match(read('swifora-backup-check.service'), /^ExecStart=\/usr\/local\/sbin\/swifora-backup --check-age$/m);
  assert.match(read('swifora-backup.timer'), /^OnCalendar=\*-\*-\* 00:30:00 UTC$/m);
  assert.match(read('swifora-backup.timer'), /^Persistent=true$/m);
  assert.match(read('swifora-backup-check.timer'), /^OnCalendar=\*-\*-\* 06:00:00 UTC$/m);
  // The template keeps secrets blank.
  assert.match(read('backup.env.example'), /^BACKUP_ALERT_TO=$/m);
  assert.doesNotMatch(read('backup.env.example'), /^(B2_ACCOUNT_KEY|AWS_SECRET_ACCESS_KEY)=\S/m);
});

test('the database setup works under either configuration folder', () => {
  const root = path.resolve(__dirname, '..', '..', 'deployment');
  const install = fs.readFileSync(path.join(root, 'mongodb', 'install-mongodb.sh'), 'utf8');
  assert.match(install, /for dir in \/etc\/swifora \/etc\/stars-delivery; do/);
  assert.doesNotMatch(install, /^SECRETS=\/etc\/stars-delivery/m, 'no fixed earlier path');
  // The backend starts after the local database.
  const unit = fs.readFileSync(path.join(root, 'systemd', 'swifora.service'), 'utf8');
  assert.match(unit, /^After=network-online\.target mongod\.service\r?$/m);
});

test('each run leaves the dashboard its time, result and size, and nothing else', { skip }, () => {
  const s = server();
  assert.equal(s.run().status, 0);
  const good = s.said();
  assert.deepEqual(Object.keys(good), ['result', 'at', 'lastGoodAt', 'lastGoodBytes']);
  assert.equal(good.result, 'ok');
  assert.equal(good.lastGoodAt, good.at);
  assert.ok(good.lastGoodBytes > 0);
  assert.ok(!fs.existsSync(`${s.status}.new`));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(s.status).mode & 0o777, 0o644, 'the backend runs as another user');
    assert.equal(fs.statSync(path.dirname(s.status)).mode & 0o777, 0o755);
  }

  // A run that fails says so and keeps the last good one; looking at the
  // backups or sending an alert is not a run.
  fs.writeFileSync(s.status, JSON.stringify({ ...good, lastGoodAt: '2026-12-23T00:16:00Z', at: '2026-12-23T00:16:00Z' }));
  s.run(['--list']);
  s.run(['--alert-failed']);
  assert.equal(s.said().result, 'ok');
  assert.notEqual(s.run([], { FAKE_MONGODUMP_FAIL: '1' }).status, 0);
  const failed = s.said();
  assert.equal(failed.result, 'failed');
  assert.equal(failed.lastGoodAt, '2026-12-23T00:16:00Z');
  assert.equal(failed.lastGoodBytes, good.lastGoodBytes);
  assert.equal(fs.existsSync(path.join(s.state, 'staging')), false);
});

test('a server whose settings are missing is written down as failed, with no last good one', { skip }, () => {
  const s = server();
  fs.rmSync(path.join(s.etc, 'backup.env'));
  assert.notEqual(s.run().status, 0);
  const { result, lastGoodAt, lastGoodBytes } = s.said();
  assert.deepEqual({ result, lastGoodAt, lastGoodBytes }, { result: 'failed', lastGoodAt: null, lastGoodBytes: 0 });
});

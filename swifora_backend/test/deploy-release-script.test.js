// deployment/release/deploy-release.sh, run for real (bash) against a
// release folder in a temporary directory, with npm, sudo, systemctl and
// curl replaced by fakes. Review finding 17 (2026-12-04): each release's
// links (the unit's working folder, the persistent uploads) were made by
// hand, and nothing went back to the previous release if a new one did not
// come up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '..', '..', 'deployment', 'release', 'deploy-release.sh');

function findBash() {
  const candidates = process.platform === 'win32'
    ? ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe']
    : ['/bin/bash', '/usr/bin/bash'];
  return candidates.find((file) => fs.existsSync(file)) || null;
}
const BASH = findBash();
const skip = BASH ? false : 'bash is not available';
const unix = (file) => file.split(path.sep).join('/');

const FAKES = {
  npm: '#!/usr/bin/env bash\necho "npm $* in $(basename "$PWD")" >> "$FAKE_LOG"\necho "added 1 package"\n',
  sudo: '#!/usr/bin/env bash\n"$@"\n',
  systemctl: '#!/usr/bin/env bash\necho "systemctl $*" >> "$FAKE_LOG"\nexit 0\n',
  curl: '#!/usr/bin/env bash\ncurrent=$(readlink "$STARS_BASE/current")\necho "curl $current" >> "$FAKE_LOG"\n[[ $current == *"${FAKE_BROKEN:-none}"* ]] && exit 7\nexit 0\n',
};

function server() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-deploy-'));
  const base = path.join(root, 'opt');
  const bin = path.join(root, 'bin');
  const uploads = path.join(root, 'uploads');
  const log = path.join(root, 'calls.log');
  for (const dir of [base, bin, uploads]) fs.mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(FAKES)) fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  const release = (sha) => {
    fs.mkdirSync(path.join(base, 'releases', sha, 'swifora_backend', 'src'), { recursive: true });
    return path.join(base, 'releases', sha);
  };
  function run(args, extraEnv = {}) {
    if (fs.existsSync(log)) fs.rmSync(log);
    const result = spawnSync(BASH, [unix(SCRIPT), ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${unix(bin)}:/usr/bin:/bin:${process.env.PATH}`,
        MSYS: 'winsymlinks:nativestrict',
        STARS_BASE: unix(base),
        STARS_UPLOADS: unix(uploads),
        STARS_HEALTH_TRIES: '2',
        STARS_HEALTH_WAIT: '0',
        // Git Bash puts its own folders (with a real curl) first in PATH.
        STARS_CURL: unix(path.join(bin, 'curl')),
        FAKE_LOG: unix(log),
        ...extraEnv,
      },
    });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
    return { ...result, calls };
  }
  const current = () => fs.readlinkSync(path.join(base, 'current')).replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  return { base, uploads, release, run, current };
}

test('prepare makes the links each release needs and installs the dependencies', { skip }, () => {
  const s = server();
  const dir = s.release('aaaaaaa');
  const result = s.run(['prepare', 'aaaaaaa']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(path.basename(fs.readlinkSync(path.join(dir, 'stars_delivery_backend')).replace(/[\\/]+$/, '')), 'swifora_backend');
  assert.equal(path.resolve(fs.readlinkSync(path.join(dir, 'swifora_backend', 'uploads'))), path.resolve(s.uploads));
  assert.deepEqual(result.calls, ['npm ci --omit=dev --no-audit --no-fund in swifora_backend']);
  // Again: nothing to redo, nothing broken.
  assert.equal(s.run(['prepare', 'aaaaaaa']).status, 0);
});

test('switch puts the release live, and goes back when it does not come up', { skip }, () => {
  const s = server();
  for (const sha of ['aaaaaaa', 'bbbbbbb', 'ccccccc']) {
    s.release(sha);
    assert.equal(s.run(['prepare', sha]).status, 0);
  }
  assert.equal(s.run(['switch', 'aaaaaaa']).status, 0);
  assert.equal(s.current(), 'aaaaaaa');

  const good = s.run(['switch', 'bbbbbbb']);
  assert.equal(good.status, 0, good.stderr);
  assert.equal(s.current(), 'bbbbbbb');
  assert.ok(good.calls.includes('systemctl restart stars-delivery'));
  assert.match(good.stdout, /live: releases\/bbbbbbb \(was releases\/aaaaaaa\)/);

  const bad = s.run(['switch', 'ccccccc'], { FAKE_BROKEN: 'ccccccc' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /release ccccccc did not come up/);
  assert.equal(s.current(), 'bbbbbbb', 'back on the release before');
  assert.equal(bad.calls.filter((call) => call === 'systemctl restart stars-delivery').length, 2);
});

test('switch refuses a release that was not prepared, and a bad commit', { skip }, () => {
  const s = server();
  s.release('ddddddd');
  const unprepared = s.run(['switch', 'ddddddd']);
  assert.equal(unprepared.status, 1);
  assert.match(unprepared.stderr, /run prepare first/);
  assert.equal(fs.existsSync(path.join(s.base, 'current')), false);
  assert.equal(s.run(['switch', '../etc']).status, 2);
  assert.equal(s.run(['prepare', 'eeeeeee']).status, 1, 'no such release');
});

// Cleanup 2026-12-04: every deploy left its release behind (24 of them,
// 3.6 GB on the server). After a good switch only the newest are kept.
test('a good switch keeps only the newest releases, never the live one or the one before', { skip }, () => {
  const s = server();
  const shas = ['1111111', '2222222', '3333333', '4444444', '5555555', '6666666', '7777777'];
  const start = Date.now() / 1000 - 10_000;
  shas.forEach((sha, i) => {
    s.release(sha);
    assert.equal(s.run(['prepare', sha]).status, 0);
    const when = start + i * 100;
    fs.utimesSync(path.join(s.base, 'releases', sha), when, when);
  });
  // The live release is the oldest one: it is kept even so.
  assert.equal(s.run(['switch', '1111111']).status, 0);
  fs.utimesSync(path.join(s.base, 'releases', '1111111'), start, start);
  const left = () => fs.readdirSync(path.join(s.base, 'releases')).sort();
  assert.deepEqual(left(), ['1111111', '3333333', '4444444', '5555555', '6666666', '7777777']);

  // An old release, not the newest, goes live: the one before stays too.
  const result = s.run(['switch', '3333333'], { STARS_KEEP_RELEASES: '2' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(left(), ['1111111', '3333333', '6666666', '7777777']);
  assert.match(result.stdout, /removed old release 4444444/);
  // The uploads behind the links of the removed releases are untouched.
  fs.writeFileSync(path.join(s.uploads, 'picture.jpg'), 'x');
  s.run(['switch', '7777777'], { STARS_KEEP_RELEASES: '2' });
  assert.deepEqual(left(), ['3333333', '6666666', '7777777']);
  assert.equal(fs.existsSync(path.join(s.uploads, 'picture.jpg')), true);
});

test('a switch that does not come up removes nothing', { skip }, () => {
  const s = server();
  for (const sha of ['aaaaaaa', 'bbbbbbb', 'ccccccc', 'ddddddd']) {
    s.release(sha);
    assert.equal(s.run(['prepare', sha]).status, 0);
  }
  assert.equal(s.run(['switch', 'ddddddd'], { STARS_KEEP_RELEASES: '9' }).status, 0);
  const bad = s.run(['switch', 'ccccccc'], { FAKE_BROKEN: 'ccccccc', STARS_KEEP_RELEASES: '2' });
  assert.equal(bad.status, 1);
  assert.equal(fs.readdirSync(path.join(s.base, 'releases')).length, 4);
});

test('the live server is described as it is', () => {
  const root = path.resolve(__dirname, '..', '..');
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n?/g, '\n');
  const unit = read('deployment/systemd/stars-delivery.service');
  assert.match(unit, /^WorkingDirectory=\/opt\/stars-delivery\/current\/stars_delivery_backend$/m);
  assert.match(unit, /^EnvironmentFile=\/etc\/stars-delivery\/stars-delivery.env$/m);
  assert.match(read('deployment/systemd/stars-delivery.service.d/hardening.conf'), /^ReadWritePaths=\/var\/lib\/stars-delivery$/m);
  const readme = read('deployment/README.md');
  assert.match(readme, /## The live server \(api\.swifora\.com\)/);
  assert.match(readme, /deploy-release\.sh prepare SHA/);
  const rotate = read('deployment/mongodb/logrotate-mongod');
  assert.match(rotate, /^\/var\/log\/mongodb\/mongod\.log \{$/m);
  assert.match(rotate, /^ {4}copytruncate$/m);
  assert.match(rotate, /^ {4}rotate 14$/m);
  assert.match(read('deployment/mongodb/install-mongodb.sh'), /install -m 644 "\$\(dirname "\$0"\)\/logrotate-mongod" \/etc\/logrotate\.d\/mongod/);
  // The APK build puts back only the files it changed itself.
  const build = read('tool/build-release.ps1');
  assert.doesNotMatch(build, /git checkout -- linux\/flutter macos\/Flutter windows\/flutter/);
  assert.match(build, /\$changedBefore = @\(git diff --name-only -- \$platformDirs\)/);
  assert.match(build, /Where-Object \{ \$changedBefore -notcontains \$_ \}/);
});

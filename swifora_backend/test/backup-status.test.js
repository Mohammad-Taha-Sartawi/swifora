// «النسخ الاحتياطي» (the owner, 2026-12-24): the light the dashboard shows
// from the file the nightly backup leaves (services/backupStatus.js), the
// words of its alert, and the page. The scripts that write the file:
// test/mongo-backup-script.test.js, test/app-backup-script.test.js. The
// alert on a real database: integration/server-health.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { alertText, backupStatus } = require('../src/services/backupStatus');
const { requiredPermission, ruleFor } = require('../src/services/adminPermissions');
const { KINDS, KIND_PERMISSIONS } = require('../src/services/adminAlerts');

const read = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');
const NOW = Date.parse('2026-12-24T09:00:00Z');
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-backup-light-')), 'status.json');
const lightOf = (written) => {
  fs.writeFileSync(file, typeof written === 'string' ? written : JSON.stringify(written));
  return backupStatus({ now: NOW, file });
};
const good = { result: 'ok', at: '2026-12-24T00:16:00Z', lastGoodAt: '2026-12-24T00:16:00Z', lastGoodBytes: 5000 };

test('grey before the first word, green after a good one, red when it failed or is late', async () => {
  assert.equal((await backupStatus({ now: NOW, file: `${file}.none` })).light, 'unknown');
  const ok = await lightOf(good);
  assert.deepEqual([ok.light, ok.reason, ok.lastGoodAt.toISOString(), ok.lastGoodBytes], ['ok', '', '2026-12-24T00:16:00.000Z', 5000]);
  const failed = await lightOf({ ...good, result: 'failed', at: '2026-12-24T08:00:00Z' });
  assert.deepEqual([failed.light, failed.reason, failed.lastGoodBytes], ['bad', 'failed', 5000]);
  // 26 hours to the minute.
  assert.equal((await lightOf({ ...good, lastGoodAt: '2026-12-23T07:00:00Z' })).light, 'ok');
  assert.equal((await lightOf({ ...good, lastGoodAt: '2026-12-23T06:59:00Z' })).reason, 'late');
  assert.equal((await lightOf({ ...good, result: 'failed', lastGoodAt: null, lastGoodBytes: 0 })).lastGoodAt, null);
});

test('a file the backup did not write is never green', async () => {
  for (const text of ['', '{', 'null', '[]', '{"result":"ok"}', '{"result":"fine","at":"2026-12-24T00:16:00Z"}', `${JSON.stringify(good)}${' '.repeat(5000)}`,
    JSON.stringify({ ...good, at: '2027-12-24T00:16:00Z' })]) {
    const status = await lightOf(text);
    assert.deepEqual([status.light, status.reason, status.lastGoodAt], ['bad', 'unreadable', null], text.slice(0, 40));
  }
  assert.equal((await lightOf({ ...good, lastGoodAt: '2027-01-01T00:00:00Z' })).reason, 'late', 'a good one in the future is not one');
  assert.equal((await lightOf({ ...good, lastGoodBytes: '/var/backups' })).lastGoodBytes, null);
});

test('the alert says what is wrong and when the last good one was, in Palestine time', () => {
  const at = new Date('2026-12-24T00:16:00Z');
  assert.match(alertText({ reason: 'failed', lastGoodAt: at }), /ما نجحت\. آخر نسخة منيحة: 24\/12\/2026 2:16 AM\./);
  assert.match(alertText({ reason: 'late', lastGoodAt: at }), /26 ساعة/);
  assert.match(alertText({ reason: 'failed', lastGoodAt: null }), /ما في أي نسخة منيحة لسا/);
  assert.equal(KINDS.backup.page, 'backup-status');
  assert.equal(KIND_PERMISSIONS.backup, 'owner');
});

test('the owner alone reads it, on a page with everything its script asks for', () => {
  assert.equal(requiredPermission(ruleFor('GET', '/admin/server-health/backup')), 'owner');
  const ejs = read('src/views/admin/index.ejs');
  const script = read('src/public/js/backup-status.js');
  for (const [, id] of script.matchAll(/getElementById\('([^']+)'\)/g)) {
    assert.ok(ejs.includes(`id="${id}"`) || ejs.includes(`badge: '${id}'`), id);
  }
  // The bell counts it.
  assert.match(read('src/public/js/main.js'), /\{ badge: 'backupBadge', label: '[^']+', text: '[^']+', page: 'backup-status' \}/);
});

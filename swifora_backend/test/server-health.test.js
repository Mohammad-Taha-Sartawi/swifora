// The server's room (services/serverHealth.js): levels, growth, the memory
// reading, the texts, and who may see it. The alerts on a real database:
// integration/server-health.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const health = require('../src/services/serverHealth');
const { requiredPermission, ruleFor, ROUTE_RULES } = require('../src/services/adminPermissions');

const read = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');
const DAY = 24 * 60 * 60 * 1000;
const GB = 1024 ** 3;

test('the disk: a warning at 70%, critical at 85%, and back only 3 points under the line', () => {
  assert.equal(health.levelFor('disk', 69.9), 'ok');
  assert.equal(health.levelFor('disk', 70), 'warning');
  assert.equal(health.levelFor('disk', 85), 'critical');
  assert.equal(health.levelFor('disk', 68, 'warning'), 'warning');
  assert.equal(health.levelFor('disk', 66.9, 'warning'), 'ok');
  assert.equal(health.levelFor('disk', 83, 'critical'), 'critical');
  assert.equal(health.levelFor('disk', 81.9, 'critical'), 'warning');
  // Below critical before: it has to reach the line itself.
  assert.equal(health.levelFor('disk', 84, 'warning'), 'warning');
});

test('memory counts what Linux can give back as free', () => {
  const text = 'MemTotal:        8000000 kB\nMemFree:          500000 kB\nMemAvailable:    5000000 kB\n';
  assert.deepEqual(health.parseMeminfo(text), { total: 8000000 * 1024, available: 5000000 * 1024 });
  assert.equal(health.parseMeminfo(''), null);
});

test('growth: from three days on, over the last month, to the critical line', () => {
  const sample = (day, used) => ({ at: new Date(day * DAY), diskUsed: used * GB });
  const disk = { total: 100 * GB, used: 25 * GB };
  assert.equal(health.diskGrowth([], disk), null);
  assert.equal(health.diskGrowth([sample(1, 10), sample(3, 12)], disk), null);
  assert.deepEqual(health.diskGrowth([sample(0, 5), sample(10, 25)], disk), {
    days: 10, bytesPerDay: 2 * GB, daysLeft: 30,
  });
  // A sample older than a month is left out.
  assert.equal(health.diskGrowth([sample(0, 0), sample(20, 15), sample(40, 25)], disk).days, 20);
  assert.equal(health.diskGrowth([sample(0, 25), sample(10, 20)], disk).daysLeft, null);
  assert.equal(health.diskGrowth([sample(0, 5), sample(10, 25)], { ...disk, used: 90 * GB }).daysLeft, 0);
});

test('a folder: its files at every depth; a missing one is empty', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-health-'));
  try {
    fs.mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'one'), Buffer.alloc(100));
    fs.writeFileSync(path.join(dir, 'a', 'b', 'two'), Buffer.alloc(50));
    assert.equal(await health.folderBytes(dir), 150);
    assert.equal(await health.folderBytes(path.join(dir, 'none')), 0);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('a real reading of this machine, without a database', async () => {
  const server = await health.readServer();
  for (const key of ['disk', 'memory']) {
    assert.ok(server[key].total > 0 && server[key].percent >= 0 && server[key].percent <= 100, key);
  }
  assert.ok(server.cpu.cores >= 1);
  assert.equal(server.databaseBytes, null);
});

test('the alert says which resource and how much is left', () => {
  const disk = { percent: 71.6, free: 45.25 * GB };
  assert.match(health.alertText('disk', 'warning', disk), /72%.*45\.3 GB.*تزيد المساحة/);
  assert.match(health.alertText('disk', 'critical', disk), /زيد المساحة هلأ/);
  assert.match(health.alertText('memory', 'critical', { percent: 96 }), /96%/);
});

test('the owner only: the requests, its window, the banner and the script', () => {
  for (const url of ['/admin/server-health', '/admin/server-health/alerts']) {
    assert.equal(requiredPermission(ruleFor('GET', url)), 'owner', url);
    assert.equal(ROUTE_RULES.find((rule) => rule.path === url).quiet, true, url);
  }
  const ejs = read('src/views/admin/index.ejs');
  for (const id of ['id="page-server-health"', 'id="serverHealthBanner"', '/js/server-health.js']) {
    const at = ejs.indexOf(id);
    assert.ok(at > 0, id);
    const opened = ejs.lastIndexOf('<% if (isOwner) { %>', at);
    assert.ok(opened > 0 && !ejs.slice(opened, at).includes('<% } %>'), id);
  }
  // Every id the script asks for is on the page.
  const script = read('src/public/js/server-health.js');
  for (const [, id] of script.matchAll(/getElementById\('([^']+)'\)/g)) assert.ok(ejs.includes(`id="${id}"`), id);
  for (const key of ['disk', 'memory', 'cpu']) assert.ok(ejs.includes(`id="serverHealth-${key}"`), key);
});

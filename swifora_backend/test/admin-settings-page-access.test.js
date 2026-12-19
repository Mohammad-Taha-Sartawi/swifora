const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { COLLECTION_TOPICS } = require('../src/services/liveUpdates');
const { ROUTE_RULES } = require('../src/services/adminPermissions');

const read = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');

function settingsPagePermissions(source) {
  const line = source.match(/^\s*settings: \[([^\]]*)\],/m);
  assert.ok(line, 'settings page permissions');
  return [...line[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

function rowPermissions(ejs, id) {
  const row = ejs.match(new RegExp(`id="${id}" data-perm-any="([^"]+)"`));
  assert.ok(row, id);
  return row[1].split(/\s+/);
}

function readPermission(method, url) {
  const rule = ROUTE_RULES.find((r) => r.method === method && r.path === url);
  assert.ok(rule, `${method} ${url}`);
  return rule.permission;
}

test('every settings row opens the settings page for the account that may read it', () => {
  const page = settingsPagePermissions(read('src/public/js/main.js'));
  const ejs = read('src/views/admin/index.ejs');

  for (const id of ['maintenanceRow', 'emailConfirmRow']) {
    const row = rowPermissions(ejs, id);
    assert.ok(row.some((p) => page.includes(p)), `${id}: ${row} vs page ${page}`);
  }

  // The page's server-side label list says the same.
  const labels = require('../src/services/adminUiLabels');
  const mirror = JSON.stringify(labels);
  for (const p of page) assert.ok(mirror.includes(p), p);
});

test('a settings row shows only for an account its data loads for', () => {
  const ejs = read('src/views/admin/index.ejs');

  assert.deepEqual(rowPermissions(ejs, 'emailConfirmRow'), [readPermission('GET', '/admin/email-confirmation')]);
  // The insurance has its own section (2026-12-18): no settings row.
  assert.equal(ejs.includes('id="insuranceRow"'), false);
  assert.equal(readPermission('GET', '/admin/insurance/settings'), 'insurance.view');
  assert.equal(readPermission('GET', '/admin/insurance/cases'), 'insurance.view');
  // Maintenance is read by every account (the banner).
  assert.equal(readPermission('GET', '/admin/maintenance'), 'self');
});

test('store pages refresh live when their records change', () => {
  assert.ok(COLLECTION_TOPICS.reports.includes('store-reports'));
  assert.ok(COLLECTION_TOPICS.broadcastmessages.includes('broadcast-stores'));
  assert.ok(COLLECTION_TOPICS.storebillingentries.includes('store-billing'));
  assert.ok(COLLECTION_TOPICS.storeinvoices.includes('store-billing'));
  assert.ok(COLLECTION_TOPICS.stores.includes('store-billing'));
});

test('an address ending in #add-store opens the add-store panel', () => {
  assert.match(
    read('src/public/js/main.js'),
    /if \(initial === 'add-driver' \|\| initial === 'add-store'\) \{\s*navigateTo\(initial, \{ push: false \}\);/,
  );
});

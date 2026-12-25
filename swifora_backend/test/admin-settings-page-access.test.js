const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { COLLECTION_TOPICS } = require('../src/services/liveUpdates');
const { ROUTE_RULES } = require('../src/services/adminPermissions');

const read = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');

function pagePermissions(page) {
  const line = read('src/public/js/main.js').match(new RegExp(`^\\s*'?${page}'?: \\[([^\\]]*)\\],`, 'm'));
  assert.ok(line, `${page} permissions`);
  return [...line[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

function readPermission(method, url) {
  const rule = ROUTE_RULES.find((r) => r.method === method && r.path === url);
  assert.ok(rule, `${method} ${url}`);
  return rule.permission;
}

test('every setting is an option of its own, open to whoever may read or change it', () => {
  const settings = {
    'commission-amount': ['settings.view', 'commissions.settings'],
    subscription: ['settings.view', 'commissions.settings'],
    'company-details': ['settings.view', 'settings.company'],
    maintenance: ['settings.view', 'settings.maintenance', 'settings.pause'],
    'email-confirm': ['settings.view'],
    legal: ['settings.view'],
    'store-pickup': ['stores.view'],
    'insurance-settings': ['insurance.view'],
    'server-health': ['owner'],
  };
  const ejs = read('src/views/admin/index.ejs');
  // Nothing is kept inside a «settings» page any more (the owner, 2026-12-23).
  assert.doesNotMatch(ejs, /id="page-settings"|class="settings-row"/);
  for (const [page, permissions] of Object.entries(settings)) {
    assert.deepEqual(pagePermissions(page), permissions, page);
    assert.match(ejs, new RegExp(`id="page-${page}" class="page-section"`), page);
  }
});

test('an option opens only for an account its data loads for', () => {
  assert.deepEqual(pagePermissions('email-confirm'), [readPermission('GET', '/admin/email-confirmation')]);
  assert.deepEqual(pagePermissions('legal'), [readPermission('GET', '/admin/api/legal/:key')]);
  assert.deepEqual(pagePermissions('store-pickup'), [readPermission('GET', '/admin/stores/pickup')]);
  assert.deepEqual(pagePermissions('insurance-settings'), [readPermission('GET', '/admin/insurance/settings')]);
  assert.equal(readPermission('GET', '/admin/insurance/cases'), 'insurance.view');
  // Read by every account: maintenance (the banner), and the amounts.
  for (const url of ['/admin/maintenance', '/admin/api/commission-settings', '/admin/api/commission-plan-settings', '/admin/api/company-details']) {
    assert.equal(readPermission('GET', url), 'self', url);
  }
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
    /if \(initial === 'add-driver' \|\| initial === 'add-store' \|\| initial === 'add-customer' \|\| MOVED_PAGES\[initial\]\) \{\s*navigateTo\(initial, \{ push: false \}\);/,
  );
});

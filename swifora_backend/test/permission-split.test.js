// Wide permissions were split in two on 2026-12-24. Nobody who had a
// staff account that day may gain or lose anything by it: every dashboard
// route is walked here with the permission it asked for the day before
// (test/route-permissions-2026-12-24.json) and the one it asks for now.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET ||= 'swifora-permission-split-test-jwt-secret-2026-k4';
process.env.SESSION_SECRET ||= 'swifora-permission-split-test-session-secret-2026-m7';

const before = require('./route-permissions-2026-12-24.json');
const { ALL_PERMISSIONS, PERMISSION_GROUPS, ROUTE_RULES, adminCan, requiredPermission, ruleFor } = require('../src/services/adminPermissions');
const {
  PERMISSIONS_VERSION, SPLITS, expandPermissions, permissionLabel, permissionsOf,
} = require('../src/services/permissionVersions');
const { VIEW_PERMISSIONS } = require('../src/services/permissionRequests');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const SPECIAL = ['self', 'always', 'owner'];
const oldKeys = [...new Set(before.map(([, , permission]) => permission))].filter((key) => !SPECIAL.includes(key));
const ID = '507f1f77bcf86cd799439011';
const nowNeeds = (method, route) => requiredPermission(ruleFor(method, route.replace(/:\w+/g, (name) => (name === ':type' ? 'stores' : ID))));
const old = (permissions) => ({ isOwner: false, permissions });
const today = (admin) => ({ isOwner: false, permissions: permissionsOf(admin) });

test('every route opens for the same old accounts as the day before, one tick at a time and all together', () => {
  assert.ok(before.length > 350, 'the list of that day is whole');
  for (const ticks of [[], ...oldKeys.map((key) => [key]), oldKeys]) {
    for (const [method, route, permission] of before) {
      assert.equal(
        adminCan(today({ permissions: ticks }), nowNeeds(method, route)),
        adminCan(old(ticks), permission),
        `${method} ${route} with ${ticks.join(' ') || 'nothing'}`,
      );
    }
  }
});

test('the sensitive actions keep asking the owner as they did', () => {
  for (const [method, route, , approval] of before) {
    const matched = ruleFor(method, route.replace(/:\w+/g, ID));
    assert.equal(matched.rule.approval || '', approval, `${method} ${route}`);
  }
});

test('an account saved after the split holds exactly what is ticked', () => {
  const saved = { permissions: ['orders.view', 'stores.view', 'deletedAccounts.restore'], permissionsVersion: PERMISSIONS_VERSION };
  assert.deepEqual(permissionsOf(saved), ['orders.view', 'deletedAccounts.restore', 'stores.view']);
  const can = (method, route) => adminCan(today(saved), nowNeeds(method, route));
  assert.equal(can('POST', '/admin/deleted-accounts/:id/restore'), true);
  assert.equal(can('DELETE', '/admin/deleted-accounts/:id'), false);
  assert.equal(can('GET', '/admin/stores/orders/:id/chat'), false);
  assert.equal(can('GET', '/admin/orders/:id/chat-images/:imageId'), false);
  assert.equal(can('GET', '/admin/orders/:id'), true);
  // Doing it again changes nothing.
  const once = expandPermissions(oldKeys);
  assert.deepEqual(expandPermissions(once, PERMISSIONS_VERSION), once);
});

test('each half opens a route of its own, is explained in plain words, and no name is lost', () => {
  const needed = new Set(ROUTE_RULES.flatMap((rule) => (typeof rule.permission === 'function'
    ? ['drivers', 'users', 'stores'].map((target) => rule.permission({ target }))
    : [rule.permission])));
  const help = new Map(PERMISSION_GROUPS.flatMap((group) => group.permissions.map((p) => [p.key, p.help])));
  for (const [key, halves] of Object.entries(SPLITS[2])) {
    assert.equal(halves.length, 2, key);
    for (const half of halves) {
      assert.ok(ALL_PERMISSIONS.includes(half), half);
      assert.ok(needed.has(half), `${half} opens something`);
      assert.match(help.get(half), /[\u0600-\u06FF]{3}/, half);
    }
    assert.ok(permissionLabel(key), `an older request still says what ${key} was`);
  }
  // Reading the chats can be asked of the owner, as any page can.
  for (const key of ['orders.chat', 'stores.chat']) assert.ok(VIEW_PERMISSIONS.includes(key), key);
});

test('whoever reads an account\'s ticks from the database reads their version too', () => {
  const lists = fs.readdirSync(path.join(root, 'src'), { recursive: true })
    .filter((file) => file.endsWith('.js') && !file.includes('public'))
    .flatMap((file) => [...read(path.join('src', file)).matchAll(/'([^'\n]*\bisOwner permissions\b[^'\n]*)'/g)].map((match) => [file, match[1]]));
  assert.ok(lists.length >= 4, `found ${lists.length}`);
  for (const [file, fields] of lists) assert.match(fields, /\bpermissions permissionsVersion\b/, file);
});

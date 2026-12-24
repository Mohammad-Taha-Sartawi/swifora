// «شو بده موافقتك» (services/approvalRules.js): untouched it is exactly the
// list of 2026-12-24, and nothing the owner's yes could not run is offered.
const { afterEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET ||= 'swifora-unit-jwt-secret-2026-12-approval-rules';
process.env.SESSION_SECRET ||= 'swifora-unit-session-secret-2026-12-approval-rules';

const OwnerSetting = require('../src/models/OwnerSetting');
const StaffRequest = require('../src/models/StaffRequest');
const { ALL_PERMISSIONS, ROUTE_RULES } = require('../src/services/adminPermissions');
const {
  ACTIONS, LOCKED, OWNER_ONLY, actionGroups, actionNeedsYes, freeKinds, keysOn, kindNeedsYes, onList,
} = require('../src/services/approvalRules');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');
const { KINDS } = require('../src/services/staffRequests');
const { ADMIN_ROUTES, SELF_GUARDED_ROUTES } = require('../src/services/staffRequestRunner');
const before = require('./route-permissions-2026-12-24.json');

const findOne = OwnerSetting.findOne;
const exists = StaffRequest.exists;
afterEach(() => {
  OwnerSetting.findOne = findOne;
  StaffRequest.exists = exists;
  resetOwnerSettingsCacheForTesting();
});

function saved(value) {
  resetOwnerSettingsCacheForTesting();
  OwnerSetting.findOne = () => ({ select: () => ({ lean: async () => (value ? { value, version: 1 } : null) }) });
  StaffRequest.exists = async () => null;
}
const staff = { id: 'a'.repeat(24), isOwner: false, permissions: [...ALL_PERMISSIONS], approvalExempt: [] };
const id = (rule) => `${rule.method} ${rule.path}`;

test('untouched: every address of 2026-12-24 needs the owner\'s yes exactly when it did', async () => {
  saved(null);
  const then = new Map(before.map(([method, address, , approval]) => [`${method} ${address}`, approval]));
  let sensitive = 0;
  for (const rule of ROUTE_RULES) {
    if (!then.has(id(rule))) continue;
    const kind = then.get(id(rule));
    assert.equal(rule.approval || '', kind, id(rule));
    assert.equal(await actionNeedsYes(staff, { rule }, { method: rule.method, path: rule.path }), false, id(rule));
    if (kind) {
      sensitive += 1;
      assert.equal(await kindNeedsYes(staff, kind, async () => null), true, kind);
      assert.equal(await kindNeedsYes({ ...staff, isOwner: true }, kind, async () => null), false, kind);
    }
  }
  assert.equal(sensitive, 24);
  assert.deepEqual([...keysOn(null)].sort(), Object.keys(KINDS).sort(), 'the emails and the due of a driver too');
  assert.deepEqual(await freeKinds(staff), []);
});

test('added, taken off and exempt; the locked ones never move', async () => {
  const added = 'DELETE /admin/users/:id';
  const rule = ROUTE_RULES.find((one) => id(one) === added);
  saved({ added: [added, 'DELETE /made/up'], removed: ['storePay', 'commissionReset'] });
  assert.equal(await actionNeedsYes(staff, { rule }, { method: 'DELETE', path: '/admin/users/1' }), true);
  assert.equal(await actionNeedsYes({ ...staff, isOwner: true }, { rule }, {}), false);
  assert.equal(await actionNeedsYes({ ...staff, approvalExempt: [added] }, { rule }, {}), false);
  assert.equal(await onList({ ...staff, approvalExempt: ['commissionReset'] }, 'commissionReset'), true, 'locked');
  assert.deepEqual(await freeKinds(staff), ['storePay']);
  assert.deepEqual(await freeKinds({ ...staff, approvalExempt: ['storeCode', 'storeAdjust'] }), ['storePay', 'storeCode']);
  assert.ok(Object.keys(LOCKED).every((kind) => KINDS[kind]));
});

test('taken off while a request waits: that record keeps its rule', async () => {
  saved({ added: [], removed: ['storePay'] });
  const asked = [];
  StaffRequest.exists = async (filter) => { asked.push(filter); return !filter['target.id'] || filter['target.id'] === 'here' ? { _id: 1 } : null; };
  assert.equal(await kindNeedsYes(staff, 'storePay', async () => ({ targetId: 'here' })), true);
  assert.equal(await kindNeedsYes(staff, 'storePay', async () => ({ targetId: 'other' })), false);
  assert.equal(asked[0].adminId, staff.id);
});

test('every action offered is one the owner\'s yes can run, and says who can do it', () => {
  const mounted = [...ADMIN_ROUTES, ...SELF_GUARDED_ROUTES];
  const routes = new Map();
  const handled = (method, address) => {
    const [base, file] = mounted.filter(([at]) => address === at || address.startsWith(`${at}/`)).sort((a, b) => b[0].length - a[0].length)[0] || [];
    if (!base) return false;
    if (!routes.has(file)) routes.set(file, require(`../src/routes/${file}`));
    const inside = (router, rest) => router.stack.some((layer) => (layer.route
      ? layer.route.methods[method.toLowerCase()] && layer.match(rest)
      : layer.handle.stack && layer.match(rest) && inside(layer.handle, rest.slice((layer.path || '').length) || '/')));
    return inside(routes.get(file), address.slice(base.length) || '/');
  };
  const sample = (address) => address.replace(':target', 'drivers').replace(/:(kind|type)\b/g, 'driver')
    .replace(':code', 'pickup').replace(':key', 'terms').replace(/:[A-Za-z]+/g, 'a'.repeat(24));
  let offered = 0;
  for (const action of ACTIONS.values()) {
    if (action.locked) continue;
    assert.ok(action.permissions.every((permission) => ALL_PERMISSIONS.includes(permission)), action.key);
    assert.ok(action.rules.length, action.key);
    for (const one of action.rules) {
      const [method, address] = one.split(' ');
      assert.ok(handled(method, sample(address)), one);
      offered += 1;
    }
  }
  assert.ok(offered > 110, String(offered));
  // Only the presser sees these, or nobody can do them any more.
  for (const gone of ['POST /admin/email-confirmation/message-link/:id', 'POST /api/chat/admin/lock/:userId/release', 'POST /admin/drivers/pending/:id']) assert.ok(!ACTIONS.has(gone));
  assert.ok(OWNER_ONLY.includes('حذف حساب موظف') && OWNER_ONLY.includes('تصفير عمولات كل السائقين'));
  // Everything a staff member can change is either listed or left out above.
  const listed = new Set([...ACTIONS.values()].flatMap((action) => action.rules));
  const missing = ROUTE_RULES.filter((rule) => rule.method !== 'GET' && !rule.quiet && !['owner', 'self', 'always'].includes(rule.permission) && !listed.has(id(rule)));
  assert.equal(missing.length, 3, missing.map(id).join());
  assert.equal(actionGroups().reduce((sum, group) => sum + group.actions.length, 0), ACTIONS.size, 'each in one group');
});

test('the page: what is locked cannot be pressed, and a save names what leaves the list', async () => {
  const listeners = {};
  const sent = [];
  let question = '';
  const input = { value: 'storePay', checked: false };
  const button = { disabled: true, querySelector: () => ({}) };
  const box = {
    innerHTML: '',
    querySelectorAll: (selector) => (selector.startsWith('input') ? [input] : []),
    querySelector: () => button,
    addEventListener: (type, run) => { listeners[type] = run; },
  };
  const data = {
    success: true, version: 3, usual: true, ownerOnly: ['حذف حساب موظف'], staff: [{ id: 's1', name: '<b>سامي', exempt: [], may: [] }],
    groups: [{ key: 'money', label: 'مصاري', actions: [
      { key: 'storePay', action: 'تسجيل دفعة من متجر', permission: 'تسجيل دفعات', on: true, locked: '' },
      { key: 'storeAdjust', action: 'تعديل دين', permission: 'x', on: true, locked: 'بيغيّر دين' },
    ] }],
  };
  class Element {}
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'public/js/approval-rules.js'), 'utf8'), {
    Element,
    document: { getElementById: (name) => (name === 'approvalRules' ? box : null), addEventListener: (type, run) => { listeners[type] = run; } },
    escapeHtml: (text) => String(text).replace(/</g, '&lt;'),
    adminAlert: () => {},
    adminConfirm: async (text) => { question = text; return true; },
    adminFetch: async (url, init) => { sent.push([init.method, url, init.body && JSON.parse(init.body)]); return { ok: true, json: async () => data }; },
  });
  listeners['admin:page-open']({ detail: { page: 'staff-approvals' } });
  await new Promise(setImmediate);
  assert.match(box.innerHTML, /name="approvalLocked" value="storeAdjust" checked disabled/);
  assert.ok(box.innerHTML.includes('&lt;b>سامي') && !box.innerHTML.includes('<b>سامي'));
  listeners.change();
  assert.equal(button.disabled, false);
  const save = Object.assign(new Element(), { hasAttribute: (name) => name === 'data-approval-save', getAttribute: () => null });
  save.closest = () => save;
  listeners.click({ target: save });
  await new Promise(setImmediate);
  assert.match(question, /بدون موافقتك، وأي موظف عنده الصلاحية بيعملهم لحاله:\n- تسجيل دفعة من متجر/);
  assert.deepEqual(sent.at(-1), ['PUT', '/admin/approval-rules', { on: [], version: 3 }]);
});

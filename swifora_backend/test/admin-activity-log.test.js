// The staff activity log as the owner reads it, and the dashboard's
// "everything shows, a refused click says so" permissions:
// - each entry is one plain sentence, with no codes, ids or raw data;
// - the dashboard keeps every page and button, refuses what the account
//   lacks with "أنت غير مخوّل" and tells the log; only money is hidden;
// - without "رؤية أرباح المنصة" the server leaves the amounts out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET = 'swifora-activity-log-test-jwt-secret-2026-q8';
process.env.SESSION_SECRET = 'swifora-activity-log-test-session-secret-2026-z3';

const { ALL_PERMISSIONS, MONEY_PERMISSIONS, PERMISSION_LABELS } = require('../src/services/adminPermissions');
const { ACTIONS, PAGES, actionPermission } = require('../src/services/adminUiLabels');
const {
  deviceName,
  presentActivity,
  readableDetails,
} = require('../src/services/staffActivity');
const { driverAnswerForAdmin, orderForAdmin } = require('../src/services/moneyVisibility');

const root = path.resolve(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/public/js/main.js'), 'utf8');

// ------------------------------------------------------------------
// The dashboard's permission code, run as the browser runs it.
// ------------------------------------------------------------------
class FakeElement {
  constructor(tag, attributes = {}, children = []) {
    this.tagName = tag.toUpperCase();
    this.attributes = { ...attributes };
    this.children = children;
    this.classes = new Set();
    this.classList = {
      add: (name) => this.classes.add(name),
      contains: (name) => this.classes.has(name),
      toggle: (name, on) => (on ? this.classes.add(name) : this.classes.delete(name)),
    };
    this.dataset = {};
    for (const [name, value] of Object.entries(attributes)) {
      if (name.startsWith('data-')) {
        this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
      }
    }
  }

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  matches(selector) {
    const [, tag, className, attribute] = selector.match(/^(\w+)?(?:\.([\w-]+))?\[([\w-]+)\]$/);
    return (!tag || tag.toUpperCase() === this.tagName)
      && (!className || String(this.attributes.class || '').split(/\s+/).includes(className))
      && Object.hasOwn(this.attributes, attribute);
  }

  querySelectorAll(selector) {
    return this.children.filter((child) => child.matches(selector));
  }

  get hidden() {
    return this.classes.has('perm-hidden');
  }
}

function slice(from, to) {
  const start = main.indexOf(from);
  const end = main.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return main.slice(start, end);
}

/** The dashboard's permission code for an account; what it did is in [calls]. */
function dashboard({ owner = false, permissions = [] } = {}) {
  const calls = { alerts: [], posts: [], opened: [], loaded: [] };
  const pageIds = Object.keys(PAGES).filter((page) => owner || !['staff', 'staff-activity'].includes(page));
  const context = {
    Element: FakeElement,
    document: {
      body: { dataset: { adminOwner: owner ? '1' : '0', adminPermissions: permissions.join(' ') } },
      getElementById: () => null,
    },
    window: { scrollTo() {} },
    location: { hash: '' },
    history: { pushState(state, title, hash) { context.location.hash = hash; } },
    pages: Object.fromEntries(pageIds.map((page) => [page, {}])),
    basePageId: '',
    // Every page here is a door's; the option window has its own test
    // (test/admin-option-windows.test.js).
    isOptionPage: () => false,
    hideOptionWindow() {},
    switchPage: (page) => calls.opened.push(page),
    markActiveNavigation() {},
    updatePageTitle() {},
    loadPageData: (page) => calls.loaded.push(page),
    openAddDriverPanel: () => calls.opened.push('add-driver panel'),
    closeAddDriverPanel() {},
    openAddStorePanel: () => calls.opened.push('add-store panel'),
    closeAddStorePanel() {},
    adminAlert: (message) => calls.alerts.push(message),
    adminFetch: (url, init) => {
      calls.posts.push({ url, method: init.method, body: JSON.parse(init.body) });
      return Promise.resolve({});
    },
  };
  const code = [
    slice('const adminAccount = Object.freeze', 'if (!adminAccount.isOwner) {'),
    slice('const MOVED_PAGES', '// ====='),
    slice('/** Shows a door\'s page', 'function switchPage(pageId) {'),
    slice('function navigateTo(pageId', "window.addEventListener('popstate'"),
    `this.api = {
      ACTION_PERMISSIONS, PAGE_PERMISSIONS, PERMISSION_DENIED_MESSAGE,
      adminActionAllowed, applyPermissionVisibility, isMoneyPermission, navigateTo,
    };`,
  ].join('\n');
  vm.runInNewContext(code, context);
  return { api: context.api, calls };
}

const button = (action, ...args) => new FakeElement('button', {
  'data-admin-action': action,
  'data-admin-arg-count': String(args.length),
  ...Object.fromEntries(args.map((arg, index) => [`data-admin-arg-${index + 1}`, arg])),
});

test('every page and button stays for a staff account; only money is hidden', () => {
  const { api } = dashboard({ permissions: ['drivers.view'] });
  const items = {
    deleteDriver: button('deleteDriver', 'd1'),
    freezeUser: button('freezeUser', 'u1'),
    clearUserReports: button('clearProfileReports', 'user', 'u1'),
    markPaid: button('markPaid', 'd1'),
    resetDriverCommission: button('resetDriverCommission', 'd1'),
    statement: button('openAccountStatement', 'driver', 'd1'),
    invoices: button('openDriverInvoices', 'd1'),
    commissionReport: button('openListModal', 'commissionReport'),
    usersList: button('openListModal', 'users'),
    ordersPage: new FakeElement('button', { class: 'subject-tab', 'data-page': 'orders' }),
    usersPage: new FakeElement('button', { class: 'subject-tab', 'data-page': 'users' }),
    adsShortcut: new FakeElement('a', { 'data-goto-page': 'ads' }),
    ordersDoor: new FakeElement('button', { class: 'subject-item', 'data-pages': 'orders store-orders store-pickup' }),
    // One of its parts is not money: the tile stays.
    mixedTile: new FakeElement('button', { class: 'option-tile', 'data-pages': 'commissions ads' }),
    commissionsTile: new FakeElement('button', { class: 'option-tile', 'data-pages': 'commissions' }),
    commissionsPage: new FakeElement('button', { class: 'subject-tab', 'data-page': 'commissions' }),
    paymentPage: new FakeElement('button', { class: 'subject-tab', 'data-page': 'payment-confirmation' }),
    commissionsShortcut: new FakeElement('a', { 'data-goto-page': 'commissions' }),
    accountsBox: new FakeElement('section', { 'data-perm': 'dashboard.view' }),
    moneyBox: new FakeElement('section', { 'data-perm': 'dashboard.money' }),
  };
  api.applyPermissionVisibility(new FakeElement('div', {}, Object.values(items)));

  const hidden = Object.entries(items).filter(([, element]) => element.hidden).map(([name]) => name).sort();
  assert.deepEqual(hidden, [
    'accountsBox', 'commissionReport', 'commissionsPage', 'commissionsShortcut', 'commissionsTile', 'invoices',
    'markPaid', 'moneyBox', 'paymentPage', 'resetDriverCommission', 'statement',
  ]);
});

test('a money page or button is shown to an account that holds its permission', () => {
  const { api } = dashboard({ permissions: ['commissions.view', 'dashboard.money'] });
  const items = [
    new FakeElement('button', { class: 'subject-tab', 'data-page': 'commissions' }),
    button('markPaid', 'd1'),
    button('openListModal', 'commissionReport'),
    new FakeElement('section', { 'data-perm': 'dashboard.money' }),
  ];
  api.applyPermissionVisibility(new FakeElement('div', {}, items));
  assert.deepEqual(items.map((item) => item.hidden), [false, false, false, false]);
  // The statement (statements.view) is still hidden: money it does not hold.
  const statement = button('openAccountStatement', 'driver', 'd1');
  api.applyPermissionVisibility(new FakeElement('div', {}, [statement]));
  assert.equal(statement.hidden, true);
});

test('opening a page the account lacks says "غير مخوّل", stays put, and tells the log', () => {
  const { api, calls } = dashboard({ permissions: ['drivers.view'] });
  assert.equal(api.PERMISSION_DENIED_MESSAGE, 'أنت غير مخوّل للقيام بهذا الإجراء.');

  api.navigateTo('orders');
  assert.deepEqual(calls.alerts, ['أنت غير مخوّل للقيام بهذا الإجراء.']);
  assert.deepEqual(calls.opened, []);
  assert.deepEqual(calls.posts, [{
    url: '/admin/activity/attempt',
    method: 'POST',
    body: { kind: 'page', name: 'orders', arg: '' },
  }]);

  // A page it may open opens, and the log hears of it.
  calls.posts.length = 0;
  api.navigateTo('drivers');
  assert.deepEqual(calls.opened, ['drivers']);
  assert.deepEqual(calls.loaded, ['drivers']);
  assert.deepEqual(calls.posts, [{ url: '/admin/activity/page', method: 'POST', body: { page: 'drivers' } }]);

  // An address (reload, back button) to a page it lacks: the home page, quietly.
  calls.posts.length = 0;
  api.navigateTo('orders', { push: false });
  assert.equal(calls.alerts.length, 1);
  assert.deepEqual(calls.opened, ['drivers', 'home']);
  assert.deepEqual(calls.posts, []);
});

test('the owner opens everything and nothing of the owner is reported', () => {
  const { api, calls } = dashboard({ owner: true });
  api.navigateTo('orders');
  api.navigateTo('staff-activity');
  assert.deepEqual(calls.opened, ['orders', 'staff-activity']);
  assert.deepEqual(calls.alerts, []);
  assert.deepEqual(calls.posts, []);
});

test('a refused button says "غير مخوّل" and reports the attempt with its first argument', () => {
  // Unless the staff member may ask the owner for it
  // (test/staff-permission-requests.test.js runs those).
  assert.match(main, /if \(!adminCanAskOwner\(permission\)\) \{\s+refuseAdminAttempt\('action', action, args\[0\]\);\s+return;/);
  assert.match(main, /function refuseAdminAttempt\(kind, name, arg = ''\) \{\s+adminAlert\(PERMISSION_DENIED_MESSAGE\);\s+reportAdminActivity\('\/admin\/activity\/attempt', \{ kind, name, arg: String\(arg \?\? ''\) \}\);/);
});

// ------------------------------------------------------------------
// The server's names for pages and buttons match the dashboard's.
// ------------------------------------------------------------------
test('every dashboard page has a name and the same permissions on the server', () => {
  const { api } = dashboard();
  const dashboardPages = [...slice('const pages = {', '\n};').matchAll(/^\s+'?([a-z-]+)'?: document\.getElementById/gm)].map((m) => m[1]);
  // إضافة سائق, إضافة متجر and إضافة زبون open over their lists, not as pages.
  assert.match(main, /if \(pageId === 'add-driver'\) \{/);
  assert.match(main, /if \(pageId === 'add-store'\) \{/);
  assert.match(main, /if \(pageId === 'add-customer'\) \{/);
  assert.deepEqual([...dashboardPages, 'add-driver', 'add-store', 'add-customer'].sort(), Object.keys(PAGES).sort());
  for (const [page, [name, permissions]] of Object.entries(PAGES)) {
    assert.match(name, /[؀-ۿ]/, page);
    if (permissions.length === 0) assert.equal(api.PAGE_PERMISSIONS[page], undefined, page);
    else assert.deepEqual([...api.PAGE_PERMISSIONS[page]], permissions, page);
  }
});

test('every guarded button has a name and the same permission on the server', () => {
  const { api } = dashboard();
  assert.deepEqual(Object.keys(api.ACTION_PERMISSIONS).sort(), Object.keys(ACTIONS).sort());
  const samples = ['', 'user', 'driver', 'users', 'drivers', 'commissionReport', 'payouts', 'orders', 'driversModal',
    'invoices', 'feedback', 'deletion-requests', 'broadcast-drivers', 'broadcast-users', 'chat', 'registrations',
    'support', 'driver-reports', 'user-reports', 'staff-activity', 'made-up'];
  for (const [action, [label]] of Object.entries(ACTIONS)) {
    assert.match(label, /[؀-ۿ]/, action);
    const rule = api.ACTION_PERMISSIONS[action];
    for (const arg of samples) {
      const expected = typeof rule === 'function' ? rule(arg) : rule;
      assert.equal(actionPermission(action, arg), expected, `${action}(${arg})`);
    }
  }
});

test('the dashboard and the server agree on what is money', () => {
  const { api } = dashboard();
  for (const key of ALL_PERMISSIONS) {
    assert.equal(api.isMoneyPermission(key), MONEY_PERMISSIONS.includes(key), key);
  }
  assert.ok(MONEY_PERMISSIONS.includes('dashboard.money'));
  assert.match(PERMISSION_LABELS.get('dashboard.money'), /تختفي كل المبالغ/);
});

// ------------------------------------------------------------------
// One entry as the owner reads it.
// ------------------------------------------------------------------
test('a refused attempt reads "حاول: … — غير مخوّل" and names the permission it lacked', () => {
  const shown = presentActivity({
    action: 'حذف سائق',
    permission: 'drivers.delete',
    denied: true,
    success: false,
    target: { kind: 'driver', id: '64b7f0c2a1b2c3d4e5f60718', label: '#e5f60718' },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  assert.equal(shown.sentence, 'حاول: حذف سائق — غير مخوّل');
  assert.equal(shown.needs, PERMISSION_LABELS.get('drivers.delete'));
  assert.equal(shown.target, '', 'a code is not a name');
  assert.equal(shown.device, 'Chrome على Windows');
});

test('a done or failed entry reads as what was done; ids become words', () => {
  const done = presentActivity({
    action: 'تعديل بيانات سائق',
    success: true,
    target: { label: 'سائق أحمد (81001)' },
    changes: [
      { field: 'fullName', label: 'الاسم', from: 'أحمد', to: 'أحمد علي' },
      { field: 'providerId', label: 'السائق', from: '64b7f0c2a1b2c3d4e5f60718', to: '' },
      { field: 'rawThing', label: 'rawThing', from: 'a', to: 'b' },
    ],
  });
  assert.equal(done.sentence, 'تعديل بيانات سائق');
  assert.equal(done.target, 'سائق أحمد (81001)');
  assert.equal(done.needs, '');
  assert.deepEqual(done.changes, [
    { label: 'الاسم', from: 'أحمد', to: 'أحمد علي' },
    { label: 'السائق', from: 'حساب آخر', to: '' },
  ]);
  assert.equal(presentActivity({ action: 'حذف إعلان', success: false }).sentence, 'حذف إعلان — لم ينجح');
});

test('details keep what a person reads, never keys, tokens, ids or raw data', () => {
  const details = readableDetails([
    { key: 'endpoint', label: 'عنوان الإشعارات', value: 'https://fcm.googleapis.com/fcm/send/abc' },
    { key: 'keys', label: 'المفاتيح', value: '{"p256dh":"x","auth":"y"}' },
    { key: 'newPassword', label: 'كلمة المرور', value: 'secret' },
    { key: 'userId', label: 'الحساب', value: '64b7f0c2a1b2c3d4e5f60718' },
    { key: 'items', label: 'العناصر', value: '[1,2,3]' },
    { key: 'title', label: 'العنوان', value: 'عرض الشتاء' },
    { key: 'link', label: 'الرابط', value: 'https://swifora.com/offer' },
    { key: 'note', label: 'note', value: 'english only' },
  ]);
  assert.deepEqual(details, [
    { label: 'العنوان', value: 'عرض الشتاء' },
    { label: 'الرابط', value: 'https://swifora.com/offer' },
  ]);
});

test('the device is named in words', () => {
  assert.equal(deviceName(''), '');
  assert.equal(
    deviceName('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36'),
    'متصفح سامسونج على هاتف أندرويد',
  );
  assert.equal(
    deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'),
    'Safari على iPhone',
  );
  assert.equal(
    deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'),
    'Edge على Mac',
  );
});

// ------------------------------------------------------------------
// Money is left out of what the server sends.
// ------------------------------------------------------------------
const owner = { isOwner: true, permissions: [] };
const staffWithoutMoney = { isOwner: false, permissions: ['orders.view', 'drivers.view'] };
const staffWithMoney = { isOwner: false, permissions: ['orders.view', 'drivers.view', 'dashboard.money'] };

test('an order keeps its price but not the platform\'s share without the money permission', () => {
  const order = { _id: 'o1', price: 40, platformCommission: 4, providerEarning: 36, commissionWaivedAt: null, status: 'completed' };
  assert.deepEqual(orderForAdmin(staffWithoutMoney, order), { _id: 'o1', price: 40, status: 'completed' });
  assert.equal(orderForAdmin(staffWithMoney, order), order);
  assert.equal(orderForAdmin(owner, order), order);
});

test('the driver card loses every amount without the money permission, and keeps its orders', () => {
  const answer = {
    driver: {
      _id: 'd1',
      name: 'سائق',
      commissionDue: 12,
      commissionAdjustment: 2,
      lastCommissionAction: { type: 'paid' },
      commissionBilling: { enabled: true },
      financial: {
        paymentStatus: 'unpaid',
        payments: [{ amount: 30, paidAt: '2026-11-01' }],
        transactions: [{ id: 'o1', desc: 'طلب #00000001', amount: 36, date: '2026-11-02', at: '2026-11-02T10:00:00Z' }],
      },
    },
    orderCount: 1,
    acceptedOrdersCount: 1,
    notAcceptedOrdersCount: 0,
    commission: 12,
    paidCommission: 30,
    netProfit: 36,
    last30Profit: 36,
    totalCommission: 42,
  };
  const hidden = driverAnswerForAdmin(staffWithoutMoney, answer);
  assert.deepEqual(hidden, {
    driver: {
      _id: 'd1',
      name: 'سائق',
      financial: {
        paymentStatus: '',
        payments: [],
        transactions: [{ id: 'o1', desc: 'طلب #00000001', date: '2026-11-02', at: '2026-11-02T10:00:00Z' }],
      },
    },
    orderCount: 1,
    acceptedOrdersCount: 1,
    notAcceptedOrdersCount: 0,
    moneyHidden: true,
  });
  assert.equal(answer.driver.financial.transactions[0].amount, 36, 'the original is untouched');
  assert.equal(driverAnswerForAdmin(staffWithMoney, answer), answer);
  assert.equal(driverAnswerForAdmin(owner, answer), answer);
});

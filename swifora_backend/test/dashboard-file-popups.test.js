// An account's file opened as a popup over another page or list: what is
// pressed in it opens on top of it, the file shows the change, and a button
// that changes something is never answered with «ask to see it». Run as they
// are: popup-close.js, the pressed files and main.js's own functions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET = 'swifora-file-popups-test-jwt-secret-2026-q8';
process.env.SESSION_SECRET = 'swifora-file-popups-test-session-secret-2026-r3';
const { VIEW_PERMISSIONS } = require('../src/services/permissionRequests');

const js = (name) => fs.readFileSync(path.join(__dirname, '../src/public/js', name), 'utf8').replace(/\r\n/g, '\n');
const main = js('main.js');
const mainFunction = (name) => {
  const found = main.match(new RegExp(`\\n(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(found, name);
  return found[0];
};
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
const reply = (body, ok = true) => ({ ok, status: ok ? 200 : 403, json: async () => body });

class Element {
  constructor(id = '', classes = []) {
    const names = new Set(classes);
    Object.assign(this, { id, value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, dataset: {}, style: {}, listeners: {}, watchers: [], elements: { text: { value: '', focus() {} } } });
    const change = (work) => { work(); this.watchers.forEach((watcher) => watcher()); };
    this.classList = {
      contains: (name) => names.has(name),
      add: (name) => change(() => names.add(name)),
      remove: (name) => change(() => names.delete(name)),
    };
  }
  addEventListener(type, run) { (this.listeners[type] ||= []).push(run); }
  async fire(type, event = {}) {
    for (const run of this.listeners[type] || []) run({ preventDefault() {}, target: this, ...event });
    await settle();
  }
  querySelector(selector) { return selector.includes('.modal-box') ? null : (this.inside ||= new Element()); }
  querySelectorAll() { return []; }
  setAttribute() {}
  append() {}
  focus() {}
}

/** A dashboard with [overlays] and [pages], and the scripts [files] over main.js's [functions]. */
function dashboard({ files = [], functions = [], overlays = [], activePage = '', ...globals }) {
  const popups = Object.fromEntries(overlays.map((id) => [id, new Element(id, ['modal-overlay'])]));
  const elements = { ...popups };
  const document = Object.assign(new Element(), {
    readyState: 'complete',
    body: Object.assign(new Element(), { dataset: { freezeNotice: 'تم تجميد حسابك {لحد_متى}. {السبب_بجملة}' } }),
    createElement: () => new Element(),
    querySelectorAll: (selector) => {
      if (selector === '.modal-overlay') return Object.values(popups);
      return selector === '.modal-overlay.show' ? Object.values(popups).filter((popup) => popup.classList.contains('show')) : [];
    },
    getElementById: (id) => {
      if (id.startsWith('page-')) return new Element(id, id === `page-${activePage}` ? ['active-page'] : []);
      // A popup made only when it is first opened is not there before.
      if (id.startsWith('quickAccount-') && !popups[id]) return null;
      return (elements[id] ||= new Element(id));
    },
  });
  const window = {};
  const context = vm.createContext({
    window, document, Element, console, setTimeout, clearTimeout, encodeURIComponent,
    MutationObserver: class {
      constructor(run) { this.run = run; }
      observe(target) { target.watchers.push(this.run); }
    },
    requestAnimationFrame() {},
    escapeHtml: String, shekels: String, formatDisplayDate: String, formatDisplayDateTime: String,
    adminAccount: { isOwner: true }, adminActionCapability: 'cap',
    adminCan: () => true, askOwnerFirst: async () => false,
    adminConfirm: async () => true, adminPrompt: async () => '5', adminAlert: async () => {},
    adminFetch: async () => reply({ success: true, message: 'تم', driverRows: [], refusals: [], names: [], phones: [], expired: [], soon: [] }),
    PAYMENT_PARTIAL_MAX_DAYS: 30, FREEZE_REASON_MAX: 300, accountActionButton: () => '', readyTexts: () => [],
    ...globals,
  });
  vm.runInContext(['popup-close.js'].map(js).join('\n')
    + ['showPopup', 'accountFileShown', ...functions].map(mainFunction).join('')
    + files.map(js).join('\n'), context);
  const click = async (selector, dataset) => {
    const button = Object.assign(new Element(), { dataset });
    button.closest = (asked) => (asked === selector ? button : null);
    await document.fire('click', { target: button });
  };
  return { context, popups, click };
}

const layer = (popup) => Number(popup.style.zIndex);

// ------------------------------------------------------------------
// On top of the file
// ------------------------------------------------------------------
const FREEZE_KINDS = { driver: { path: 'drivers', title: '', refresh() {} } };
const OPENERS = [
  ['«سجّل دفعة منه»', { files: ['record-payment.js'] }, ({ context }) => context.openDriverPayment('d1')],
  ['a customer\'s refusals', { files: ['store-refusals.js'] }, ({ click }) => click('[data-refusals]', { refusals: 'list', id: 'c1' })],
  ['the licence', { files: ['driver-licence.js'] }, ({ context }) => context.openLicenceWindow('d1', 'سائق', '')],
  ['the length of a freeze', { files: ['freeze-days.js'], FREEZE_KINDS }, ({ context }) => context.openFreezeEndWindow('driver', 'd1', 'سائق', '')],
  ['a freeze', { files: ['freeze-days.js'], functions: ['frozenNoticeText', 'openFreezeWindow'], FREEZE_KINDS }, ({ context }) => context.openFreezeWindow('driver', 'd1', 'سائق')],
  ['the payment code', { functions: ['openPaymentCodeWindow'] }, ({ context }) => context.openPaymentCodeWindow('d1')],
  ['a driver\'s invoices', { functions: ['openDriverInvoices'], invoicesDriverId: '', loadDriverInvoicesPage: async () => {} }, ({ context }) => context.openDriverInvoices('d1')],
  ['a store\'s invoice', { functions: ['viewStoreInvoice'] }, ({ context }) => context.viewStoreInvoice('s1', 'i1')],
  ['a store order\'s chat', { functions: ['viewStoreOrderChat'] }, ({ context }) => context.viewStoreOrderChat('o1')],
];

for (const [name, setup, open] of OPENERS) {
  test(`${name}, pressed in a file that was opened from a list, opens over the file`, async () => {
    const page = dashboard({ overlays: ['listModal', 'quickAccount-driver'], ...setup });
    const { listModal, 'quickAccount-driver': file } = page.popups;
    listModal.classList.add('show');
    file.classList.add('show');
    assert.ok(layer(file) > layer(listModal), 'the file is over the list');
    await open(page);
    assert.ok(layer(listModal) > layer(file));
    // Not open before: it opens as always.
    const alone = dashboard({ overlays: ['listModal', 'quickAccount-driver'], ...setup });
    await open(alone);
    assert.equal(alone.popups.listModal.classList.contains('show'), true);
  });
}

test('an order pressed in a file that was opened from another order opens over the file; drawn again by itself it does not', async () => {
  const order = { _id: 'o2', status: 'pending', price: 0 };
  const nothing = () => '';
  const { context, popups } = dashboard({
    functions: ['openOrderDetails'], overlays: ['orderDetailsModal', 'quickAccount-driver'],
    adminFetch: async () => reply({ order }),
    adminOrderCustomer: () => ({}), adminOrderProvider: () => ({}), storeRequestMark: () => '', orderWindowParts: () => ({ top: '', more: '' }), openOrderWindow() {},
    adminOrderTypeLabel: nothing, adminOrderDate: nothing, adminOrderFormHtml: nothing, adminOrderPerson: nothing, adminOrderEnding: nothing,
    adminDeliveryPhotoHtml: nothing, adminOrderOffersTable: nothing, adminCopyValue: nothing, adminDeliveryCodeRow: nothing, adminOrderStatusBadge: nothing,
  });
  const { orderDetailsModal: window, 'quickAccount-driver': file } = popups;
  await context.openOrderDetails('o1');
  assert.equal(window.classList.contains('show'), true);
  file.classList.add('show');
  await context.openOrderDetails('o1', () => true);
  assert.ok(layer(file) > layer(window), 'live: under the file as it was');
  await context.openOrderDetails('o2');
  assert.ok(layer(window) > layer(file));
});

test('the small window of an action (a pin, a rating, a store\'s step) opens over a file opened after it', () => {
  const { context, popups } = dashboard({ files: ['order-fixes.js', 'order-money.js', 'order-window.js'], overlays: ['orderActionPopup', 'quickAccount-store'] });
  context.window.openActionPopup('أول', '');
  popups['quickAccount-store'].classList.add('show');
  context.window.openActionPopup('ثاني', '');
  assert.ok(layer(popups.orderActionPopup) > layer(popups['quickAccount-store']));
});

// ------------------------------------------------------------------
// The file shows the change
// ------------------------------------------------------------------
/** The files read again after [press], with [shown] popups over [activePage]. */
async function readAgain(activePage, shown, press, setup) {
  const again = [];
  const read = (name) => (id) => { again.push(`${name} ${id}`); };
  const page = dashboard({
    overlays: ['listModal', ...shown.map((kind) => `quickAccount-${kind}`)], activePage,
    searchDriverById: read('driver'), openStoreFile: read('store'), loadStoreBillingDetail: read('billing'), openStoreBilling: read('billing page'),
    loadMoneyDue() {}, loadCommissions() {}, loadDashboardStats() {}, refreshPayoutsModal() {}, closeListModal() {}, refreshDriverWaitingBadges() {},
    ...setup,
  });
  shown.forEach((kind) => page.popups[`quickAccount-${kind}`].classList.add('show'));
  await press(page);
  await settle();
  return again;
}

test('«أجّل التجميد» and its cancel: the file or the account that is open shows it, popup or page', async () => {
  const setup = { files: ['freeze-postponement.js'] };
  for (const mode of ['postpone', 'cancel']) {
    const press = (kind) => ({ click }) => click('[data-freeze-postpone]', { freezePostpone: mode, kind, id: 'x1', name: '' });
    const after = (page, shown, kind) => readAgain(page, shown, press(kind), setup);
    assert.deepEqual(await after('money-due', ['driver'], 'drivers'), ['driver x1']);
    assert.deepEqual(await after('money-due', ['store'], 'stores'), ['store x1']);
    // Not openStoreBilling: it would leave the page under the popup.
    assert.deepEqual(await after('money-due', ['billing'], 'stores'), ['billing x1']);
    assert.deepEqual(await after('drivers', [], 'drivers'), ['driver x1']);
    assert.deepEqual(await after('stores', [], 'stores'), ['store x1']);
    assert.deepEqual(await after('store-billing', [], 'stores'), ['billing page x1']);
    assert.deepEqual(await after('money-due', [], 'drivers'), [], 'from the list: no file to read');
  }
});

test('a licence day, a new name and the commission: the driver\'s file in a popup shows it', async () => {
  const licence = async ({ context }) => {
    context.openLicenceWindow('d1', 'سائق', '');
    context.document.getElementById('licenceDay').value = '2028-01-01';
    await context.document.getElementById('licenceForm').fire('submit');
  };
  const money = { payingDrivers: new Set(), setPayButtonsBusy() {}, payHowText: () => '' };
  const cases = [
    [licence, { files: ['driver-licence.js'] }],
    [({ context }) => context.confirmDriverName('d1', 'n1', 'اسم'), { files: ['account-changes.js'] }],
    [({ context }) => context.recordDriverPayment('d1', '', { kind: 'full', due: 5 }), { functions: ['recordDriverPayment'], ...money }],
    [({ context }) => context.resetDriverCommission('d1'), { functions: ['resetDriverCommission'] }],
    [({ context }) => context.refreshAfterCommissionChange('d1'), { functions: ['refreshAfterCommissionChange'] }],
  ];
  for (const [press, setup] of cases) {
    assert.deepEqual(await readAgain('home', ['driver'], press, setup), ['driver d1'], String(press));
    assert.deepEqual(await readAgain('drivers', [], press, setup), ['driver d1']);
    assert.deepEqual(await readAgain('home', [], press, setup), []);
  }
});

// ------------------------------------------------------------------
// A change goes on without the permission
// ------------------------------------------------------------------
/** Staff with [permissions] press a button; what happened. */
async function pressAsStaff(action, args, permissions = ['orders.view']) {
  const done = [];
  const between = (from, to) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from)));
  const document = new Element();
  const handlers = Object.fromEntries([action].map((name) => [name, (...given) => done.push(['handler', ...given])]));
  const context = vm.createContext({
    document, Element, adminActionHandlers: handlers, adminActionCapability: 'cap',
    adminAccount: { isOwner: false, permissions: new Set(permissions), viewPermissions: new Set(VIEW_PERMISSIONS), notForHim: new Set() },
    adminAccountRestricted: () => false,
    askOwnerToView: (permission) => done.push(['view', permission]),
    refuseAdminAttempt: () => done.push(['refused']),
  });
  vm.runInContext([
    ...['adminCanAskOwner', 'adminCanAskToView', 'adminCan'].map(mainFunction),
    between('const LIST_MODAL_PERMISSIONS', '/** Money this account may not see'),
    between("document.addEventListener(\n  'click',", '// ================================================\n// 5.'),
  ].join('\n'), context);
  const attributes = { 'data-admin-capability': 'cap', 'data-admin-action': action, 'data-admin-arg-count': String(args.length) };
  args.forEach((value, index) => { attributes[`data-admin-arg-${index + 1}`] = value; });
  const button = Object.assign(new Element(), { getAttribute: (name) => attributes[name] ?? null });
  button.closest = () => button;
  await document.fire('click', { target: button });
  return done;
}

test('«شيل السائق» and «رسالة» without the permission go on, so the server offers to send that exact change', async () => {
  assert.ok(VIEW_PERMISSIONS.includes('orders.driver') && VIEW_PERMISSIONS.includes('chat.send'), 'both open a list too');
  assert.deepEqual(await pressAsStaff('removeOrderDriver', ['order', 'o1']), [['handler', 'order', 'o1']]);
  assert.deepEqual(await pressAsStaff('messageOrderPerson', ['order', 'o1', 'driver']), [['handler', 'order', 'o1', 'driver']]);
  // Choosing a driver needs the list of drivers first.
  assert.deepEqual(await pressAsStaff('assignOrderDriver', ['order', 'o1']), [['view', 'orders.driver']]);
  assert.deepEqual(await pressAsStaff('openOrderDetails', ['o1'], []), [['view', 'orders.view']]);
  // The changes of the second batch are not taken for lists either.
  for (const [action, ...args] of [['acceptOrderForStore', 'order', 'o1'], ['pinStore', 's1'], ['hideRating', 'store', 's1', 'r1'],
    ['changeFreezeEnd', 'driver', 'd1'], ['editDriverLicence', 'd1'], ['approveDriverName', 'd1'], ['editBroadcast', 'users', 'm1'], ['withdrawBroadcast', 'users', 'm1']]) {
    assert.deepEqual(await pressAsStaff(action, args), [['handler', ...args]], action);
  }
});

test('«رسالة» of staff who may not write opens, and the refusal is said in it', async () => {
  const host = new Element();
  const overlay = new Element('orderDetailsModal', ['modal-overlay', 'show']);
  Object.assign(host, { isConnected: true, dataset: { orderWindow: 'order', orderId: 'o1' }, closest: () => overlay });
  const sent = [];
  const file = {
    kind: 'order', id: 'o1', number: '1', people: { customer: { id: 'c1', name: 'سارة' } }, priceChanges: [], timeline: [], edit: null,
    driver: {}, widen: {}, money: null, map: false,
  };
  const { context, popups } = dashboard({
    files: ['order-fixes.js', 'order-money.js', 'order-window.js'], overlays: ['orderActionPopup'],
    adminAccount: { isOwner: false }, adminCan: (permission) => permission !== 'chat.send', PERMISSION_DENIED_MESSAGE: 'لا',
    loadAccountNotes() {}, supportReplyRefused: (_id, _status, data) => data.message,
    adminFetch: async (url, options) => {
      if (!options) return reply({ success: true, file });
      sent.push([url, options.method]);
      return reply({ message: 'مش مخوّل' }, false);
    },
  });
  await context.window.openOrderWindow({ querySelector: () => host });
  await context.window.orderWindowAction('message', 'order', 'o1', 'customer');
  assert.equal(popups.orderActionPopup.classList.contains('show'), true);
  // In this small page one element stands for all the parts of the window.
  const form = popups.orderActionPopup.querySelector('.order-action-body').querySelector('form');
  form.elements.text.value = 'وينك؟';
  await form.fire('submit');
  assert.deepEqual(sent, [['/api/chat/admin/reply/c1', 'POST']]);
  assert.equal(form.textContent, 'مش مخوّل');
});

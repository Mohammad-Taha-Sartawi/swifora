// The dashboard's side of the owner's money tools of 2026-12-24
// (src/public/js/money-extras.js), run as it is: what each part shows, what
// it sends, and what a staff member is asked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/public/js/money-extras.js'), 'utf8');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Lets what a press started finish. */
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
const plain = (value) => JSON.parse(JSON.stringify(value));

/** The script with a fake page; [popup]: the last one opened. */
function load({ owner = true, permissions = null, answers = [], ...globals } = {}) {
  const seen = { sent: [], alerts: [], asked: [], refreshed: [], popup: null, billing: [] };
  const context = vm.createContext({
    escapeHtml,
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000001' },
    shekels: (value) => `${Number(value).toFixed(2)} ₪`,
    formatDisplayDateTime: (value) => `[${value}]`,
    PAY_VIA_LABELS: { cash: 'كاش', transfer: 'تحويل', wallet: 'محفظة' },
    adminAccount: { isOwner: owner },
    adminCan: (permission) => owner || (permissions || []).includes(permission),
    adminFetch: async (url, options) => {
      seen.sent.push([options?.method || 'GET', url, options?.body ? JSON.parse(options.body) : null]);
      const { status = 200, ...body } = answers.shift() || { success: true, message: 'تم' };
      return { ok: status < 400, json: async () => body };
    },
    adminAlert: (message) => seen.alerts.push(message),
    adminConfirm: async () => true,
    adminPrompt: async () => 'سبب  الإعفاء',
    myApprovalFor: async () => null,
    askOwnerFirst: async (...asked) => { if (owner) return false; seen.asked.push(asked); return true; },
    accountActionButton: (action, args, label) => `<button data-admin-action="${action}" data-args="${escapeHtml(JSON.stringify(args))}">${label}</button>`,
    accountSection: ({ key, title, fields, actions }) => `<section id="${key}">${title}${fields}${actions.join('')}</section>`,
    accountFileShown: () => false,
    storeBillingRequest: async (...args) => { seen.billing.push(args.slice(0, 3)); },
    refreshOrderWindows: (message) => seen.refreshed.push(message),
    openActionPopup: (title, html) => { seen.popup = fakePopup(title, html); return seen.popup; },
    document: { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null },
    ...globals,
  });
  context.window = context;
  vm.runInContext(source, context);
  return { page: context, act: context.moneyExtraActions, seen };
}

/** The popup's form: its fields are set by the test, then submitted. */
function fakePopup(title, html) {
  const listeners = {};
  const error = { textContent: '' };
  const button = { disabled: false, addEventListener: (type, run) => { listeners.back = run; } };
  const form = {
    elements: {},
    addEventListener: (type, run) => { listeners[type] = run; },
    querySelector: (selector) => {
      if (selector === '.form-error') return error;
      if (selector === '[data-own-back]') return html.includes('data-own-back') ? button : null;
      return button;
    },
    querySelectorAll: () => [button],
  };
  return {
    title, html, error, closed: false,
    content: { querySelector: () => form },
    close() { this.closed = true; },
    async submit(fields) {
      form.elements = Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, typeof value === 'boolean' ? { checked: value } : { value }]));
      await listeners.submit({ preventDefault() {} });
      await settle();
    },
    back: async () => { await listeners.back(); await settle(); },
  };
}

test('a store payment is undone from its account, and staff ask the owner first', async () => {
  const { page, act, seen } = load();
  assert.equal(page.storePaymentUndoPart('s1', null), '');
  assert.match(page.storePaymentUndoPart('s1', { id: 'p1', amount: 25, at: 'اليوم' }), /25\.00 ₪[\s\S]*undoStoreBillingPayment/);
  await act.undoStorePayment('s1', 'p1', 25);
  assert.deepEqual(plain(seen.billing), [['s1', '/payments/p1/undo', {}]]);
  const staff = load({ owner: false });
  await staff.act.undoStorePayment('s1', 'p1', 25);
  assert.deepEqual(plain(staff.seen.asked[0].slice(0, 2)), ['storePayUndo', { targetId: 's1', actionId: 'p1' }]);
  assert.equal(staff.seen.billing.length, 0);
});

test('the code’s lock: a button while it is locked, then who opened it', async () => {
  const { page, act, seen } = load();
  assert.equal(page.codeLockPart('driver', 'd1', null), '');
  assert.match(page.codeLockPart('driver', 'd1', { lockedUntil: 'x' }), /مقفول[\s\S]*unlockPaymentCode/);
  const opened = page.codeLockPart('store', 's1', { unlockedAt: 'x', unlockedByName: '<b>' });
  assert.doesNotMatch(opened, /unlockPaymentCode|<b>/);
  await act.unlockCode('driver', 'd1');
  await act.unlockCode('store', 's1');
  assert.deepEqual(plain(seen.sent), [['POST', '/admin/payment-confirmation/d1/unlock-code', {}]]);
  assert.deepEqual(plain(seen.billing), [['s1', '/unlock-code', {}]]);
});

test('a driver’s own commission: the owner only, with what it waits for', async () => {
  const own = { value: 0.5, common: 1, max: 5, setAt: 'x', byName: 'المدير', waits: 'subscription' };
  const { page, act, seen } = load();
  assert.equal(page.ownCommissionField({ ...own, value: null }), null);
  const [, value] = page.ownCommissionField(own);
  assert.match(value, /0\.50 ₪[\s\S]*بدل 1\.00 ₪[\s\S]*الاشتراك الشهري/);
  assert.match(page.ownCommissionButton('d1', 'سائق', own), /غيّر عمولته/);
  assert.equal(load({ owner: false }).page.ownCommissionButton('d1', 'سائق', own), '');

  act.openOwnCommission('d1', '<i>سائق', 0.5, 1, 5, 'free');
  assert.match(seen.popup.html, /بأيامه المجانية/);
  assert.doesNotMatch(seen.popup.html, /<i>سائق/);
  await seen.popup.submit({ value: '' });
  assert.match(seen.popup.error.textContent, /اكتب المبلغ/);
  await seen.popup.submit({ value: '1.5' });
  assert.equal(seen.popup.closed, true);
  await seen.popup.back();
  assert.deepEqual(plain(seen.sent), [
    ['PUT', '/admin/commissions/own-rate/d1', { value: 1.5 }], ['PUT', '/admin/commissions/own-rate/d1', { value: null }],
  ]);
});

test('the order’s window: let off, its undo, and what the customer got back', async () => {
  const { page, act, seen } = load();
  const file = {
    kind: 'order', id: 'a'.repeat(24), number: 'AAAAAAAA', canRefund: true, people: { customer: { id: 'c1', name: 'زبون' } },
    exemptions: [
      { kind: 'order', id: 'a', side: 'driver', amount: 1.16, can: true, active: null },
      { kind: 'storeOrder', id: 'b', side: 'store', amount: 5, active: { id: 'x1', amount: 5, at: 'x', byName: 'سارة', reason: '<b>' } },
    ],
    refunds: [{ amount: 10, how: 'كاش', at: 'x', reason: 'غلط', cancelledAt: 'y' }],
  };
  const html = page.orderMoneyExtras(file);
  assert.match(html, /اعفِ السائق من العمولة \(1\.16 ₪\)/);
  assert.match(html, /انعفى من عمولة المتجر[\s\S]*undoOrderExemption/);
  assert.match(html, /ملغي: رجّعنا للزبون 10\.00 ₪/);
  assert.match(html, /recordCustomerRefund/);
  assert.doesNotMatch(html, /<b>/);
  assert.equal(page.orderMoneyExtras({ exemptions: [], refunds: [], canRefund: false }), '');
  assert.doesNotMatch(load({ owner: false }).page.orderMoneyExtras(file), /recordCustomerRefund/);

  await act.exemptOrder('order', 'a1', 1.16, '');
  await act.undoExemption('storeOrder', 'b1', 'x1', 5);
  assert.deepEqual(plain(seen.sent), [
    ['POST', '/admin/commission-exemptions/order/a1', { reason: 'سبب الإعفاء' }],
    ['POST', '/admin/commission-exemptions/storeOrder/b1/undo', { exemptionId: 'x1' }],
  ]);
  assert.equal(seen.refreshed.length, 2);
  const staff = load({ owner: false });
  await staff.act.exemptOrder('storeOrder', 'b1', 5, 'paid');
  assert.deepEqual(plain(staff.seen.asked[0].slice(0, 2)), ['commissionExempt', { targetId: 'b1', orderKind: 'storeOrder', note: 'سبب الإعفاء' }]);
  assert.equal(staff.seen.sent.length, 0);
});

test('money given back: checked, sent once with its number, and again only after the warning', async () => {
  const { act, seen } = load({ answers: [{ status: 409, code: 'ABOVE_TOTAL', message: 'أكبر. متأكد؟' }, { success: true, message: 'انسجّل' }] });
  await act.openCustomerRefund('c1', 'زبون');
  assert.match(seen.popup.html, /name="orderNumber"/);
  assert.doesNotMatch(seen.popup.html, /name="tellCustomer" checked/, 'the customer is not told unless ticked');
  const fields = { amount: '10', payVia: 'cash', reason: 'تأخير', orderNumber: '', tellCustomer: false };
  for (const [change, error] of [[{ amount: '1.5' }, /شواكل/], [{ payVia: '' }, /كيف/], [{ reason: ' ' }, /السبب/]]) {
    await seen.popup.submit({ ...fields, ...change });
    assert.match(seen.popup.error.textContent, error);
  }
  assert.equal(seen.sent.length, 0);
  await seen.popup.submit(fields);
  assert.deepEqual(seen.sent.map(([, , body]) => [body.amount, body.confirmed, body.requestId]), [
    [10, false, '00000000-0000-4000-8000-000000000001'], [10, true, '00000000-0000-4000-8000-000000000001'],
  ]);
  assert.equal(seen.popup.closed, true);

  // Somebody gave back on this order already: asked too, and «no» sends nothing.
  const again = load({ answers: [{ status: 409, code: 'ALREADY_GIVEN', message: 'رجّعنا قبل. متأكد؟' }], adminConfirm: async () => false });
  await again.act.openCustomerRefund('c1', 'زبون', 'order', 'abc', 'ABC');
  await again.seen.popup.submit(fields);
  assert.deepEqual([again.seen.sent.length, again.seen.popup.closed], [1, false]);
  const sure = load({ answers: [{ status: 409, code: 'ALREADY_GIVEN', message: 'رجّعنا قبل. متأكد؟' }, { success: true, message: 'انسجّل' }] });
  await sure.act.openCustomerRefund('c1', 'زبون', 'order', 'abc', 'ABC');
  await sure.seen.popup.submit(fields);
  assert.deepEqual(sure.seen.sent.map(([, , body]) => body.confirmed), [false, true]);

  const staff = load({ owner: false });
  await staff.act.openCustomerRefund('c1', 'زبون', 'order', 'abc', 'ABC');
  assert.doesNotMatch(staff.seen.popup.html, /name="orderNumber"/);
  await staff.seen.popup.submit(fields);
  const [kind, asked] = staff.seen.asked[0];
  assert.deepEqual([kind, asked.targetId, asked.note, asked.orderId, asked.actionId], ['customerRefund', 'c1', 'تأخير', 'abc', 'ABC']);
  assert.equal(staff.seen.sent.length, 0);
});

test('the customer’s file: its list needs the permission, and is safe to read', async () => {
  assert.equal(load({ owner: false }).page.customerRefundsSection('c1', 'زبون'), '');
  const reader = load({ owner: false, permissions: ['customerRefunds.view'] });
  assert.doesNotMatch(reader.page.customerRefundsSection('c1', 'زبون'), /recordCustomerRefund/);
  const box = { dataset: { refundsOf: 'c1' }, isConnected: true, innerHTML: '' };
  const { page } = load({
    answers: [{ success: true, total: 5, refunds: [
      { id: 'r1', customerId: 'c1', amount: 5, how: 'كاش', at: 'x', reason: '<img>', told: true },
      { id: 'r2', customerId: 'c1', amount: 7, how: 'كاش', at: 'x', reason: 'غلط', cancelledAt: 'y', cancelledByName: 'سارة' },
    ] }],
  });
  await page.loadCustomerRefunds({ querySelector: () => box });
  assert.match(box.innerHTML, /المجموع: <strong>5\.00 ₪/);
  assert.equal(box.innerHTML.match(/cancelCustomerRefund/g).length, 1, 'a cancelled one has no button');
  assert.doesNotMatch(box.innerHTML, /<img>/);
});

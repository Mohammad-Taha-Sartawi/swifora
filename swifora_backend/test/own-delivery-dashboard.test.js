// «بوصّلها أنا» around the dashboard (the owner, 2026-12-25): its insurance
// case has no driver and no delivery to open, its words follow where the
// order is, and the switch says the commission as it is set. Drawn by the
// real code of insurance.js, main.js, quick-access.js and
// store-own-delivery.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../src/public/js', name), 'utf8').replace(/\r\n/g, '\n');
const main = read('main.js');
const quick = read('quick-access.js');

function fn(name) {
  const match = main.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

function block(source, from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return source.slice(start, end);
}

const ID = '68abcdef0123456789abcdef';
const NUMBER = '<bdi dir="ltr" class="qa-order">89abcdef</bdi>';

const page = vm.createContext({
  document: { readyState: 'loading', addEventListener() {}, getElementById: () => null },
  window: {},
  adminCan: () => true,
  adminActionCapability: 'cap',
  formatDisplayDateTime: String,
  shekels: (value) => `${value} ₪`,
  dataNumber: String,
});
vm.runInContext([
  fn('escapeHtml'),
  quick,
  block(quick, '  function quickStoreOrderHtml(order) {', '  // ---- The search in the top bar'),
  read('insurance.js'),
  block(main, 'const FOLLOW_UP_GROUPS = Object.freeze({', '\n});') + '\n});',
  fn('followUpItemAction'),
  block(main, 'const STORE_ORDER_STATUS_LABELS', '/**\n * A store\'s order counts in the stores list.'),
].join('\n'), page);
const draw = (code, value) => { page.value = value; return vm.runInContext(code, page); };

test('the case of an order the store delivered itself: the store reported it, its order opens, and the store is compensated', () => {
  const c = {
    id: 'c1', orderId: ID, storeOrderId: ID, providerId: null, storeId: 's1', status: 'open', reason: 'customer_refused',
    reportedAt: 'now', order: { description: 'كعك', storeName: 'مخبز' }, beneficiaries: [], store: { name: 'مخبز' },
  };
  const own = draw('insuranceCaseHtml(value)', c);
  assert.ok(own.includes(`data-open-store-order="${ID}"`));
  assert.doesNotMatch(own, /data-ins-order=/);
  assert.match(own, /<dt>بلاغ المتجر<\/dt>/);
  assert.doesNotMatch(own, /السائق/);
  assert.match(own, /المتجر وصّل بنفسه[^<]*عوّضه عن المشوار/);
  assert.match(own, /name="storeAmount"/);

  // An order a driver took, from a store too: as before.
  const driver = draw('insuranceCaseHtml(value)', { ...c, orderId: 'aaaaaaaaaaaaaaaaaaaaaaaa', providerId: 'd1' });
  assert.match(driver, /data-ins-order="aaaaaaaaaaaaaaaaaaaaaaaa"/);
  assert.match(driver, /<dt>بلاغ السائق<\/dt>/);
  assert.match(driver, /المتجر استرجع الأغراض: لا تعويض له عادةً، والسائق يُعوَّض عن المشوار\./);
});

test('«فتح» on الرئيسية opens the order the case is about', () => {
  assert.match(draw("followUpItemAction('insurance-cases', value)", { id: 'c1', orderId: ID, storeOrderId: ID }), new RegExp(`^<button type="button" class="follow-up-open" data-open-store-order="${ID}">فتح</button>$`));
  assert.match(draw("followUpItemAction('insurance-cases', value)", { id: 'c1', orderId: ID }), new RegExp(`data-admin-action="openOrderDetails"[^>]* data-admin-arg-1="${ID}"`));
});

test('«وصّلها» only for what the store delivered', () => {
  const badge = (extra) => draw('storeOrderStatusBadge(value)', { status: 'ready', fulfillment: 'store', ...extra });
  const popup = (extra) => draw('quickStoreOrderHtml(value)', { id: ID, status: 'ready', fulfillment: 'store', ...extra });
  assert.match(badge({ pickupStage: 'handed_over' }), /المتجر وصّلها بنفسه/);
  assert.match(popup({ pickupStage: 'handed_over' }), /المتجر وصّلها بنفسه/);
  for (const extra of [
    { status: 'preparing' }, { pickupStage: 'waiting_customer' }, { status: 'cancelled', pickupStage: 'no_show' }, { status: 'cancelled' },
  ]) {
    for (const html of [badge(extra), popup(extra)]) {
      assert.doesNotMatch(html, /وصّلها بنفسه/, JSON.stringify(extra));
      assert.match(html, /توصيل المتجر بنفسه/);
    }
  }
});

test('the number of a store order keeps its order beside Arabic words', () => {
  assert.equal(draw('quickStoreOrderLink(value)', ID), `<button type="button" class="qa-link" data-open-store-order="${ID}" title="افتح الطلب">طلب ${NUMBER}</button>`);
  assert.ok(draw('quickStoreOrderHtml(value)', { id: ID, status: 'ready' }).includes(`طلب ${NUMBER} ·`));
  // The list behind a figure does not say «طلب» twice.
  assert.doesNotMatch(main, /quickStoreOrderLink\([^,()]+, `طلب /);
});

test('a commission dropped because the customer did not take it says so', () => {
  const row = vm.createContext({ escapeHtml: String, storeMoney: String, timeCell: () => '', payHowText: () => '', STORE_BILLING_KIND_LABELS: {}, STORE_BILLING_METHOD_LABELS: {}, OTHER_METHOD_LABEL: '' });
  vm.runInContext(`${block(main, 'const STORE_VOID_REASONS', '\n});')}\n});\n${fn('storeBillingEntryRow')}`, row);
  assert.match(vm.runInContext("storeBillingEntryRow({ kind: 'own_delivery', voided: true, voidReason: 'store_delivery_not_received' })", row), /ملغاة: الزبون ما استلم/);
});

/** store-own-delivery.js on a page of its own; the server answers [commission]. */
async function ownDeliverySwitch(commission) {
  const els = {};
  const element = () => {
    const classes = new Set();
    const listeners = {};
    return {
      dataset: {}, textContent: '', disabled: false, className: '',
      classList: { add: (name) => classes.add(name), contains: (name) => classes.has(name) },
      setAttribute() {},
      addEventListener: (name, handler) => { listeners[name] = handler; },
      click: () => listeners.click?.(),
    };
  };
  const listeners = [];
  const asked = [];
  const context = vm.createContext({
    document: {
      getElementById: (id) => { els[id] ??= element(); return els[id]; },
      addEventListener: (name, handler) => { if (name === 'admin:page-open') listeners.push(handler); },
    },
    shekels: (value) => `${value} ₪`,
    adminDialog: async ({ message }) => { asked.push(message); return true; },
    adminFetch: async (_url, init) => ({
      ok: true,
      json: async () => ({ success: true, enabled: init?.method === 'PUT', message: 'تم', ...(commission ? { commission } : {}) }),
    }),
  });
  vm.runInContext(read('store-own-delivery.js'), context);
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  listeners.forEach((handler) => handler({ detail: { page: 'store-own-delivery' } }));
  await settle();
  els.storeOwnDeliveryEnabled.click();
  await settle();
  return { status: els.storeOwnDeliveryStatus.textContent, question: asked[0] };
}

test('the switch and its question say the commission as it is set', async () => {
  for (const [commission, words] of [
    [{ type: 'fixed', value: 2, vatPercent: 16 }, '(2 ₪ + ضريبة)'],
    [{ type: 'fixed', value: 1.5, vatPercent: 0 }, '(1.5 ₪)'],
    [{ type: 'percent', value: 10, vatPercent: 16 }, '(10% من سعر توصيله + ضريبة)'],
    [{ type: 'fixed', value: 0, vatPercent: 16 }, '(هلأ 0 ₪)'],
  ]) {
    const { status, question } = await ownDeliverySwitch(commission);
    assert.ok(status.includes(words), status);
    assert.ok(question.includes(words), question);
  }
});

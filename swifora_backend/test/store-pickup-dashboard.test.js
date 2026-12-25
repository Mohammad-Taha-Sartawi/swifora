// «استلام من المحل» in the dashboard: the owner's switch above the store
// orders (js/store-pickup.js), the list with its filter, its own stage
// words and the old-app warning, the order's popup, and the store's file
// («مسح الجوالات القديمة»). The pieces are drawn by the real code of
// main.js, quick-access.js and store-pickup.js. The server's side:
// test/store-pickup.test.js, integration/store-pickup.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const { ALL_PERMISSIONS, requiredPermission, ruleFor } = require('../src/services/adminPermissions');
const { VIEW_PERMISSIONS } = require('../src/services/permissionRequests');
const { ACTIONS } = require('../src/services/adminUiLabels');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const quick = read('src/public/js/quick-access.js');
const pickupJs = read('src/public/js/store-pickup.js');
const view = read('src/views/admin/index.ejs');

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

const ID = 'abcdef0123456789abcdef01';

/** A delivery row and a pickup row as GET /admin/stores/orders sends them. */
function row(overrides = {}) {
  return {
    id: ID,
    status: 'preparing',
    fulfillment: 'delivery',
    pickupStage: null,
    handedOverAt: null,
    noShowAt: null,
    noShowAllowedAt: null,
    insuranceFee: 0,
    debtCharge: 0,
    collectTotal: null,
    adminCancellable: true,
    oldAppBlockedAt: null,
    storeId: 's1',
    storeName: 'مخبز الأمل',
    customerName: 'سارة',
    customerPublicId: '52017',
    description: 'خبز',
    phone: '0599000111',
    location: 'نابلس، رفيديا',
    goodsPrice: 30,
    refuseReason: '',
    cancelledBy: null,
    cancelReason: '',
    expiredWaitingFor: null,
    orderId: null,
    orderStatus: null,
    deliveryStage: null,
    deliveryCancelReason: '',
    noDriverAlertAt: null,
    prepMinutes: null,
    createdAt: '2026-12-22T10:00:00.000Z',
    agreedAt: null,
    readyAt: null,
    chatMessages: 0,
    ...overrides,
  };
}

function pickupRow(overrides = {}) {
  return row({
    fulfillment: 'pickup',
    location: 'استلام من المحل',
    insuranceFee: 1,
    debtCharge: 4,
    collectTotal: 35,
    ...overrides,
  });
}

/** The store orders page of main.js, with the list it loads. */
function ordersPage(answer, { fulfillment = 'all', status = 'all' } = {}) {
  const els = {
    storeOrdersList: { innerHTML: '' },
    storeOrdersCounts: { innerHTML: '' },
    storeOrderStatusFilter: { value: status, addEventListener() {} },
    storeOrderFulfillmentFilter: { value: fulfillment, addEventListener() {} },
  };
  const asked = [];
  const context = vm.createContext({
    document: { getElementById: (id) => els[id] || null },
    adminActionCapability: 'cap',
    adminFetch: async (url) => {
      asked.push(url);
      return { ok: true, json: async () => answer };
    },
    listPageToLoad: (_key, page) => page || 1,
    listPagePastEnd: () => false,
    listPagerHtml: () => '',
    quickAccountLink: (_kind, _id, label) => label,
    quickStoreOrderLink: (id) => `طلب ${String(id).slice(-8)}`,
    quickOrderNumber: (id) => String(id).slice(-8),
    quickOrderLink: (id) => `توصيل ${String(id).slice(-8)}`,
    timeCell: (value) => `<td>${value}</td>`,
    formatDisplayDate: (value) => `[d ${value}]`,
    formatDisplayDateTime: (value) => `[dt ${value}]`,
  });
  vm.runInContext([
    fn('escapeHtml'),
    fn('shekels'),
    fn('accountActionButton'),
    'let storeOrdersStore = null;',
    block(main, '// ---- Orders from stores ----', "\ndocument.getElementById('storeOrderStatusFilter')"),
    block(quick, '  function quickStoreOrderHtml(order) {', '  // ---- The search in the top bar'),
  ].join('\n'), context);
  return { els, asked, run: (code) => vm.runInContext(code, context) };
}

const actions = (html) => [...html.matchAll(/data-admin-action="([^"]+)"/g)].map((m) => m[1]);

test('the pages: the switch in its own window, the second filter, the script after main.js', () => {
  const html = ejs.render(fs.readFileSync(path.join(root, 'src/views/admin/index.ejs'), 'utf8'), {
    csrfToken: 'test-token',
    assetVersion: 'abc123',
    adminTimeFormat: '12h',
    adminAccount: undefined,
  }, { filename: path.join(root, 'src/views/admin/index.ejs') });
  const page = html.slice(html.indexOf('id="page-store-pickup"'), html.indexOf('id="page-money-due"'));
  const orders = html.slice(html.indexOf('id="page-store-orders"'), html.indexOf('id="page-store-pickup"'));
  assert.ok(page.length > 0 && orders.length > 0);

  // The switch: shown to whoever sees the stores, switched with stores.pickup.
  assert.match(page, /<section id="storePickupPanel" class="maintenance-panel" data-perm-any="stores\.view" aria-labelledby="storePickupTitle">/);
  assert.match(page, /<div id="storePickupBar" class="feature-bar" data-state="loading">/);
  assert.match(page, /<strong id="storePickupTitle">استلام من المحل<\/strong>/);
  assert.match(page, /<button type="button" id="storePickupEnabled" class="feature-switch" role="switch" aria-checked="false" aria-labelledby="storePickupTitle storePickupState" data-perm-disable="stores\.pickup" disabled>/);
  for (const id of ['storePickupStatus', 'storePickupState', 'storePickupMessage']) assert.ok(page.includes(`id="${id}"`), id);

  // The filters: the state, then delivery or pickup.
  const toolbar = orders.slice(orders.indexOf('class="feedback-toolbar"'), orders.indexOf('id="storeOrdersCounts"'));
  assert.match(toolbar, /<select id="storeOrderFulfillmentFilter" aria-label="طريقة استلام الطلب">\s*<option value="all">توصيل واستلام<\/option>\s*<option value="delivery">توصيل فقط<\/option>\s*<option value="pickup">استلام من المحل فقط<\/option>\s*<option value="store">المتجر وصّلها بنفسه فقط<\/option>\s*<\/select>/);
  assert.ok(toolbar.indexOf('id="storeOrderStatusFilter"') < toolbar.indexOf('id="storeOrderFulfillmentFilter"'));
  assert.match(toolbar, /<option value="ready">جاهزة \(أُرسلت للسائقين أو بانتظار الزبون\)<\/option>/);

  // store-pickup.js uses main.js (adminFetch, adminDialog): loaded after it.
  assert.match(view, /<script src="\/js\/store-pickup\.js\?v=<%= assetVersion %>"><\/script>/);
  const script = html.indexOf('/js/store-pickup.js?v=abc123');
  assert.ok(script > html.indexOf('/js/main.js?v=abc123'));
  assert.ok(script > html.indexOf('/js/maintenance.js?v=abc123'));
  assert.equal(html.split('/js/store-pickup.js').length, 2, 'once');
  // The dashboard's CSP: no inline styles or handlers in the new markup.
  assert.doesNotMatch(orders + page, /style=|\son[a-z]+=/);
});

test('the permissions the page names are the server\'s', () => {
  assert.ok(ALL_PERMISSIONS.includes('stores.pickup'));
  assert.equal(requiredPermission(ruleFor('GET', '/admin/stores/pickup')), 'stores.view');
  assert.equal(requiredPermission(ruleFor('PUT', '/admin/stores/pickup')), 'stores.pickup');
  // «مسح الجوالات القديمة»: the button, its label and the route agree.
  const oldPhones = requiredPermission(ruleFor('DELETE', `/admin/stores/${ID}/pickup-app/old-phones`));
  assert.equal(oldPhones, 'stores.edit');
  assert.match(main, /\n {2}clearStoreOldPhones: 'stores\.edit',\n/);
  assert.match(block(main, 'const adminActionHandlers = Object.freeze({', '\n});'), /\n {2}clearStoreOldPhones,\n/);
  assert.deepEqual(ACTIONS.clearStoreOldPhones, ['مسح الجوالات القديمة لمتجر', 'stores.edit']);
});

test('the words of a state: a pickup has its own once ready, a delivery keeps today\'s', () => {
  const page = ordersPage({});
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(STORE_PICKUP_STAGE_LABELS)')), {
    waiting_customer: 'جاهزة، بانتظار الزبون ليستلمها من المحل',
    handed_over: 'استلمها الزبون من المحل',
    no_show: 'الزبون ما إجا (ألغاها المتجر)',
  });
  const text = (order) => page.run(`storeOrderStatusText(${JSON.stringify(order)})`);
  const badge = (order) => page.run(`storeOrderStatusBadge(${JSON.stringify(order)})`);

  // Deliveries, and rows of a server from before the field: as today.
  assert.equal(text({ status: 'ready' }), 'جاهزة وأُرسلت للسائقين');
  assert.equal(text({ status: 'ready', fulfillment: 'delivery', pickupStage: null }), 'جاهزة وأُرسلت للسائقين');
  assert.equal(text({ status: 'cancelled', pickupStage: null }), 'أُلغيت');
  assert.equal(text({ status: 'somethingNew' }), 'somethingNew');
  assert.equal(badge({ status: 'ready', fulfillment: 'delivery', pickupStage: null }), '<span class="paid-badge">جاهزة وأُرسلت للسائقين</span>');
  assert.equal(badge({ status: 'preparing' }), '<span class="reset-badge">قيد التحضير</span>');
  assert.equal(badge({ status: 'refused' }), '<span class="unpaid-badge">رفضها المتجر</span>');
  assert.equal(badge({ status: 'refused', refusedBy: null }), '<span class="unpaid-badge">رفضها المتجر</span>');
  assert.equal(badge({ status: 'refused', refusedBy: 'admin' }), '<span class="unpaid-badge">رفضها الفريق بدل المتجر</span>');
  assert.equal(badge({ status: 'expired', fulfillment: 'delivery' }), '<span class="unpaid-badge">انتهت المهلة</span>');

  // A pickup: before ready the usual words, then its own; always labelled.
  const label = ' <span class="reset-badge">استلام من المحل</span>';
  assert.equal(text({ status: 'preparing', fulfillment: 'pickup', pickupStage: null }), 'قيد التحضير');
  assert.equal(badge({ status: 'preparing', fulfillment: 'pickup', pickupStage: null }), `<span class="reset-badge">قيد التحضير</span>${label}`);
  assert.equal(badge({ status: 'ready', fulfillment: 'pickup', pickupStage: 'waiting_customer' }),
    `<span class="reset-badge">جاهزة، بانتظار الزبون ليستلمها من المحل</span>${label}`);
  assert.equal(badge({ status: 'ready', fulfillment: 'pickup', pickupStage: 'handed_over' }),
    `<span class="paid-badge">استلمها الزبون من المحل</span>${label}`);
  assert.equal(badge({ status: 'cancelled', fulfillment: 'pickup', pickupStage: 'no_show' }),
    `<span class="unpaid-badge">الزبون ما إجا (ألغاها المتجر)</span>${label}`);
  // Never «أُرسلت للسائقين» for a pickup.
  for (const stage of ['waiting_customer', 'handed_over', 'no_show']) {
    assert.doesNotMatch(badge({ status: stage === 'no_show' ? 'cancelled' : 'ready', fulfillment: 'pickup', pickupStage: stage }), /للسائقين/);
  }

  // Every place that names a store order's state uses the same words.
  assert.equal(main.split('STORE_ORDER_STATUS_LABELS[order.status]').length, 2, 'only inside storeOrderStatusText');
  assert.match(fn('deletedAccountOrderStatus'), /\? storeOrderStatusText\(order\)/);
  assert.match(fn('openStoreOrdersPopup'), /escapeHtml\(\[storeOrderStatusText\(order\), order\.customerName,/);
  assert.match(main, /data-open-store-order="\$\{escapeHtml\(order\._id\)\}"[^\n]*escapeHtml\(\[storeOrderStatusText\(order\), order\.customerName\]/);
});

test('a store\'s counts in the stores list: pickups are not «أُرسلت للسائقين»', () => {
  const page = ordersPage({});
  const html = (orders) => page.run(`storeOrderCountsHtml(${JSON.stringify(orders)})`);
  assert.equal(html({ total: 9, active: 1, ready: 5 }), '9 طلب<br><small>عند المتجر: 1 · أُرسلت للسائقين: 5</small>');
  assert.equal(html({ total: 9, active: 1, ready: 5, pickup: 2 }), '9 طلب<br><small>عند المتجر: 1 · أُرسلت للسائقين: 3 · استلام من المحل: 2</small>');
  assert.equal(html({ total: 0 }), '<small>لا توجد طلبات</small>');
  assert.equal(html(undefined), '<small>لا توجد طلبات</small>');
  assert.doesNotMatch(html({ total: 2, pickup: 2, ready: 2 }), /undefined|NaN/);

  // A pickup waiting for its customer is still at the store: it is in
  // «عند المتجر» (what keeps the store from being deleted), and named.
  assert.equal(html({ total: 3, active: 0, ready: 2, pickup: 2, pickupWaiting: 1 }),
    '3 طلب<br><small>عند المتجر: 1 · أُرسلت للسائقين: 0 · استلام من المحل: 2 (بانتظار الزبون: 1)</small>');
  assert.equal(html({ total: 9, active: 2, ready: 5, pickup: 3, pickupWaiting: 2 }),
    '9 طلب<br><small>عند المتجر: 4 · أُرسلت للسائقين: 2 · استلام من المحل: 3 (بانتظار الزبون: 2)</small>');
  // All of them handed over: the figures as they were.
  assert.equal(html({ total: 9, active: 1, ready: 5, pickup: 2, pickupWaiting: 0 }), html({ total: 9, active: 1, ready: 5, pickup: 2 }));
});

test('the list asks with the chosen filter and counts the waiting pickups', async () => {
  const answer = {
    orders: [],
    counts: { pending: 2, ready: 5, cancelled: 1 },
    pickupCounts: { waiting: 1, handedOver: 2 },
  };
  const page = ordersPage(answer, { fulfillment: 'pickup', status: 'ready' });
  await page.run('loadStoreOrders(1)');
  assert.deepEqual(page.asked, ['/admin/stores/orders?status=ready&fulfillment=pickup&page=1']);
  const counts = page.els.storeOrdersCounts.innerHTML;
  assert.match(counts, / · مرفوضة: \d+ · /, 'by the store or by the team for it');
  // Of the 5 ready, 3 are pickups: 2 went to the drivers.
  assert.match(counts, /جاهزة وأُرسلت للسائقين: 2 · /);
  assert.match(counts, / · استلام من المحل بانتظار الزبون: 1 · استلمها الزبون من المحل: 2$/);
  assert.match(counts, /بانتظار سعر المتجر: 2 · /);

  // A server from before the feature: the old figures, zero waiting.
  const old = ordersPage({ orders: [], counts: { ready: 5 } });
  await old.run('loadStoreOrders()');
  assert.deepEqual(old.asked, ['/admin/stores/orders?status=all&fulfillment=all&page=1']);
  assert.match(old.els.storeOrdersCounts.innerHTML, /جاهزة وأُرسلت للسائقين: 5 · .* · استلام من المحل بانتظار الزبون: 0$/);
  assert.doesNotMatch(old.els.storeOrdersCounts.innerHTML, /undefined|NaN/);

  // Both filters load the first page again when changed.
  assert.match(main, /getElementById\('storeOrderStatusFilter'\)\?\.addEventListener\('change', \(\) => loadStoreOrders\(1\)\);\ndocument\.getElementById\('storeOrderFulfillmentFilter'\)\?\.addEventListener\('change', \(\) => loadStoreOrders\(1\)\);/);
});

test('a pickup row: what the store collects, when it was ready and how it ended', async () => {
  const list = async (order) => {
    const page = ordersPage({ orders: [order], counts: {}, pickupCounts: {} });
    await page.run('loadStoreOrders(1)');
    return page.els.storeOrdersList.innerHTML;
  };

  // Waiting for its customer: the money apart, the cancel button stays.
  const waiting = await list(pickupRow({
    status: 'ready', pickupStage: 'waiting_customer', adminCancellable: true, readyAt: '2026-12-22T11:00:00.000Z',
  }));
  assert.match(waiting, /<span class="reset-badge">جاهزة، بانتظار الزبون ليستلمها من المحل<\/span> <span class="reset-badge">استلام من المحل<\/span>/);
  assert.match(waiting, /<br><small>ثمن البضاعة: 30.00 ₪<\/small><br><small>تأمين الطلب: 1.00 ₪<\/small><br><small>دين تأمين على الزبون: 4.00 ₪<\/small><br><small>يقبض المتجر من الزبون: 35.00 ₪<\/small><br><small>جهزت: \[dt 2026-12-22T11:00:00\.000Z\]<\/small>/);
  assert.match(waiting, /<small>العنوان: استلام من المحل<\/small>/);
  assert.deepEqual(actions(waiting), ['cancelStoreOrderByAdmin']);
  assert.doesNotMatch(waiting, /التوصيل:|التسليم:|سُلّمت|الزبون ما إجا:|للسائقين|undefined/);

  // Handed over: closed, no cancel; no insurance or debt line when zero.
  const handed = await list(pickupRow({
    status: 'ready',
    pickupStage: 'handed_over',
    adminCancellable: false,
    insuranceFee: 0,
    debtCharge: 0,
    collectTotal: 30,
    readyAt: '2026-12-22T11:00:00.000Z',
    handedOverAt: '2026-12-22T11:20:00.000Z',
  }));
  assert.match(handed, /<span class="paid-badge">استلمها الزبون من المحل<\/span>/);
  assert.match(handed, /<br><small>ثمن البضاعة: 30.00 ₪<\/small><br><small>يقبض المتجر من الزبون: 30.00 ₪<\/small><br><small>جهزت: [^<]+<\/small><br><small>سُلّمت: \[dt 2026-12-22T11:20:00\.000Z\]<\/small>/);
  assert.doesNotMatch(handed, /تأمين الطلب|دين تأمين/);
  assert.deepEqual(actions(handed), []);

  // «الزبون ما إجا»: only the reason, not «ألغاها المتجر أثناء التحضير».
  const noShow = await list(pickupRow({
    status: 'cancelled',
    pickupStage: 'no_show',
    adminCancellable: false,
    cancelledBy: 'store',
    cancelReason: 'الزبون <b>لم</b> يحضر',
    readyAt: '2026-12-22T11:00:00.000Z',
    noShowAt: '2026-12-22T12:05:00.000Z',
  }));
  assert.match(noShow, /<span class="unpaid-badge">الزبون ما إجا \(ألغاها المتجر\)<\/span>/);
  assert.match(noShow, /<br><small>السبب: الزبون &lt;b&gt;لم&lt;\/b&gt; يحضر<\/small>/);
  assert.match(noShow, /<br><small>الزبون ما إجا: \[dt 2026-12-22T12:05:00\.000Z\]<\/small>/);
  assert.doesNotMatch(noShow, /أثناء التحضير/);
  assert.deepEqual(actions(noShow), []);

  // Not priced yet: no money line with an empty amount.
  const fresh = await list(pickupRow({ status: 'pending', goodsPrice: null, insuranceFee: 0, debtCharge: 0, collectTotal: null }));
  assert.doesNotMatch(fresh, /ثمن البضاعة: |يقبض المتجر|جهزت|null|undefined/);
  assert.deepEqual(actions(fresh), ['cancelStoreOrderByAdmin']);

  // A pickup the team cancelled while it waited is a plain cancellation.
  const byTeam = await list(pickupRow({ status: 'cancelled', pickupStage: null, adminCancellable: false, cancelledBy: 'admin', cancelReason: 'طلب الزبون' }));
  assert.match(byTeam, /<br><small>ألغتها الإدارة: طلب الزبون<\/small>/);
});

test('stuck on an old app: the warning in the state cell, and the cancel button', async () => {
  const page = ordersPage({
    orders: [pickupRow({ status: 'preparing', oldAppBlockedAt: '2026-12-22T11:30:00.000Z' })],
    counts: {},
  });
  await page.run('loadStoreOrders(1)');
  const html = page.els.storeOrdersList.innerHTML;
  assert.match(html, /<\/span><br><small><strong>حاول المتجر تجهيزه من تطبيق قديم \(\[d 2026-12-22T11:30:00\.000Z\]\): لا يكتمل حتى يحدّث المتجر التطبيق، أو ألغِ الطلب\.<\/strong><\/small>/);
  assert.deepEqual(actions(html), ['cancelStoreOrderByAdmin']);
  // Printed from the row's own field only.
  assert.match(fn('loadStoreOrders'), /const oldApp = order\.oldAppBlockedAt\n/);
  const without = ordersPage({ orders: [pickupRow({ status: 'preparing' })], counts: {} });
  await without.run('loadStoreOrders(1)');
  assert.doesNotMatch(without.els.storeOrdersList.innerHTML, /تطبيق قديم/);
});

test('a delivery row is drawn as before', async () => {
  const delivery = row({
    status: 'ready',
    adminCancellable: false,
    orderId: 'fedcba9876543210fedcba98',
    orderStatus: 'fulfilling',
    deliveryStage: 'picked_up',
    insuranceFee: 1,
    debtCharge: 4,
    collectTotal: 35,
    readyAt: '2026-12-22T11:00:00.000Z',
  });
  const page = ordersPage({ orders: [delivery], counts: {} });
  await page.run('loadStoreOrders(1)');
  const html = page.els.storeOrdersList.innerHTML;
  assert.match(html, /<td><span class="paid-badge">جاهزة وأُرسلت للسائقين<\/span><br><small>التوصيل: السائق في الطريق<\/small><br><small>التسليم: استلم السائق البضاعة \(برمز التسليم\)<\/small><\/td>/);
  assert.doesNotMatch(html, /استلام من المحل|يقبض المتجر|تأمين الطلب|دين تأمين|جهزت|undefined/);

  // A row of a server from before the feature (none of the new fields).
  const old = { ...row({ status: 'preparing' }) };
  for (const key of ['fulfillment', 'pickupStage', 'handedOverAt', 'noShowAt', 'noShowAllowedAt', 'insuranceFee',
    'debtCharge', 'collectTotal', 'adminCancellable', 'oldAppBlockedAt']) delete old[key];
  const before = ordersPage({ orders: [old], counts: {} });
  await before.run('loadStoreOrders(1)');
  const oldHtml = before.els.storeOrdersList.innerHTML;
  assert.match(oldHtml, /<td><span class="reset-badge">قيد التحضير<\/span><br><button type="button" class="action-btn"[^>]*data-admin-action="cancelStoreOrderByAdmin"/);
  assert.doesNotMatch(oldHtml, /استلام من المحل|undefined/);

  // A store that cancelled while preparing still reads so.
  const cancelled = ordersPage({ orders: [row({ status: 'cancelled', adminCancellable: false, cancelledBy: 'store', cancelReason: 'نفد' })], counts: {} });
  await cancelled.run('loadStoreOrders(1)');
  assert.match(cancelled.els.storeOrdersList.innerHTML, /<br><small>ألغاها المتجر أثناء التحضير: نفد<\/small>/);
});

test('the order\'s popup: the pickup rows, its stage and the cancel button while it waits', () => {
  const page = ordersPage({});
  const popup = (order) => page.run(`quickStoreOrderHtml(${JSON.stringify(order)})`);
  const rowOf = (html, name) => html.match(new RegExp(`<span class="label">${name}</span><span class="value">(.*?)</span></div>`))?.[1];

  const waiting = popup(pickupRow({ status: 'ready', pickupStage: 'waiting_customer', adminCancellable: true }));
  assert.equal(rowOf(waiting, 'طريقة الاستلام'), 'استلام من المحل');
  assert.equal(rowOf(waiting, 'ثمن البضاعة'), '30.00 ₪');
  assert.equal(rowOf(waiting, 'تأمين الطلب'), '1.00 ₪');
  assert.equal(rowOf(waiting, 'دين تأمين على الزبون'), '4.00 ₪');
  assert.equal(rowOf(waiting, 'يقبض المتجر من الزبون'), '35.00 ₪');
  assert.equal(rowOf(waiting, 'مرحلة الاستلام'), 'جاهزة، بانتظار الزبون ليستلمها من المحل');
  assert.equal(rowOf(waiting, 'العنوان'), 'استلام من المحل');
  assert.match(waiting, /<span class="reset-badge">جاهزة، بانتظار الزبون ليستلمها من المحل<\/span> <span class="reset-badge">استلام من المحل<\/span>/);
  assert.deepEqual(actions(waiting), ['cancelStoreOrderByAdmin']);
  assert.doesNotMatch(waiting, /طلب التوصيل|>التسليم<|للسائقين|undefined/);

  const handed = popup(pickupRow({ status: 'ready', pickupStage: 'handed_over', adminCancellable: false, insuranceFee: 0, debtCharge: 0, collectTotal: 30 }));
  assert.equal(rowOf(handed, 'مرحلة الاستلام'), 'استلمها الزبون من المحل');
  assert.equal(rowOf(handed, 'يقبض المتجر من الزبون'), '30.00 ₪');
  assert.equal(rowOf(handed, 'تأمين الطلب'), undefined);
  assert.equal(rowOf(handed, 'دين تأمين على الزبون'), undefined);
  assert.deepEqual(actions(handed), []);

  const noShow = popup(pickupRow({ status: 'cancelled', pickupStage: 'no_show', adminCancellable: false, cancelledBy: 'store', cancelReason: 'لم يحضر' }));
  assert.equal(rowOf(noShow, 'مرحلة الاستلام'), 'الزبون ما إجا (ألغاها المتجر)');
  assert.equal(rowOf(noShow, 'الإلغاء'), 'لم يحضر');
  assert.doesNotMatch(noShow, /أثناء التحضير/);

  // Before the price there is nothing to collect yet.
  const fresh = popup(pickupRow({ status: 'pending', goodsPrice: null, insuranceFee: 0, debtCharge: 0, collectTotal: null }));
  assert.equal(rowOf(fresh, 'طريقة الاستلام'), 'استلام من المحل');
  assert.equal(rowOf(fresh, 'يقبض المتجر من الزبون'), undefined);
  assert.equal(rowOf(fresh, 'مرحلة الاستلام'), undefined);

  // A delivery: none of the pickup rows, its own as before.
  const delivery = popup(row({
    status: 'ready', adminCancellable: false, orderId: 'fedcba9876543210fedcba98', orderStatus: 'fulfilling', deliveryStage: 'picked_up', insuranceFee: 1, debtCharge: 4, collectTotal: 35,
  }));
  for (const name of ['طريقة الاستلام', 'تأمين الطلب', 'دين تأمين على الزبون', 'يقبض المتجر من الزبون', 'مرحلة الاستلام']) {
    assert.equal(rowOf(delivery, name), undefined, name);
  }
  assert.equal(rowOf(delivery, 'التسليم'), 'استلم السائق البضاعة (برمز التسليم)');
  assert.match(delivery, /<span class="paid-badge">جاهزة وأُرسلت للسائقين<\/span><\/p>/);
  assert.deepEqual(actions(delivery), []);
  assert.deepEqual(actions(popup(row({ status: 'preparing' }))), ['cancelStoreOrderByAdmin']);
  // The labels live in main.js: the popup guards them as it does the others.
  assert.match(quick, /typeof STORE_PICKUP_STAGE_LABELS !== 'undefined' \? STORE_PICKUP_STAGE_LABELS : null, order\.pickupStage/);
});

test('the store\'s bill names the debt line; the old phones are cleared with DELETE', () => {
  const labels = block(main, 'const STORE_BILLING_KIND_LABELS = Object.freeze({', '});');
  assert.match(labels, /\n {2}insurance_debt: 'دين تأمين على زبون \(قبضه المتجر للمنصة\)',\n/);
  assert.match(labels, /\n {2}insurance: 'تأمين طلب',\n/);

  const text = (app) => vm.runInNewContext(`${fn('storePickupAppText')}\nstorePickupAppText(${JSON.stringify(app)})`, {
    formatDisplayDate: (value) => `[${value}]`,
  });
  assert.equal(text(null), '');
  assert.equal(text({ ready: false, capableAt: '2026-12-20', oldPhones: 2, lastOldAt: '2026-12-21' }),
    'غير متاح: 2 جوال على نسخة قديمة من التطبيق، آخر استعمال [2026-12-21]');
  assert.equal(text({ ready: false, capableAt: null, oldPhones: 1, lastOldAt: null }), 'غير متاح: 1 جوال على نسخة قديمة من التطبيق');
  assert.equal(text({ ready: true, capableAt: '2026-12-20', oldPhones: 0, lastOldAt: null }), 'متاح: تطبيق المتجر محدَّث');
  assert.equal(text({ ready: false, capableAt: null, oldPhones: 0, lastOldAt: null }), 'غير متاح: المتجر لم يفتح النسخة الجديدة من التطبيق بعد');

  // The feature itself is switched off (as it ships): an updated app is
  // ready for it, but no customer is offered a pickup, so never «متاح».
  const textWith = (app, enabled) => vm.runInNewContext(`${fn('storePickupAppText')}\nstorePickupAppText(${JSON.stringify(app)}, ${JSON.stringify(enabled)})`, {
    formatDisplayDate: (value) => `[${value}]`,
  });
  const updated = { ready: true, capableAt: '2026-12-20', oldPhones: 0, lastOldAt: null };
  assert.equal(textWith(updated, false), 'غير متاح الآن: الميزة متوقفة لكل المتاجر من «طلبات المتاجر» (تطبيق المتجر محدَّث وجاهز لها)');
  assert.doesNotMatch(textWith(updated, false), /^متاح/);
  assert.equal(textWith(updated, true), 'متاح: تطبيق المتجر محدَّث');
  // What stands in the store's own way is said whatever the switch.
  for (const enabled of [true, false]) {
    assert.equal(textWith({ ready: false, capableAt: '2026-12-20', oldPhones: 2, lastOldAt: null }, enabled), 'غير متاح: 2 جوال على نسخة قديمة من التطبيق');
    assert.equal(textWith({ ready: false, capableAt: null, oldPhones: 0, lastOldAt: null }, enabled), 'غير متاح: المتجر لم يفتح النسخة الجديدة من التطبيق بعد');
  }
  // The file hands the switch to it (routes/adminStores.js `pickupEnabled`).
  assert.match(fn('renderStoreFile'), /storePickupAppText\(store\.pickupApp, store\.pickupEnabled\)/);

  // The button asks first, then sends DELETE through storeRequest (which
  // shows the server's message and draws the file again).
  const handler = fn('clearStoreOldPhones');
  assert.match(handler, /if \(!await adminConfirm\('امسح فقط إذا أكّد المتجر أن الجوال القديم لم يعد يُستعمل[^']*متابعة؟'\)\) return;\n {2}storeRequest\(id, '\/pickup-app\/old-phones', \{ method: 'DELETE' \}\);/);
  assert.match(fn('renderStoreFile'), /store\.pickupApp\?\.oldPhones > 0\n\s+\? accountActionButton\('clearStoreOldPhones', \[id\], 'مسح الجوالات القديمة', 'mobile-screen-button'\)/);
  // Its question promises nothing the switch may deny: customers see the
  // pickup only while the feature is switched on.
  const question = handler.match(/adminConfirm\('([^']*)'\)/)[1];
  assert.doesNotMatch(question, /بعدها يظهر «استلام من المحل» للزبائن عند هذا المتجر\./);
  assert.match(question, /ما دامت الميزة مشغّلة من «طلبات المتاجر»/);
});

// ---- js/store-pickup.js, run against a stand-in for the page ----

function element() {
  const classes = new Set();
  const listeners = {};
  return {
    dataset: {},
    attributes: {},
    textContent: '',
    disabled: false,
    get className() { return [...classes].join(' '); },
    set className(value) {
      classes.clear();
      String(value).split(/\s+/).filter(Boolean).forEach((name) => classes.add(name));
    },
    classList: {
      add: (name) => classes.add(name),
      contains: (name) => classes.has(name),
    },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener(name, handler) { listeners[name] = handler; },
    click() { return listeners.click?.(); },
  };
}

/** Lets the script's pending promises run. */
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

async function pickupSwitch({
  enabled = false, can = () => true, restricted = false, locked = false, confirm = true, getFails = false, put,
  hold = false,
} = {}) {
  const els = {
    storePickupPanel: element(),
    storePickupBar: element(),
    storePickupEnabled: element(),
    storePickupState: element(),
    storePickupStatus: element(),
    storePickupMessage: element(),
  };
  els.storePickupBar.dataset.state = 'loading';
  els.storePickupEnabled.disabled = true;
  if (locked) els.storePickupEnabled.classList.add('perm-locked');
  // [hold]: while true every answer waits in [held] until the test lets it
  // go (`release`), so answers can arrive in another order than asked. What
  // an answer says is decided when it is asked, as on the server.
  const state = { enabled, getFails, hold };
  const held = [];
  const calls = [];
  const dialogs = [];
  const pageListeners = [];
  const context = vm.createContext({
    document: {
      getElementById: (id) => els[id] || null,
      addEventListener: (name, handler) => { if (name === 'admin:page-open') pageListeners.push(handler); },
    },
    adminCan: can,
    adminAccountRestricted: () => restricted,
    adminDialog: async (options) => { dialogs.push(options); return confirm; },
    adminFetch: async (url, init = {}) => {
      const method = init.method || 'GET';
      calls.push({ method, url, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers });
      const answer = async () => {
        if (method === 'GET') {
          if (state.getFails) return { ok: false, json: async () => ({}) };
          const seen = state.enabled;
          return { ok: true, json: async () => ({ enabled: seen, updatedAt: null }) };
        }
        if (put) return put(JSON.parse(init.body));
        state.enabled = JSON.parse(init.body).enabled;
        const saved = state.enabled;
        return { ok: true, json: async () => ({ success: true, enabled: saved, updatedAt: 'now', message: saved ? 'تم التشغيل' : 'تم الإيقاف' }) };
      };
      if (!state.hold) return answer();
      let result;
      let failure = null;
      try {
        result = await answer();
      } catch (error) {
        failure = error;
      }
      await new Promise((resolve) => held.push({ method, release: resolve }));
      if (failure) throw failure;
      return result;
    },
  });
  vm.runInContext(pickupJs, context);
  await settle();
  return {
    els,
    calls,
    dialogs,
    state,
    held,
    /** Lets the oldest held answer of [method] arrive. */
    release: async (method) => {
      const index = held.findIndex((item) => item.method === method);
      assert.ok(index >= 0, `no ${method} answer is held`);
      held.splice(index, 1)[0].release();
      await settle();
    },
    toggle: els.storePickupEnabled,
    open: async (page) => { pageListeners.forEach((handler) => handler({ detail: { page } })); await settle(); },
    click: async () => { els.storePickupEnabled.click(); await settle(); },
  };
}

test('the switch: read at the start, off until switched on, asks before switching on', async () => {
  assert.match(pickupJs, /adminFetch\('\/admin\/stores\/pickup'\)/);
  assert.match(pickupJs, /adminFetch\('\/admin\/stores\/pickup', \{\s*method: 'PUT',/);

  const page = await pickupSwitch();
  assert.deepEqual(page.calls.map((call) => `${call.method} ${call.url}`), ['GET /admin/stores/pickup']);
  assert.equal(page.els.storePickupBar.dataset.state, 'off');
  assert.equal(page.toggle.attributes['aria-checked'], 'false');
  assert.equal(page.toggle.disabled, false);
  assert.equal(page.els.storePickupState.textContent, 'متوقف');
  assert.equal(page.els.storePickupStatus.textContent, 'متوقف: كل طلبات المتاجر توصيل.');

  // Switching on: the question, then PUT { enabled: true } and the server's words.
  await page.click();
  assert.equal(page.dialogs.length, 1);
  assert.equal(page.dialogs[0].kind, 'confirm');
  assert.equal(page.dialogs[0].message, 'سيظهر للزبائن خيار «استلام من المحل» عند المتاجر التي حدّثت تطبيقها. المتاجر على نسخة قديمة لا يظهر عندها. هل تريد التشغيل؟');
  const sent = page.calls.at(-1);
  assert.equal(sent.method, 'PUT');
  assert.equal(sent.url, '/admin/stores/pickup');
  assert.deepEqual(sent.body, { enabled: true });
  assert.equal(sent.headers['Content-Type'], 'application/json');
  assert.equal(page.els.storePickupBar.dataset.state, 'on');
  assert.equal(page.toggle.attributes['aria-checked'], 'true');
  assert.equal(page.els.storePickupState.textContent, 'مفعّل');
  assert.equal(page.els.storePickupStatus.textContent, 'مفعّل: الزبون يختار «استلام من المحل» عند المتاجر التي حدّثت تطبيقها.');
  assert.equal(page.els.storePickupMessage.textContent, 'تم التشغيل');
  assert.equal(page.els.storePickupMessage.className, 'settings-message success');
  assert.equal(page.toggle.disabled, false);

  // Switching off does not ask.
  await page.click();
  assert.equal(page.dialogs.length, 1);
  assert.deepEqual(page.calls.at(-1).body, { enabled: false });
  assert.equal(page.els.storePickupBar.dataset.state, 'off');
  assert.equal(page.els.storePickupMessage.textContent, 'تم الإيقاف');
});

test('the switch: «لا» sends nothing; a refusal leaves it as it was', async () => {
  const declined = await pickupSwitch({ confirm: false });
  await declined.click();
  assert.equal(declined.dialogs.length, 1);
  assert.deepEqual(declined.calls.map((call) => call.method), ['GET']);
  assert.equal(declined.els.storePickupBar.dataset.state, 'off');
  assert.equal(declined.toggle.disabled, false);

  // The server refuses (no permission): its words, and still off.
  const refused = await pickupSwitch({
    put: async () => ({ ok: false, json: async () => ({ success: false, message: 'أنت غير مخوّل للقيام بهذا الإجراء.' }) }),
  });
  await refused.click();
  assert.equal(refused.calls.at(-1).method, 'PUT');
  assert.equal(refused.els.storePickupBar.dataset.state, 'off');
  assert.equal(refused.toggle.attributes['aria-checked'], 'false');
  assert.equal(refused.els.storePickupMessage.textContent, 'أنت غير مخوّل للقيام بهذا الإجراء.');
  assert.equal(refused.els.storePickupMessage.className, 'settings-message error');
  assert.equal(refused.toggle.disabled, false);

  // The connection drops while saving.
  const dropped = await pickupSwitch({ enabled: true, put: async () => { throw new Error('offline'); } });
  await dropped.click();
  assert.equal(dropped.els.storePickupBar.dataset.state, 'on');
  assert.equal(dropped.els.storePickupMessage.className, 'settings-message error');
  assert.equal(dropped.toggle.disabled, false);
});

test('the switch: nothing is sent once main.js locked it, unknown when it cannot be read, silent without stores.view', async () => {
  // main.js locks a [data-perm-disable] field the account may neither change
  // nor ask the owner for (the next test: for which accounts that is).
  assert.match(main, /each\('\[data-perm-disable\]', \(element\) => \{\n\s+if \(!adminCan\(element\.dataset\.permDisable\) && !askableChange\(element\.dataset\.permDisable\)\) lockField\(element\);/);
  const locked = await pickupSwitch({ enabled: true, locked: true });
  assert.equal(locked.els.storePickupBar.dataset.state, 'on');
  assert.equal(locked.toggle.disabled, true);
  await locked.click();
  assert.deepEqual(locked.calls.map((call) => call.method), ['GET']);

  // Unknown: the error text and a disabled switch; nothing is sent.
  const unknown = await pickupSwitch({ getFails: true });
  assert.equal(unknown.els.storePickupBar.dataset.state, 'unknown');
  assert.equal(unknown.toggle.disabled, true);
  assert.equal(unknown.els.storePickupState.textContent, 'غير معروف');
  assert.match(unknown.els.storePickupStatus.textContent, /تعذر معرفة حالة «استلام من المحل»/);
  assert.equal(unknown.els.storePickupStatus.className, 'feature-bar-message error');
  await unknown.click();
  assert.deepEqual(unknown.calls.map((call) => call.method), ['GET']);
  // Opening the page again reads it again.
  unknown.state.getFails = false;
  unknown.state.enabled = true;
  await unknown.open('stores');
  assert.equal(unknown.calls.length, 1, 'only its own window');
  await unknown.open('store-pickup');
  assert.equal(unknown.calls.length, 2);
  assert.equal(unknown.els.storePickupBar.dataset.state, 'on');
  assert.equal(unknown.els.storePickupStatus.className, 'feature-bar-message');
  assert.equal(unknown.toggle.disabled, false);
  // A read that fails later keeps what was known.
  unknown.state.getFails = true;
  await unknown.open('store-pickup');
  assert.equal(unknown.els.storePickupBar.dataset.state, 'on');

  // Not for an account that does not see the stores, or must first set its sign-in.
  const noView = await pickupSwitch({ can: (permission) => permission !== 'stores.view' });
  await noView.open('store-pickup');
  assert.deepEqual(noView.calls, []);
  const restricted = await pickupSwitch({ restricted: true });
  await restricted.open('store-pickup');
  assert.deepEqual(restricted.calls, []);
});

test('store-pickup.js keeps the dashboard\'s rules', () => {
  // No inline styles or handlers, nothing written as HTML.
  assert.doesNotMatch(pickupJs, /style=|\son[a-z]+=|innerHTML/);
  // The question is the dashboard's own window (closes by a click outside).
  assert.match(pickupJs, /await adminDialog\(\{\s*kind: 'confirm',/);
  assert.doesNotMatch(pickupJs, /\b(?:alert|confirm|prompt)\(/);
});

// ---- Added after the review ----

/**
 * The switch and its box as main.js leaves them for [account]: the real
 * applyPermissionVisibility over the page's two marked elements.
 */
function permissionsOnSwitch({ permissions = [], isOwner = false, mustChangePassword = false } = {}) {
  const toggle = Object.assign(element(), { tagName: 'BUTTON', type: 'button' });
  toggle.dataset.permDisable = view.match(/id="storePickupEnabled"[^>]*data-perm-disable="([^"]+)"/)[1];
  const panel = element();
  panel.dataset.permAny = view.match(/id="storePickupPanel"[^>]*data-perm-any="([^"]+)"/)[1];
  const marked = { '[data-perm-disable]': [toggle], '[data-perm-any]': [panel] };
  const context = vm.createContext({
    Element: class Element {},
    document: { getElementById: () => null, querySelectorAll: (selector) => marked[selector] || [] },
    adminAccount: {
      isOwner,
      permissions: new Set(permissions),
      // As index.ejs hands them over (data-view-permissions).
      viewPermissions: new Set(VIEW_PERMISSIONS),
      notForHim: new Set(),
      mustChangePassword,
      mustSetupTwoFactor: false,
    },
    ACTION_PERMISSIONS: {},
    PAGE_PERMISSIONS: {},
    FIELD_PERMISSIONS: {},
  });
  vm.runInContext([
    'adminAccountRestricted', 'isMoneyPermission', 'adminCanAskOwner', 'adminCan', 'adminCanAny',
    'adminActionArgs', 'adminActionPermission', 'hiddenMoney', 'pageHidden', 'lockField', 'askableChange',
    'applyPermissionVisibility',
  ].map(fn).join('\n'), context);
  vm.runInContext('applyPermissionVisibility()', context);
  return {
    locked: toggle.classList.contains('perm-locked'),
    hidden: panel.classList.contains('perm-hidden'),
    can: (permission) => vm.runInContext(`adminCan(${JSON.stringify(permission)})`, context),
  };
}

test('the switch without stores.pickup: left open, the server refuses and the owner is asked; nothing changes meanwhile', async () => {
  // Changing the switch is a change like any other in the dashboard (the
  // owner, 2026-12-14): not money, not a page to see, so a staff member
  // without it may ask the owner for it and its switch is not locked.
  assert.equal(requiredPermission(ruleFor('PUT', '/admin/stores/pickup')), 'stores.pickup');
  assert.equal(VIEW_PERMISSIONS.includes('stores.pickup'), false);
  const viewer = permissionsOnSwitch({ permissions: ['stores.view'] });
  assert.equal(viewer.can('stores.pickup'), false);
  assert.deepEqual([viewer.locked, viewer.hidden], [false, false]);
  // With it, and for the owner: open as well.
  assert.deepEqual(permissionsOnSwitch({ permissions: ['stores.view', 'stores.pickup'] }).locked, false);
  assert.deepEqual(permissionsOnSwitch({ isOwner: true }).locked, false);
  // Locked only for an account that may not ask yet (its sign-in is not set up).
  assert.equal(permissionsOnSwitch({ permissions: ['stores.view'], mustChangePassword: true }).locked, true);
  // Without «عرض المتاجر» the whole box is hidden.
  assert.equal(permissionsOnSwitch({ permissions: [] }).hidden, true);

  // The press of that staff member: the question, the PUT, and the server's
  // refusal as adminFetch hands it back once main.js (offerOwnerRequest)
  // has offered to send the request to the owner.
  const refusal = {
    success: false,
    code: 'ADMIN_PERMISSION_DENIED',
    message: 'أنت غير مخوّل للقيام بهذا الإجراء.',
    requestable: true,
    change: true,
    permission: 'stores.pickup',
  };
  const page = await pickupSwitch({
    can: viewer.can,
    locked: viewer.locked,
    put: async () => ({ ok: false, status: 403, json: async () => refusal }),
  });
  assert.equal(page.toggle.disabled, false);
  await page.click();
  assert.equal(page.dialogs.length, 1, 'switching on still asks first');
  assert.deepEqual(page.calls.map((call) => call.method), ['GET', 'PUT']);
  assert.deepEqual(page.calls.at(-1).body, { enabled: true });
  // Nothing changed: still off, and the switch can be pressed again.
  assert.equal(page.els.storePickupBar.dataset.state, 'off');
  assert.equal(page.toggle.attributes['aria-checked'], 'false');
  assert.equal(page.els.storePickupState.textContent, 'متوقف');
  assert.equal(page.toggle.disabled, false);
  // No red refusal is left behind a request that went to the owner.
  assert.equal(page.els.storePickupMessage.textContent, 'لم يتغيّر شيء: تشغيل أو إيقاف «استلام من المحل» يحتاج موافقة المدير.');
  assert.equal(page.els.storePickupMessage.className, 'settings-message');

  // A refusal nobody can be asked about stays a refusal, in red.
  const final = await pickupSwitch({
    put: async () => ({ ok: false, status: 403, json: async () => ({ success: false, code: 'ADMIN_PERMISSION_DENIED', message: refusal.message }) }),
  });
  await final.click();
  assert.equal(final.els.storePickupMessage.textContent, refusal.message);
  assert.equal(final.els.storePickupMessage.className, 'settings-message error');
  assert.equal(final.els.storePickupBar.dataset.state, 'off');
});

test('the switch: an answer asked for before a save never undoes what the save showed', async () => {
  const page = await pickupSwitch();
  assert.equal(page.els.storePickupBar.dataset.state, 'off');

  // The page is opened again on a slow connection: its read is on its way.
  page.state.hold = true;
  await page.open('store-pickup');
  assert.deepEqual(page.held.map((item) => item.method), ['GET']);
  // Meanwhile the switch is pressed and confirmed; the save answers first.
  await page.click();
  assert.deepEqual(page.held.map((item) => item.method), ['GET', 'PUT']);
  await page.release('PUT');
  assert.equal(page.els.storePickupBar.dataset.state, 'on');
  assert.equal(page.els.storePickupMessage.textContent, 'تم التشغيل');
  // The older read (it saw «متوقف») arrives after it: dropped.
  await page.release('GET');
  assert.equal(page.els.storePickupBar.dataset.state, 'on');
  assert.equal(page.toggle.attributes['aria-checked'], 'true');
  assert.equal(page.els.storePickupState.textContent, 'مفعّل');
  assert.equal(page.els.storePickupStatus.textContent, 'مفعّل: الزبون يختار «استلام من المحل» عند المتاجر التي حدّثت تطبيقها.');
  assert.equal(page.toggle.disabled, false);

  // Two reads: the one asked first answers last, with what is no longer so.
  page.state.enabled = true;
  await page.open('store-pickup');
  page.state.enabled = false; // switched off from another browser
  await page.open('store-pickup');
  assert.deepEqual(page.held.map((item) => item.method), ['GET', 'GET']);
  const [first, second] = page.held.splice(0, 2);
  second.release();
  await settle();
  assert.equal(page.els.storePickupBar.dataset.state, 'off');
  first.release();
  await settle();
  assert.equal(page.els.storePickupBar.dataset.state, 'off', 'the newest answer stays');
});

test('the switch: nothing is read while a save is on its way', async () => {
  const page = await pickupSwitch();
  page.state.hold = true;
  await page.click();
  assert.deepEqual(page.calls.map((call) => call.method), ['GET', 'PUT']);
  assert.equal(page.toggle.disabled, true);
  assert.equal(page.els.storePickupMessage.textContent, 'جاري الحفظ...');

  // The page is opened again before the save answered: no read is sent (it
  // could come back after the save, with the state from before it), and
  // «جاري الحفظ...» stays.
  await page.open('store-pickup');
  assert.deepEqual(page.calls.map((call) => call.method), ['GET', 'PUT']);
  assert.deepEqual(page.held.map((item) => item.method), ['PUT']);
  assert.equal(page.els.storePickupMessage.textContent, 'جاري الحفظ...');
  // A second press while saving sends nothing either.
  await page.click();
  assert.deepEqual(page.calls.map((call) => call.method), ['GET', 'PUT']);

  await page.release('PUT');
  assert.equal(page.els.storePickupBar.dataset.state, 'on');
  assert.equal(page.els.storePickupMessage.textContent, 'تم التشغيل');
  assert.equal(page.toggle.disabled, false);
  // Once saved, opening the page reads again.
  page.state.hold = false;
  await page.open('store-pickup');
  assert.deepEqual(page.calls.map((call) => call.method), ['GET', 'PUT', 'GET']);
  assert.equal(page.els.storePickupBar.dataset.state, 'on');
});

test('switched on, the pickup switch has the colours of a feature that is on; the warning look is the maintenance switch\'s own', () => {
  const css = read('src/public/css/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1].trim(), body: match[2] }));
  // What a switch that is on looks like: its icon, its track, its word.
  const on = rules.filter((rule) => /\.feature-switch\[aria-checked="true"\]|\.feature-bar\[data-state="on"\]/.test(rule.selector));
  const bySelector = (selector) => on.filter((rule) => rule.selector === selector);
  assert.match(bySelector('.feature-switch[aria-checked="true"] .feature-switch-track')[0].body, /background: var\(--success\)/);
  assert.match(bySelector('.feature-switch[aria-checked="true"] .feature-switch-label')[0].body, /color: var\(--success-text\)/);
  assert.match(bySelector('.feature-bar[data-state="on"] .feature-bar-icon')[0].body, /var\(--success/);

  // The warning colours belong to the maintenance switch alone (on = the
  // apps are stopped), by its id: never to every switch in the same box.
  const warning = on.filter((rule) => /--warning/.test(rule.body));
  assert.deepEqual(warning.map((rule) => rule.selector).sort(), [
    '#maintenancePanel .feature-bar[data-state="on"] .feature-bar-icon',
    '#maintenancePanel .feature-switch[aria-checked="true"] .feature-switch-label',
    '#maintenancePanel .feature-switch[aria-checked="true"] .feature-switch-track',
  ]);
  // The pickup switch sits in the same box, under another id, and nothing
  // in the stylesheet paints it apart.
  assert.match(view, /<section id="maintenancePanel" class="maintenance-panel"/);
  assert.match(view, /<section id="storePickupPanel" class="maintenance-panel"/);
  assert.ok(rules.some((rule) => rule.selector === '.maintenance-panel'), 'the shared box keeps its layout');
  assert.equal(rules.some((rule) => /storePickup/i.test(rule.selector)), false);
});

test('«بوصّلها أنا»: apart from the drivers’ and from «استلام من المحل», in the counts and the page', async () => {
  const page = ordersPage({
    orders: [], counts: { ready: 6 }, pickupCounts: { waiting: 1, handedOver: 0 }, ownDeliveryCounts: { waiting: 1, handedOver: 2 },
  });
  await page.run('loadStoreOrders(1)');
  const counts = page.els.storeOrdersCounts.innerHTML;
  assert.match(counts, /جاهزة وأُرسلت للسائقين: 2 · /);
  assert.match(counts, / · استلام من المحل بانتظار الزبون: 1 · المتجر بالطريق للزبون: 1 · المتجر وصّلها: 2$/);
  assert.equal(page.run('storeOrderCountsHtml({ total: 9, active: 1, ready: 6, pickup: 2, pickupWaiting: 2, ownDelivery: 3, ownWaiting: 1 })'),
    '9 طلب<br><small>عند المتجر: 3 · أُرسلت للسائقين: 1 · استلام من المحل: 2 (بانتظار الزبون: 1) · بيوصّلها المتجر بنفسه: 3 (بالطريق: 1)</small>');
});

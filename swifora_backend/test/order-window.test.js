// The order window's pieces that need no database: who may do what, the
// sentences of the activity log, the figures, the addresses it takes, the
// map's own arithmetic, and the drawing done by js/order-window.js.
// With the real routes: integration/order-window.integration.js and
// integration/order-drivers.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET = 'swifora-order-window-test-jwt-secret-2026-k4';
process.env.SESSION_SECRET = 'swifora-order-window-test-session-secret-2026-m7';

const { ALL_PERMISSIONS, requiredPermission, ruleFor } = require('../src/services/adminPermissions');
const { describeActivity } = require('../src/services/activitySentence');
const { orderMoney } = require('../src/services/orderMoney');
const { orderSplit } = require('../src/services/orderSplit');
const { composeDescription, editableFields } = require('../src/services/orderEdit');
const { orderRoutes, storeOrderRoutes } = require('../src/routes/adminOrderTeam');
const { storeLocationFromText } = require('../src/services/storeFields');
const OrderPriceChange = require('../src/models/OrderPriceChange');
const { priceChangesOf } = require('../src/services/orderPriceHistory');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const windowJs = read('src/public/js/order-window.js');
const moneyJs = read('src/public/js/order-money.js');
const mapJs = read('src/public/js/order-map.js');
const ID = '507f1f77bcf86cd799439011';

test('every route of the window has its own permission, known to the owner', () => {
  const expected = {
    'GET /admin/orders/:id/file': 'orders.view',
    'GET /admin/orders/:id/location': 'orders.view',
    'GET /admin/orders/:id/drivers': 'orders.driver',
    'POST /admin/orders/:id/driver/remove': 'orders.driver',
    'POST /admin/orders/:id/driver/assign': 'orders.driver',
    'PUT /admin/orders/:id/details': 'orders.edit',
    'POST /admin/orders/:id/widen': 'orders.widen',
    'GET /admin/stores/orders/:id/file': 'stores.view',
    'PUT /admin/stores/orders/:id/details': 'orders.edit',
  };
  const found = {};
  for (const [base, router] of [['/admin/orders', orderRoutes], ['/admin/stores/orders', storeOrderRoutes]]) {
    for (const { route } of router.stack.filter((layer) => layer.route)) {
      for (const method of Object.keys(route.methods)) {
        const name = `${method.toUpperCase()} ${base}${route.path}`;
        const matched = ruleFor(method.toUpperCase(), `${base}${route.path}`.replace(':id', ID));
        assert.ok(matched, name);
        found[name] = requiredPermission(matched);
        assert.ok(ALL_PERMISSIONS.includes(found[name]), name);
        if (method !== 'get') assert.deepEqual(matched.rule.target, [base === '/admin/orders' ? 'order' : 'storeOrder', 'id'], name);
      }
    }
  }
  assert.deepEqual(found, expected);
});

test('the activity log says which driver, on which order, and why', () => {
  const entry = {
    action: 'تعيين سائق لطلب',
    success: true,
    target: { kind: 'order', id: ID, label: 'طلب 99439011' },
    changes: [{ field: 'providerId', label: 'السائق', from: 'سائق: سامي (60001)', to: 'سائق: كريم (60002)' }],
    details: [{ key: 'reason', label: 'السبب', value: 'سيارته تعطلت' }],
  };
  const assigned = describeActivity(entry);
  assert.match(assigned.headline, /^تعيين سائق: كريم \(60002\) للطلب 99439011$/);
  assert.equal(assigned.note, 'بدل سائق: سامي (60001)، السبب: سيارته تعطلت');
  const removed = describeActivity({
    ...entry, action: 'شيل السائق عن طلب', changes: [{ field: 'providerId', from: 'سائق: سامي (60001)', to: '—' }],
  });
  assert.match(removed.headline, /^شيل سائق: سامي \(60001\) عن الطلب 99439011$/);
});

test('the money is read from the order, never worked out from today’s settings', () => {
  assert.equal(orderMoney({ price: 20 }), null, 'no driver');
  const money = orderMoney({
    providerId: ID, price: 20, platformCommission: 0, providerEarning: 20, commissionPlan: 'subscription', status: 'completed',
  });
  assert.deepEqual([money.subscription, money.commission, money.driverKeeps, money.customerPays], [true, 0, 20, 20]);
});

test('what may be edited follows the stage of the order', () => {
  const goods = { type: 'goods', status: 'accepted', phone: '0590000011', location: 'أ', pickup: 'ب', details: 'كرتون', goodsSize: 'large', loadingHelp: true };
  assert.deepEqual(Object.keys(editableFields({ order: goods })).sort(), ['dropoff', 'location', 'phone', 'pickup', 'pickupPoint', 'text']);
  assert.deepEqual(Object.keys(editableFields({ order: { ...goods, status: 'fulfilling' } })).sort(), ['dropoff', 'location', 'phone', 'text']);
  for (const status of ['completed', 'cancelled', 'expired']) assert.equal(editableFields({ order: { ...goods, status } }), null);
  // A store's free text is its items; a cart has a note of its own.
  const storeOrder = { status: 'preparing', phone: '1', location: 'أ', description: 'خبز' };
  assert.ok(!('text' in editableFields({ order: null, storeOrder })));
  assert.equal(editableFields({ order: null, storeOrder: { ...storeOrder, kind: 'cart', cartNote: 'بدون بصل' } }).text, 'بدون بصل');
  assert.equal(composeDescription(goods), 'من: ب\nإلى: أ\nالبضاعة: كرتون\nالحجم: كبيرة (بدها سيارة كبيرة)\nبدّه مساعدة بالتحميل');
});

test('the map: a place and back, every marker in view, tiles that cover the box', () => {
  const context = vm.createContext({ window: {}, Math, Map });
  vm.runInContext(mapJs, context);
  const { project, unproject, fitView, visibleTiles } = context.window.orderMapMath;
  const place = { lat: 31.9038, lng: 35.2034 };
  const back = unproject(project(place, 14), 14);
  assert.ok(Math.abs(back.lat - place.lat) < 1e-9 && Math.abs(back.lng - place.lng) < 1e-9);
  // The tile numbers as OpenStreetMap publishes the formula (the "slippy map").
  const row = Math.floor(((1 - Math.asinh(Math.tan((place.lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** 14);
  const column = Math.floor(((place.lng + 180) / 360) * 2 ** 14);
  const tile = project(place, 14);
  assert.deepEqual([Math.floor(tile.x / 256), Math.floor(tile.y / 256)], [column, row]);

  const points = [place, { lat: 32.2211, lng: 35.2544 }, { lat: 31.95, lng: 35.1 }];
  const view = fitView(points, 340, 240);
  const middle = project(view.center, view.zoom);
  for (const point of points) {
    const at = project(point, view.zoom);
    assert.ok(Math.abs(at.x - middle.x) <= 170 && Math.abs(at.y - middle.y) <= 120, JSON.stringify(point));
  }
  assert.equal(fitView([place], 340, 240).zoom, 16);
  const tiles = visibleTiles(view.center, view.zoom, 340, 240);
  assert.ok(Math.min(...tiles.map((t) => t.left)) <= 0 && Math.max(...tiles.map((t) => t.left + 256)) >= 340);
  assert.ok(Math.min(...tiles.map((t) => t.top)) <= 0 && Math.max(...tiles.map((t) => t.top + 256)) >= 240);
  // The tile servers refuse a request without a referrer.
  assert.match(mapJs, /referrerPolicy = 'strict-origin-when-cross-origin'/);
});

/** order-window.js on a page that only remembers what is drawn. */
function page(file, { ok = true } = {}) {
  const node = () => ({ innerHTML: '', textContent: '', hidden: false, dataset: {}, classList: { contains: () => true, add() {}, remove() {} }, querySelector: () => null });
  const parts = { do: node(), money: node(), more: node(), customer: node(), driver: node(), store: node(), storeName: node() };
  const storeCard = { hidden: true, querySelector: () => parts.storeName };
  const overlay = {
    open: true,
    note: '',
    style: { zIndex: '1101' },
    classList: { contains: () => overlay.open },
    querySelectorAll: () => [{ value: overlay.note }],
    querySelector: (selector) => {
      if (selector === '.order-window-more') return parts.more;
      if (selector === '[data-order-store]') return storeCard;
      return parts[selector.match(/data-order-message="(\w+)"/)[1]];
    },
  };
  const host = {
    ...node(),
    isConnected: true,
    dataset: { orderWindow: file.kind, orderId: file.id },
    closest: () => overlay,
    querySelector: (selector) => ({ '.order-window-do': parts.do, '.order-window-money': parts.money }[selector] || null),
  };
  const asked = [];
  // The small window of an action, and what is over the order's window.
  const formParts = { listeners: {}, addEventListener(name, listener) { this.listeners[name] = listener; }, elements: {} };
  const popupBody = { ...node(), querySelector: (selector) => (selector === 'form' ? formParts : node()) };
  const popup = {
    ...node(), setAttribute() {}, style: { zIndex: '1102' },
    querySelector: (selector) => (selector === '.order-action-body' ? popupBody : node()),
  };
  const page = { file, over: [], timers: [], reopened: [], alerts: [], network: true };
  const runTimers = async () => {
    for (const timer of page.timers.splice(0)) timer();
    await new Promise((resolve) => { setImmediate(resolve); });
  };
  const context = vm.createContext({
    window: {},
    showPopup() {},
    document: {
      getElementById: (id) => (id === 'orderActionPopup' ? popup : null),
      querySelector: () => null,
      querySelectorAll: () => [overlay, ...page.over],
      hidden: false,
    },
    setTimeout: (work, wait, ...args) => page.timers.push(() => work(...args)),
    openOrderDetails: (id, stillWanted) => page.reopened.push({ id, stillWanted }),
    adminAlert: (text) => page.alerts.push(text),
    adminConfirm: async () => true,
    clearTimeout: () => {},
    adminFetch: async (url) => {
      asked.push(url);
      if (!page.network) throw new TypeError('Failed to fetch');
      return { ok, status: ok ? 200 : 403, json: async () => (ok ? { success: true, file: page.file } : { success: false, message: 'ممنوع' }) };
    },
    escapeHtml: (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    shekels: (value) => `${value} ₪`,
    minutesCount: (minutes) => `${minutes} دقيقة`,
    formatDisplayDateTime: () => 'وقت',
    accountActionButton: (action, args, label) => `<button data-admin-action="${action}" data-args="${args.join('|')}">${label}</button>`,
    orderCodesHtml: () => '',
    orderUndoHtml: () => '',
    accountNotesSection: (kind, id) => `<section data-notes="${kind}-${id}"></section>`,
    loadAccountNotes: () => {},
    mapPointLink: () => '',
  });
  vm.runInContext(moneyJs, context);
  vm.runInContext(windowJs, context);
  return { context, host, parts, asked, storeCard, page, overlay, popup, popupBody, runTimers, open: () => context.window.openOrderWindow({ querySelector: () => host }) };
}

const FILE = Object.freeze({
  kind: 'order', id: ID, number: '99439011', orderId: ID, status: 'accepted',
  people: { customer: { id: '1', name: 'سارة' }, driver: { id: '2', name: 'سامي' }, store: null },
  moneyHidden: false, money: null, priceChanges: [], timeline: [], edit: { phone: '1' },
  driver: { currentId: '2', canRemove: true, canAssign: true, withGoods: false },
  widen: { can: false, wide: false, at: null, byName: '', automatic: false }, map: false,
});

test('the window shows only what can be done now', async () => {
  const accepted = page(FILE);
  await accepted.open();
  assert.deepEqual(accepted.asked, [`/admin/orders/${ID}/file`]);
  const buttons = accepted.parts.do.innerHTML;
  assert.match(buttons, /بدّل السائق/);
  assert.match(buttons, /شيل السائق/);
  assert.match(buttons, /عدّل الطلب/);
  assert.doesNotMatch(buttons, /ابعته/);
  assert.match(accepted.parts.driver.innerHTML, new RegExp(`data-args="order\\|${ID}\\|driver"`));
  assert.equal(accepted.parts.store.innerHTML, '', 'no store, no message to it');
  assert.equal(accepted.storeCard.hidden, true);

  const waiting = page({ ...FILE, status: 'pending', driver: { currentId: '', canRemove: false, canAssign: true, withGoods: false }, widen: { can: true } });
  await waiting.open();
  assert.match(waiting.parts.do.innerHTML, /عيّن سائق/);
  assert.match(waiting.parts.do.innerHTML, /ابعته لكل سائقين المحافظة/);
  assert.doesNotMatch(waiting.parts.do.innerHTML, /شيل السائق/);

  const going = page({ ...FILE, status: 'fulfilling', edit: null, driver: { currentId: '', canRemove: false, canAssign: false, withGoods: true } });
  await going.open();
  assert.doesNotMatch(going.parts.do.innerHTML, /<button/);
  assert.match(going.parts.do.innerHTML, /الأغراض مع السائق/);
});

test('a store order delivered in another governorate: who is not his to write to has no button, in one line', async () => {
  const shown = page({
    ...FILE, kind: 'storeOrder', edit: null, deliveryElsewhere: true, driver: { currentId: '', canRemove: false, canAssign: false, withGoods: false }, widen: null,
    people: { customer: { id: '1', name: 'سارة', elsewhere: true }, driver: null, store: { id: '3', name: 'ورد' } },
  });
  await shown.open();
  assert.equal(shown.parts.customer.innerHTML, '');
  assert.equal(shown.parts.driver.innerHTML, '');
  assert.match(shown.parts.store.innerHTML, /messageOrderPerson/);
  assert.match(shown.parts.do.innerHTML, /توصيل هالطلب من محافظة ثانية/);
  assert.match(shown.parts.do.innerHTML, /الزبون من محافظة ثانية، فما في مراسلة إله من هون/);
  // Two of them: said of both.
  const two = page({ ...FILE, people: { ...FILE.people, driver: { ...FILE.people.driver, elsewhere: true }, store: { id: '3', name: 'ورد', elsewhere: true } } });
  await two.open();
  assert.match(two.parts.do.innerHTML, /السائق والمتجر من محافظة ثانية، فما في مراسلة إلهم من هون/);
  const own = page(FILE);
  await own.open();
  assert.doesNotMatch(own.parts.do.innerHTML, /محافظة ثانية/);
});

test('a store order: the store’s step is offered to the team when there is one', async () => {
  const storeOrder = { ...FILE, kind: 'storeOrder', status: 'pending', edit: null, storeSteps: { accept: 'price', text: '2 <b>شاورما</b>', refuse: true, prepMinutes: [10] } };
  const shown = page(storeOrder);
  await shown.open();
  assert.match(shown.parts.do.innerHTML, /اقبل بدل المتجر[\s\S]*ارفض بدل المتجر/);
  assert.doesNotMatch(shown.parts.do.innerHTML, /جاهز|عيّن سائق/);
  await shown.context.window.orderWindowAction('storeAccept', 'storeOrder', ID);
  assert.match(shown.popupBody.innerHTML, /name="price"[\s\S]*<option value="10">10 دقيقة/);
  assert.match(shown.popupBody.innerHTML, /2 &lt;b/, 'what is being priced, as text');

  const cart = page({ ...storeOrder, storeSteps: { accept: 'cart', total: 41, refuse: true, prepMinutes: [10] } });
  await cart.open();
  await cart.context.window.orderWindowAction('storeAccept', 'storeOrder', ID);
  assert.match(cart.popupBody.innerHTML, /41 ₪/);
  assert.doesNotMatch(cart.popupBody.innerHTML, /name="price"/, 'the order’s own total, never another');

  const ready = page({ ...storeOrder, status: 'preparing', storeSteps: { ready: true, pickup: false, waitingPrice: false } });
  await ready.open();
  assert.match(ready.parts.do.innerHTML, /«جاهز» بدل المتجر/);
  await ready.context.window.orderWindowAction('storeReady', 'storeOrder', ID);
  assert.equal(ready.asked.at(-1), `/admin/stores/orders/${ID}/ready`);
  const waiting = page({ ...storeOrder, status: 'preparing', storeSteps: { ready: true, pickup: false, waitingPrice: true } });
  await waiting.open();
  assert.doesNotMatch(waiting.parts.do.innerHTML, /<button/);
  assert.match(waiting.parts.do.innerHTML, /ما جاوب على السعر الجديد/);
  const frozen = page({ ...storeOrder, storeSteps: { frozen: true, refuse: true } });
  await frozen.open();
  assert.match(frozen.parts.do.innerHTML, /ارفض بدل المتجر[\s\S]*المتجر مجمّد/);
  assert.doesNotMatch(frozen.parts.do.innerHTML, /اقبل بدل المتجر|«جاهز»/);
});

test('money, price changes and events are drawn as text, never as HTML', async () => {
  const shown = page({
    ...FILE,
    money: orderSplit({ order: {
      providerId: ID, status: 'accepted', price: 30, goodsPrice: 40, insuranceFee: 1, platformCommission: 3.48, commissionVat: 0.48, providerEarning: 26.52,
    } }),
    priceChanges: [{ by: 'driver', oldPrice: 20, newPrice: 30, note: '<img src=x>', askedAt: 1, answeredAt: 2, answer: 'agreed', answerText: 'وافق الزبون' }],
    timeline: [{ at: 1, kind: 'team', text: '<script>x</script>' }],
  });
  await shown.open();
  assert.match(shown.parts.money.innerHTML, /الزبون بيدفع<\/small><strong>71 ₪/);
  assert.match(shown.parts.money.innerHTML, /الصافي للسائق<\/small><strong>26\.52 ₪/);
  assert.doesNotMatch(shown.parts.money.innerHTML, /دين قديم/, 'a line with nothing in it is left out');
  assert.match(shown.parts.more.innerHTML, /وافق الزبون/);
  assert.doesNotMatch(shown.parts.more.innerHTML, /<img|<script/);
  // Whoever may not see money gets none, and nothing says so.
  const hidden = page({ ...FILE, moneyHidden: true });
  await hidden.open();
  assert.equal(hidden.parts.money.innerHTML, '');
  // A refusal is said in the window.
  const refused = page(FILE, { ok: false });
  await refused.open();
  assert.match(refused.host.innerHTML, /ممنوع/);
});

test('a change drawn by itself never covers what is being done, nor opens a closed window', async () => {
  const window = page(FILE);
  await window.open();
  const change = async (file) => {
    window.page.file = file;
    window.context.window.orderWindowLive(new Set(['orders']));
    await window.runTimers();
  };
  // Nothing over it: the whole order is drawn again.
  await change({ ...FILE, edit: { phone: '2' } });
  assert.equal(window.page.reopened.length, 1);
  assert.equal(window.page.reopened[0].stillWanted(), true);

  // A small window is open over it: its own part only, the rest once free.
  window.page.over = [window.popup];
  const pending = { ...FILE, status: 'pending', driver: { currentId: '', canRemove: false, canAssign: true, withGoods: false } };
  await change(pending);
  assert.match(window.parts.do.innerHTML, /عيّن سائق/);
  assert.equal(window.page.reopened.length, 1, 'the small window stays in front');
  await window.runTimers();
  assert.equal(window.page.reopened.length, 1);
  window.page.over = [];
  window.overlay.note = 'ملاحظة لسا بتنكتب';
  await window.runTimers();
  assert.equal(window.page.reopened.length, 1, 'a note being written is not lost');
  window.overlay.note = '';
  await window.runTimers();
  assert.equal(window.page.reopened.length, 2, 'the change was not forgotten');

  // Closed while the server was answering: it stays closed.
  window.page.file = FILE;
  window.context.window.orderWindowLive(new Set(['orders']));
  window.page.timers.splice(0)[0]();
  window.overlay.open = false;
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(window.page.reopened.length, 2);
  assert.equal(window.page.reopened[1].stillWanted(), false);
});

test('an action with no connection says so', async () => {
  const window = page({ ...FILE, status: 'pending' });
  await window.open();
  window.page.network = false;
  await window.context.window.orderWindowAction('widen', 'order', ID);
  assert.equal(window.page.alerts.length, 1);
  assert.match(window.page.alerts[0], /ما في اتصال/);
});

test('giving a driver: the last price is filled in, the lowest allowed is said beside it', async () => {
  const shown = page(FILE);
  await shown.open();
  const field = () => ({ value: '', textContent: '', innerHTML: '', hidden: false, isConnected: true, addEventListener() {}, focus() {} });
  const lowest = field();
  const form = { ...field(), elements: { price: field(), minutes: field() }, querySelector: () => lowest };
  const input = field();
  const parts = {
    '.order-driver-search': { ...field(), querySelector: () => input },
    '.order-driver-list': field(),
    '.order-action-form': form,
    '.settings-message': field(),
  };
  shown.popupBody.querySelector = (selector) => parts[selector];
  shown.context.adminCan = () => true;
  shown.context.adminFetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true, drivers: [], more: false, price: { suggested: 15, min: 15, max: 1000 } }) });
  shown.context.window.orderWindowAction('assign', 'order', ID);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.match(shown.popupBody.innerHTML, /سعر التوصيل بالشيكل<input name="price"[^>]*><small data-min-price><\/small>/);
  assert.equal(form.elements.price.value, 15);
  assert.equal(lowest.textContent, 'أقل سعر 15 ₪');
});

test('an order open again has no price anything could have become', async (t) => {
  const row = { stage: 'order', askedBy: ID, oldPrice: 20, newPrice: 25, askedAt: new Date(), answeredAt: new Date(), answer: 'agreed' };
  t.mock.method(OrderPriceChange, 'find', () => ({ sort: () => ({ lean: async () => [row] }) }));
  const changes = async (order) => (await priceChangesOf('order', { _id: ID, status: 'pending', ...order })).map((c) => [c.oldPrice, c.newPrice]);
  assert.deepEqual(await changes({ price: 0, previousPrice: 20, providerId: null }), [[20, 25]]);
  assert.deepEqual(await changes({ status: 'accepted', price: 30, previousPrice: 22, providerId: ID }), [[22, 30], [20, 25]], 'one from before the history is still shown');
});

test('a long map link is taken whole: its exact point stands at the end', async () => {
  const link = `https://www.google.com/maps/place/${encodeURIComponent('مطعم وحلويات في وسط البلد قريب من الدوار')}/@31.9000000,35.2000000,17z/data=!4m6!3m5!1s0x1:0x2!8m2!3d31.9038!4d35.2034`;
  assert.ok(link.length > 300);
  const place = storeLocationFromText(link);
  assert.deepEqual([place.lat, place.lng], [31.9038, 35.2034]);
  assert.notEqual(storeLocationFromText(link.slice(0, 300))?.lat, 31.9038, 'cut, it would be another place');
  const window = page({ ...FILE, edit: { dropoff: '', pickupPoint: '' } });
  await window.open();
  await window.context.window.orderWindowAction('edit', 'order', ID);
  for (const field of ['dropoff', 'pickupPoint']) {
    const max = Number(window.popupBody.innerHTML.match(new RegExp(`name="${field}" maxlength="(\\d+)"`))[1]);
    assert.equal(max, 2000, field);
  }
});

test('both windows leave their place for it, and it is loaded after main.js', () => {
  const main = read('src/public/js/main.js');
  assert.match(main, /orderWindowParts\('order', String\(order\._id\)\)/);
  assert.match(read('src/public/js/quick-access.js'), /orderWindowParts\('storeOrder', String\(order\.id\)\)/);
  const view = read('src/views/admin/index.ejs');
  assert.ok(view.indexOf('/js/main.js') < view.indexOf('/js/order-map.js'));
  assert.ok(view.indexOf('/js/order-map.js') < view.indexOf('/js/order-window.js'));
  for (const file of ['order-invoice', 'order-money']) assert.ok(view.indexOf('/js/main.js') < view.indexOf(`/js/${file}.js`), file);
  // Every button it draws is one main.js knows.
  for (const [, action] of windowJs.matchAll(/(?:button|accountActionButton)\('(\w+)'/g)) {
    assert.match(main, new RegExp(`\\nfunction ${action}\\(`), action);
  }
});

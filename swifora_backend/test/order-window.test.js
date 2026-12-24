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
const { composeDescription, editableFields } = require('../src/services/orderEdit');
const { orderRoutes, storeOrderRoutes } = require('../src/routes/adminOrderTeam');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const windowJs = read('src/public/js/order-window.js');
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
    classList: { contains: () => true },
    querySelectorAll: () => [],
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
  const context = vm.createContext({
    window: {},
    document: { getElementById: () => null, hidden: false },
    setTimeout: () => 0,
    clearTimeout: () => {},
    adminFetch: async (url) => {
      asked.push(url);
      return { ok, status: ok ? 200 : 403, json: async () => (ok ? { success: true, file } : { success: false, message: 'ممنوع' }) };
    },
    escapeHtml: (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    shekels: (value) => `${value} ₪`,
    formatDisplayDateTime: () => 'وقت',
    accountActionButton: (action, args, label) => `<button data-admin-action="${action}" data-args="${args.join('|')}">${label}</button>`,
    accountNotesSection: (kind, id) => `<section data-notes="${kind}-${id}"></section>`,
    loadAccountNotes: () => {},
    mapPointLink: () => '',
  });
  vm.runInContext(windowJs, context);
  return { context, host, parts, asked, storeCard, open: () => context.window.openOrderWindow({ querySelector: () => host }) };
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

test('money, price changes and events are drawn as text, never as HTML', async () => {
  const shown = page({
    ...FILE,
    money: { delivery: 30, goods: 40, insurance: 1, storeInsurance: 0, oldDebt: 0, commission: 3.48, commissionBeforeVat: 3, vat: 0.48, vatPercent: 16, driverKeeps: 26.52, customerPays: 71 },
    priceChanges: [{ by: 'driver', oldPrice: 20, newPrice: 30, note: '<img src=x>', askedAt: 1, answeredAt: 2, answer: 'agreed', answerText: 'وافق الزبون' }],
    timeline: [{ at: 1, kind: 'team', text: '<script>x</script>' }],
  });
  await shown.open();
  assert.match(shown.parts.money.innerHTML, /المجموع على الزبون<\/span><strong>71 ₪/);
  assert.match(shown.parts.money.innerHTML, /بيضل للسائق<\/span><strong>26\.52 ₪/);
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

test('both windows leave their place for it, and it is loaded after main.js', () => {
  const main = read('src/public/js/main.js');
  assert.match(main, /orderWindowParts\('order', String\(order\._id\)\)/);
  assert.match(read('src/public/js/quick-access.js'), /orderWindowParts\('storeOrder', String\(order\.id\)\)/);
  const view = read('src/views/admin/index.ejs');
  assert.ok(view.indexOf('/js/main.js') < view.indexOf('/js/order-map.js'));
  assert.ok(view.indexOf('/js/order-map.js') < view.indexOf('/js/order-window.js'));
  // Every button it draws is one main.js knows.
  for (const [, action] of windowJs.matchAll(/(?:button|accountActionButton)\('(\w+)'/g)) {
    assert.match(main, new RegExp(`\\nfunction ${action}\\(`), action);
  }
});

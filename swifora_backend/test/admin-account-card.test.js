// The driver, customer and store pages of the dashboard, drawn by the real
// code of main.js and account-page.js. Layout «الشكل 2» approved by the owner
// on 2026-12-16 (it follows the cards of 2026-12-04): the header with the
// state, contact and a few buttons, then one section per subject with its
// own buttons, one under the other, a fixed index at the side; the support
// conversation and «رسالة له وحده» inside the page; deletion alone at the
// bottom; and every button the old cards had.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/public/js/main.js'), 'utf8');
const ratingsJs = fs.readFileSync(path.join(root, 'src/public/js/ratings.js'), 'utf8');
const directOrdersJs = fs.readFileSync(path.join(root, 'src/public/js/store-direct-orders.js'), 'utf8');
const accountPageJs = fs.readFileSync(path.join(root, 'src/public/js/account-page.js'), 'utf8');

function fn(name) {
  const match = main.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`));
  assert.ok(match, name);
  return match[0];
}

function block(from, to) {
  const start = main.indexOf(from);
  const end = main.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return main.slice(start, end);
}

/** Draws a page with main.js's code; returns its HTML. */
function draw(kind, data, { owner = true, can = () => true } = {}) {
  const container = { dataset: {}, innerHTML: '', classList: { add() {} }, querySelector: () => null };
  const context = {
    adminAccount: { isOwner: owner },
    adminActionCapability: 'cap',
    adminTimeFormat: '24h',
    window: { matchMedia: () => ({ matches: false }) },
    document: { getElementById: () => container, addEventListener() {} },
    formatDisplayDate: (value) => `[${value}]`,
    formatDisplayDateTime: (value) => `[${value}]`,
    adminOrderDate: (value) => `[${value}]`,
    adminCan: can,
    loadAccountDevices() {},
    loadAccountNotes() {},
    commissionActionLabel: () => 'تم الدفع',
    commissionUndoButton: () => '<button type="button" class="action-btn undo-commission" data-admin-action="undoCommissionAction">تراجع</button>',
  };
  vm.runInNewContext([
    fn('escapeHtml'),
    fn('shekels'),
    fn('verifiedBadge'),
    fn('getStatusBadge'),
    fn('accountStatusButton'),
    fn('freezeReasonField'),
    fn('accountVerifiedButton'),
    fn('billingCycleLabel'),
    fn('billingStatusHtml'),
    fn('emailStateChip'),
    fn('emailConfirmButton'),
    fn('vehicleTypeLabel'),
    block('// ---- The driver and customer cards', 'async function clearProfileReports'),
    fn('accountStatusChip'),
    fn('accountVerifiedChip'),
    fn('renderDriverResultFromDB'),
    fn('renderUserResultFromDB'),
    fn('storeMapLink'),
    fn('storeStatusButton'),
    fn('storeOrderPrice'),
    block('const STORE_WEEKDAYS', 'function freezeStore'),
    fn('renderStoreFile'),
    ratingsJs,
    directOrdersJs,
    accountPageJs,
    { driver: 'renderDriverResultFromDB(data);', user: 'renderUserResultFromDB(data);', store: 'renderStoreFile(data);' }[kind],
  ].join('\n'), { ...context, data });
  return container.innerHTML;
}

const actions = (html) => [...html.matchAll(/data-admin-action="([^"]+)"/g)].map((m) => m[1]);
const sections = (html) => [...html.matchAll(/data-section="([^"]+)"/g)].map((m) => m[1]);
const between = (html, from, to) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));
const jumps = (html) => [...html.matchAll(/data-acct-jump="([^"]+)"/g)].map((m) => m[1]);
/** The buttons of one section (up to the next section). */
const sectionActions = (html, key) => {
  const start = html.indexOf(`data-section="${key}"`);
  assert.ok(start >= 0, key);
  const next = html.slice(start + 1).search(/data-section="/);
  return actions(next < 0 ? html.slice(start) : html.slice(start, start + 1 + next));
};

function driverAnswer(overrides = {}) {
  return {
    driver: {
      _id: 'd1',
      driverId: '81001',
      name: 'أحمد <b>علي</b>',
      email: 'ahmad@example.com',
      phone: '0599410001',
      serviceType: 'توصيل منتجات',
      licenseType: 'دراجة نارية',
      licenseNotAvailable: false,
      isAvailable: true,
      blockedUntil: null,
      governorate: 'رام الله والبيرة',
      city: 'البيرة',
      governorateLevel: false,
      accountVerified: true,
      status: 'active',
      joinDate: '2026-03-14',
      profileStatus: { total: 2, open: 1, resolved: 1, rejected: 0, lastReportedAt: '2026-11-28' },
      commissionBilling: { enabled: false },
      lastCommissionAction: null,
      financial: { paymentStatus: 'unpaid', payments: [{ amount: 120, paidAt: '2026-11-01' }], transactions: [] },
    },
    acceptedOrdersCount: 132,
    notAcceptedOrdersCount: 9,
    commission: 45,
    netProfit: 3240,
    last30Profit: 610,
    ...overrides,
  };
}

test('the driver page: header, its few buttons, sections in order with their buttons, deletion apart', () => {
  const html = draw('driver', driverAnswer());

  // Header: the name (escaped), id, state labels, contact with "نسخ".
  assert.match(html, /<h4 class="acct-name">أحمد &lt;b&gt;علي&lt;\/b&gt;/);
  assert.match(html, /سائق · ID 81001 · منذ \[2026-03-14\]/);
  for (const chip of ['نشط', 'بيستقبل طلبات', 'عليه العلامة الزرقا']) assert.ok(html.includes(`</i> ${chip}</span>`), chip);
  assert.match(html, /data-copy-text="0599410001"/);
  assert.match(html, /data-copy-text="ahmad@example\.com"/);

  // The header: «مراسلة» and «رسالة له وحده» jump to their sections, then
  // «تعديل البيانات».
  const quick = between(html, 'class="acct-quick"', 'class="acct-layout"');
  assert.deepEqual(jumps(quick), ['support', 'direct']);
  assert.deepEqual(actions(quick), ['openInlineDriverEdit']);

  // The index at the side (account-page.js fills it), then the sections in
  // the order of the picture the owner chose.
  assert.match(html, /<nav class="acct-index" aria-label="أقسام الحساب"><\/nav>/);
  assert.deepEqual(sections(html), ['summary', 'support', 'orders', 'reports', 'money', 'insurance', 'direct',
    'personal', 'manage', 'notes', 'devices', 'danger']);
  const summary = between(html, 'data-section="summary"', 'data-section="support"');
  for (const figure of ['طلبات أخذها', 'طلبات ما أخذها', 'شكاوى عليه', 'العمولة اللي عليه']) assert.ok(summary.includes(figure), figure);
  assert.match(summary, /<strong>132<\/strong>/);
  // Open reports are counted on the index.
  assert.match(html, /data-section="reports" data-index-count="1"/);

  // Each section carries its own buttons.
  assert.deepEqual(sectionActions(html, 'orders'), ['viewDriverOrdersViaDB', 'openDriverReports', 'openAccountStatement']);
  assert.deepEqual(sectionActions(html, 'reports'), ['clearProfileReports']);
  assert.deepEqual(sectionActions(html, 'money'), ['openPaymentCodeWindow', 'markPaid', 'resetDriverCommission', 'openDriverInvoices']);
  // «تعديل البيانات» is in the header on a computer, in the data on a phone.
  assert.deepEqual(sectionActions(html, 'personal'), ['openInlineDriverEdit', 'viewDocuments']);
  assert.match(between(html, 'data-section="personal"', 'data-section="manage"'), /class="action-btn edit acct-phone-only"/);
  assert.deepEqual(sectionActions(html, 'manage'),
    ['toggleDriverAvailability', 'toggleAccountVerified', 'changeDriverPassword', 'openAccountActivity', 'freezeDriver']);

  // Deletion is alone, at the bottom, and nowhere else.
  assert.deepEqual(actions(html.slice(html.indexOf('class="acct-danger"'))), ['deleteDriver']);
  assert.equal(actions(html).filter((action) => action === 'deleteDriver').length, 1);

  // Every button the old card had is still there, plus "تأكيد الدفع"; the
  // support window («مراسلة») is now the «الدعم» section of the page.
  const old = ['openInlineDriverEdit', 'viewDriverOrdersViaDB', 'openDriverReports', 'toggleAccountVerified',
    'toggleDriverAvailability', 'changeDriverPassword', 'markPaid', 'resetDriverCommission', 'viewDocuments',
    'openAccountStatement', 'openDriverInvoices', 'freezeDriver', 'deleteDriver', 'clearProfileReports'];
  assert.deepEqual([...new Set(actions(html))].sort(), [...old, 'openPaymentCodeWindow', 'openAccountActivity'].sort());
  assert.match(html, /data-section="support" data-support-user="d1"/);
  assert.match(html, /data-section="direct" data-direct-target="drivers" data-direct-user="d1"/);

  // Every button says how many arguments it carries, and carries them.
  for (const [button] of html.matchAll(/<button[^>]*data-admin-action[^>]*>/g)) {
    const count = Number(button.match(/data-admin-arg-count="(\d+)"/)[1]);
    assert.equal([...button.matchAll(/data-admin-arg-\d+="/g)].length, count, button);
  }
  // The dashboard's CSP: no inline styles or handlers.
  assert.doesNotMatch(html, /style=|\son[a-z]+=/);
});

test('without "رؤية أرباح المنصة" the driver card has no money at all', () => {
  const answer = driverAnswer({ moneyHidden: true });
  for (const field of ['commission', 'netProfit', 'last30Profit']) delete answer[field];
  answer.driver.financial = { paymentStatus: '', payments: [], transactions: [] };
  const html = draw('driver', answer);
  assert.deepEqual(sections(html), ['summary', 'support', 'orders', 'reports', 'insurance', 'direct',
    'personal', 'manage', 'notes', 'devices', 'danger']);
  assert.doesNotMatch(html, /عمولة|أرباح|حالة الدفع|المستحقات|undefined/);
  for (const action of ['markPaid', 'resetDriverCommission', 'openDriverInvoices', 'openPaymentCodeWindow']) {
    assert.equal(actions(html).includes(action), false, action);
  }
});

test('a frozen, unavailable, busy driver without reports reads so', () => {
  const answer = driverAnswer();
  Object.assign(answer.driver, {
    status: 'blocked',
    isAvailable: false,
    blockedUntil: new Date(Date.now() + 60_000).toISOString(),
    accountVerified: false,
    licenseNotAvailable: true,
    profileStatus: { total: 0 },
    financial: { paymentStatus: 'paid', payments: [], transactions: [] },
  });
  answer.commission = 0;
  const html = draw('driver', answer);
  for (const chip of ['مجمّد', 'مطفي الطلبات', 'مشغول بطلب', 'بدون العلامة الزرقا', 'بدون رخصة قيادة']) assert.ok(html.includes(chip), chip);
  assert.ok(actions(html).includes('activateDriver'));
  assert.equal(actions(html).includes('markPaid'), false);
  assert.match(html, /class="action-btn paid" disabled>.*دفع كل اللي عليه/);
  assert.match(html, /class="action-btn clear-reports" disabled/);
  assert.match(html, /ما عليه شكاوى/);
});

// Owner request 2026-12-04: the reason given when freezing is on the card.
test('a frozen account shows the reason it was frozen; the freeze button names the account', () => {
  const frozen = driverAnswer();
  Object.assign(frozen.driver, { status: 'blocked', freezeReason: 'نشاط <i>مشبوه</i>' });
  const html = draw('driver', frozen);
  assert.match(html, /<dt>ليش تجمّد<\/dt><dd>نشاط &lt;i&gt;مشبوه&lt;\/i&gt;<\/dd>/);

  const noReason = driverAnswer();
  Object.assign(noReason.driver, { status: 'blocked', freezeReason: '' });
  assert.equal(draw('driver', noReason).includes('سبب التجميد'), false);

  const active = driverAnswer();
  Object.assign(active.driver, { status: 'active', freezeReason: 'قديم' });
  const activeHtml = draw('driver', active);
  assert.equal(activeHtml.includes('سبب التجميد'), false);
  assert.match(activeHtml, /data-admin-action="freezeDriver" data-admin-arg-count="2" data-admin-arg-1="d1" data-admin-arg-2="أحمد &lt;b&gt;علي&lt;\/b&gt; · ID 81001"/);
});

test('the customer page follows the same layout, without money', () => {
  const html = draw('user', {
    _id: 'u1',
    userId: '52017',
    name: 'سارة محمود',
    email: 'sara@example.com',
    phone: '0568220117',
    governorate: 'نابلس',
    city: 'رفيديا',
    joinDate: '2026-06-02',
    status: 'active',
    accountVerified: false,
    rating: { average: 4.6, count: 12 },
    orders: [{}, {}, {}],
    profileStatus: { total: 1, open: 1, resolved: 0, rejected: 0, lastReportedAt: '2026-11-20' },
  });
  assert.match(html, /زبون · ID 52017 · منذ \[2026-06-02\]/);
  const quick = between(html, 'class="acct-quick"', 'class="acct-layout"');
  assert.deepEqual(jumps(quick), ['support', 'direct']);
  assert.deepEqual(actions(quick), ['openEditUser']);
  assert.match(html, /<strong>3<\/strong>/);
  assert.match(html, /4\.6 <small>من 5 \(12 تقييم\)<\/small>/);
  assert.deepEqual(sections(html), ['summary', 'support', 'orders', 'driverRatings', 'reports', 'insurance', 'direct',
    'personal', 'manage', 'notes', 'devices', 'danger']);
  assert.deepEqual(sectionActions(html, 'orders'), ['viewUserOrdersViaDB', 'openAccountStatement']);
  assert.deepEqual(sectionActions(html, 'personal'), ['openEditUser']);
  assert.deepEqual(sectionActions(html, 'manage'), ['toggleAccountVerified', 'changeUserPassword', 'openAccountActivity', 'freezeUser']);
  assert.deepEqual(actions(html.slice(html.indexOf('class="acct-danger"'))), ['deleteUser']);
  assert.match(html, /data-direct-target="users" data-direct-user="u1"/);
  const old = ['openEditUser', 'toggleAccountVerified', 'viewUserOrdersViaDB', 'openAccountStatement',
    'changeUserPassword', 'freezeUser', 'deleteUser', 'clearProfileReports'];
  assert.deepEqual([...new Set(actions(html))].sort(), [...old, 'openAccountActivity'].sort());
  assert.doesNotMatch(html, /style=|\son[a-z]+=|undefined/);
});

// Owner request 2026-12-04: "سجل الحركات" on the card opens the activity log
// on that account; the log is the owner's, so staff do not get the button.
test('"سجل الحركات" on the cards is for the owner only and names the account', () => {
  const ownerHtml = draw('driver', driverAnswer());
  assert.match(ownerHtml, /data-admin-action="openAccountActivity" data-admin-arg-count="2" data-admin-arg-1="d1" data-admin-arg-2="السائق أحمد &lt;b&gt;علي&lt;\/b&gt; \(81001\)"/);
  assert.ok(ownerHtml.includes('سجل الحركات'));
  const staffHtml = draw('driver', driverAnswer(), { owner: false });
  assert.equal(actions(staffHtml).includes('openAccountActivity'), false);
  assert.equal(staffHtml.includes('سجل الحركات'), false);
  assert.equal(actions(draw('user', { _id: 'u1', userId: '1', name: 'س', status: 'active', orders: [] }, { owner: false })).includes('openAccountActivity'), false);
});

test('"نسخ" copies; a click on the details opens the editor only for whoever may edit', () => {
  assert.match(main, /closest\('\[data-copy-text\]'\)[\s\S]{0,200}navigator\.clipboard\.writeText\(button\.dataset\.copyText\)/);
  // Only the personal details open the editor (not the money or support ones).
  assert.match(main, /if \(!event\.target\.closest\('\[data-section="personal"\] \.acct-fields'\)\) return;/);
  assert.match(main, /if \(driverId && adminActionAllowed\('openInlineDriverEdit', \[driverId\]\)\) openInlineDriverEdit\(driverId\);/);
  const css = fs.readFileSync(path.join(root, 'src/public/css/style.css'), 'utf8');
  for (const rule of ['.acct-card {', '.acct-layout {', '.acct-index {', '.acct-danger {', '.acct-card .action-btn.chat {']) {
    assert.ok(css.includes(rule), rule);
  }
});

test('the store page follows the same layout; its hours say whether it opens by itself', () => {
  const store = {
    id: 's1',
    userId: 'o1',
    publicId: '61002',
    name: 'مخبز <b>الأمل</b>',
    sectionName: 'مخابز',
    status: 'active',
    open: true,
    accountVerified: false,
    phone: '0599000111',
    email: 'store@example.com',
    ownerName: 'خالد',
    governorate: 'نابلس',
    area: 'رفيديا',
    location: { lat: 32.2, lng: 35.2 },
    hours: [[{ from: '08:00', to: '22:00' }], [], [], [], [], [], []],
    autoOpen: true,
    orders: { total: 9, active: 1, ready: 2, last: '2026-12-01' },
    ratings: { count: 0, ratings: [] },
    approvedAt: '2026-10-01',
  };
  const html = draw('store', store);
  const quick = between(html, 'class="acct-quick"', 'class="acct-layout"');
  assert.deepEqual(jumps(quick), ['support', 'direct']);
  assert.deepEqual(actions(quick), ['openEditStore']);
  assert.deepEqual(sections(html), ['summary', 'support', 'orders', 'money', 'insurance', 'direct',
    'store', 'hours', 'ratings', 'owner', 'manage', 'notes', 'devices', 'danger']);
  assert.deepEqual(sectionActions(html, 'orders'), ['viewStoreOrders']);
  assert.deepEqual(sectionActions(html, 'money'), ['openStoreBilling']);
  assert.deepEqual(sectionActions(html, 'store'), ['openEditStore', 'openStoreItems']);
  assert.doesNotMatch(html, /بتوصله إشعارات/);
  // Open while no phone of its account gets the orders' notifications.
  assert.match(draw('store', { ...store, open: true, openWithoutPhone: true }), /data-tone="bad">.*?فاتح وما بتوصله إشعارات</);
  assert.match(html, /<a class="action-btn call acct-phone-only" href="tel:0599000111">/);
  assert.deepEqual(sectionActions(html, 'manage'),
    ['toggleAccountVerified', 'changeStorePassword', 'closeStoreNow', 'pinStore', 'blockStoreDirectOrders', 'openAccountActivity', 'freezeStore']);
  assert.deepEqual(actions(html.slice(html.indexOf('class="acct-danger"'))), ['deleteStore']);
  // Stopped from ordering a driver itself: said at the top, with the way back.
  const blocked = draw('store', { ...store, directOrdersBlock: { at: '2026-12-24', reason: 'طلبات وهمية', by: 'سامي' } });
  assert.match(between(blocked, 'class="acct-name"', 'class="acct-layout"'), /ممنوع يطلب سائق مباشرة/);
  assert.ok(sectionActions(blocked, 'manage').includes('allowStoreDirectOrders'));
  assert.ok(!sectionActions(blocked, 'manage').includes('blockStoreDirectOrders'));
  // Support and the message reach the owner's account, not the store record.
  assert.match(html, /data-support-user="o1"/);
  assert.match(html, /data-direct-target="stores" data-direct-user="o1"/);
  assert.match(html, /المتجر بيفتح وبيسكّر لحاله حسب هالساعات/);
  assert.match(draw('store', { ...store, autoOpen: false }), /الساعات للعلم بس/);
  assert.match(html, /<h4 class="acct-name">مخبز &lt;b&gt;الأمل&lt;\/b&gt;/);
  assert.doesNotMatch(html, /style=|\son[a-z]+=|undefined/);
});

// «استلام من المحل»: «إدارة الحساب» says whether the store's app can do it,
// and «انسى الجوال القديم» is there only while an old phone is counted.
test('the store page says whether its app can do «استلام من المحل»; old phones can be cleared', () => {
  const store = {
    id: 's1',
    userId: 'o1',
    publicId: '61002',
    name: 'مخبز <b>الأمل</b>',
    sectionName: 'مخابز',
    status: 'active',
    open: true,
    accountVerified: false,
    phone: '0599000111',
    email: 'store@example.com',
    ownerName: 'خالد',
    governorate: 'نابلس',
    area: 'رفيديا',
    location: { lat: 32.2, lng: 35.2 },
    hours: [[{ from: '08:00', to: '22:00' }], [], [], [], [], [], []],
    autoOpen: true,
    orders: { total: 9, active: 1, ready: 2, last: '2026-12-01' },
    ratings: { count: 0, ratings: [] },
    approvedAt: '2026-10-01',
  };
  const allSections = ['summary', 'support', 'orders', 'money', 'insurance', 'direct',
    'store', 'hours', 'ratings', 'owner', 'manage', 'notes', 'devices', 'danger'];
  const manage = (html) => between(html, 'data-section="manage"', 'data-section="notes"');

  // A phone on an old copy of the app: the field says so, the button is there.
  const oldPhones = draw('store', { ...store, pickupApp: { ready: false, capableAt: '2026-12-20', oldPhones: 2, lastOldAt: '2026-12-21' } });
  assert.deepEqual(sectionActions(oldPhones, 'manage'),
    ['toggleAccountVerified', 'changeStorePassword', 'closeStoreNow', 'pinStore', 'blockStoreDirectOrders', 'clearStoreOldPhones', 'openAccountActivity', 'freezeStore']);
  assert.match(oldPhones, /ما بيظهر عند هالمتجر: 2 جوال على نسخة قديمة/);
  assert.match(manage(oldPhones), /<dt>المتجر هلأ<\/dt><dd>فاتح وبيستقبل طلبات<\/dd><dt>استلام من المحل<\/dt><dd>ما بيظهر عند هالمتجر: 2 جوال على نسخة قديمة من التطبيق، آخر استعمال \[2026-12-21\]<\/dd>/);
  assert.match(oldPhones, /data-admin-action="clearStoreOldPhones" data-admin-arg-count="1" data-admin-arg-1="s1"><i class="fas fa-mobile-screen-button" aria-hidden="true"><\/i> انسى الجوال القديم<\/button>/);
  assert.deepEqual(sections(oldPhones), allSections);
  assert.doesNotMatch(oldPhones, /undefined/);

  // Its app is up to date: no button.
  const ready = draw('store', { ...store, pickupApp: { ready: true, capableAt: '2026-12-20', oldPhones: 0, lastOldAt: null } });
  assert.match(manage(ready), /<dt>استلام من المحل<\/dt><dd>متاح: تطبيق المتجر محدَّث<\/dd>/);
  assert.equal(actions(ready).includes('clearStoreOldPhones'), false);
  assert.deepEqual(sectionActions(ready, 'manage'),
    ['toggleAccountVerified', 'changeStorePassword', 'closeStoreNow', 'pinStore', 'blockStoreDirectOrders', 'openAccountActivity', 'freezeStore']);
  assert.deepEqual(sections(ready), allSections);
  assert.doesNotMatch(ready, /undefined/);

  // It never opened the new app: no button either.
  const never = draw('store', { ...store, pickupApp: { ready: false, capableAt: null, oldPhones: 0, lastOldAt: null } });
  assert.match(manage(never), /<dt>استلام من المحل<\/dt><dd>لأ: المتجر لسا ما فتح النسخة الجديدة من التطبيق<\/dd>/);
  assert.equal(actions(never).includes('clearStoreOldPhones'), false);
  assert.deepEqual(sections(never), allSections);
  assert.doesNotMatch(never, /undefined/);

  // An answer without `pickupApp` (an older server): no field, no button.
  const without = draw('store', store);
  assert.equal(manage(without).includes('استلام من المحل'), false);
  assert.equal(actions(without).includes('clearStoreOldPhones'), false);

  // Its ready pickups never went to a driver: counted apart in «الطلبات».
  const withPickups = draw('store', { ...store, orders: { total: 9, active: 1, ready: 5, pickup: 2, last: '2026-12-01' } });
  assert.match(withPickups, /<dt>انبعتت للسائقين<\/dt><dd>3<\/dd><dt>استلام من المحل<\/dt><dd>2<\/dd>/);
  assert.match(withPickups, /<span>انبعتت للسائقين<\/span><strong>3<\/strong>/);
  assert.match(without, /<dt>انبعتت للسائقين<\/dt><dd>2<\/dd><dt>آخر طلب<\/dt>/);
  assert.match(without, /<span>انبعتت للسائقين<\/span><strong>2<\/strong>/);

  // A pickup waiting for its customer is still at the store: «عند المتجر
  // الآن» counts it (it keeps the store from being deleted), in the warning
  // colour, and the orders section names it.
  const waiting = draw('store', { ...store, orders: { total: 3, active: 0, ready: 2, pickup: 2, pickupWaiting: 1, last: '2026-12-01' } });
  assert.match(waiting, /<div class="acct-kpi" data-tone="warn"><span>عند المتجر هلأ<\/span><strong>1<\/strong><\/div>/);
  assert.match(waiting, /<dt>عند المتجر هلأ<\/dt><dd>1<\/dd><dt>منها الزبون جاي يستلمها بنفسه<\/dt><dd>1<\/dd><dt>انبعتت للسائقين<\/dt><dd>0<\/dd><dt>استلام من المحل<\/dt><dd>2<\/dd>/);
  const both = draw('store', { ...store, orders: { total: 9, active: 1, ready: 5, pickup: 3, pickupWaiting: 2, last: '2026-12-01' } });
  assert.match(both, /<span>عند المتجر هلأ<\/span><strong>3<\/strong>/);
  assert.match(both, /<dt>عند المتجر هلأ<\/dt><dd>3<\/dd><dt>منها الزبون جاي يستلمها بنفسه<\/dt><dd>2<\/dd>/);
  // None waiting (all handed over), and nothing at the store: as it was.
  assert.match(withPickups, /<div class="acct-kpi" data-tone="warn"><span>عند المتجر هلأ<\/span><strong>1<\/strong><\/div>/);
  assert.match(withPickups, /<dt>عند المتجر هلأ<\/dt><dd>1<\/dd><dt>انبعتت للسائقين<\/dt>/);
  const idle = draw('store', { ...store, orders: { total: 2, active: 0, ready: 2, pickup: 2, last: '2026-12-01' } });
  assert.match(idle, /<div class="acct-kpi"><span>عند المتجر هلأ<\/span><strong>0<\/strong><\/div>/);
  assert.doesNotMatch(waiting + both + idle, /undefined|NaN/);

  // With the feature itself switched off, an updated app is not «متاح».
  const off = draw('store', { ...store, pickupEnabled: false, pickupApp: { ready: true, capableAt: '2026-12-20', oldPhones: 0, lastOldAt: null } });
  assert.match(manage(off), /<dt>استلام من المحل<\/dt><dd>مطفي هلأ عند كل المتاجر من «طلبات المتاجر» \(تطبيق هالمتجر جاهز إله\)<\/dd>/);
  assert.equal(manage(off).includes('<dd>متاح'), false);
  const on = draw('store', { ...store, pickupEnabled: true, pickupApp: { ready: true, capableAt: '2026-12-20', oldPhones: 0, lastOldAt: null } });
  assert.match(manage(on), /<dt>استلام من المحل<\/dt><dd>متاح: تطبيق المتجر محدَّث<\/dd>/);
  assert.deepEqual(sections(off), allSections);
});

test('«الدعم» and «رسالة له وحده» only for whoever may use them', () => {
  const only = (allowed) => (permission) => allowed.includes(permission);
  const noChat = draw('driver', driverAnswer(), { can: only(['broadcast.oneDriver', 'broadcast.view']) });
  assert.equal(sections(noChat).includes('support'), false);
  assert.deepEqual(jumps(noChat), ['direct']);

  const noMessage = draw('driver', driverAnswer(), { can: only(['chat.view']) });
  assert.equal(sections(noMessage).includes('direct'), false);
  assert.deepEqual(jumps(noMessage), ['support']);

  // A customer's message permission, or the one to every driver, does not open it.
  const otherKind = draw('driver', driverAnswer(), { can: only(['broadcast.oneUser', 'broadcast.drivers']) });
  assert.equal(sections(otherKind).includes('direct'), false);

  // Seeing past messages without sending: the list without the form.
  const viewOnly = draw('user', { _id: 'u1', userId: '1', name: 'س', status: 'active', orders: [] }, { can: only(['broadcast.view']) });
  assert.ok(viewOnly.includes('class="acct-direct-list"'));
  assert.equal(viewOnly.includes('acct-direct-form'), false);
  assert.deepEqual(jumps(viewOnly), []);
});

test('account-page.js talks to the right addresses and keeps the dashboard CSP', () => {
  assert.match(accountPageJs, /\/admin\/broadcast\/\$\{encodeURIComponent\(section\.dataset\.directTarget\)\}\/to\/\$\{encodeURIComponent\(section\.dataset\.directUser\)\}/);
  assert.match(accountPageJs, /\/admin\/broadcast\/to\/\$\{encodeURIComponent\(section\.dataset\.directUser\)\}/);
  // The summary comes from the conversations list (not logged as reading);
  // the messages load only when «افتح المحادثة» is pressed.
  assert.match(accountPageJs, /adminFetch\('\/api\/chat\/admin\/conversations'\)/);
  assert.match(accountPageJs, /async function openAccountSupport[\s\S]*?\/api\/chat\/admin\/messages\//);
  assert.match(accountPageJs, /\/api\/chat\/admin\/reply\//);
  // Everything shown is escaped; no inline styles or handlers.
  assert.doesNotMatch(accountPageJs, /style=|\son[a-z]+=/);
  const view = fs.readFileSync(path.join(root, 'src/views/admin/index.ejs'), 'utf8');
  assert.match(view, /<script src="\/js\/account-page\.js\?v=<%= assetVersion %>"><\/script>/);
});

// The owner, 2026-12-16 («الشكل 2» للجوال): on a phone the header has three
// large buttons (مراسلة، رسالة له، اتصال), the sections are a grid of large
// tiles, and a tile opens its section alone with «كل الأقسام» to go back.
test('on a phone: «اتصال», the tiles and one section at a time', () => {
  const html = draw('driver', driverAnswer());
  const quick = between(html, 'class="acct-quick"', 'class="acct-layout"');
  // مراسلة، رسالة له، اتصال (a phone call; only digits and + reach the link).
  assert.match(quick, /data-acct-jump="support"[\s\S]*data-acct-jump="direct"[\s\S]*<a class="action-btn call acct-phone-only" href="tel:0599410001">/);
  const odd = driverAnswer();
  odd.driver.phone = '+970 59-941"0001';
  assert.match(draw('driver', odd), /href="tel:\+970599410001"/);
  const none = driverAnswer();
  none.driver.phone = '';
  assert.equal(draw('driver', none).includes('tel:'), false);
  // The way back, and the page knows whose it is.
  assert.match(html, /<article class="acct-card acct-page" data-account="driver" data-account-id="d1">/);
  assert.match(html, /<button type="button" class="acct-phone-back" data-acct-back>/);

  const css = fs.readFileSync(path.join(root, 'src/public/css/style.css'), 'utf8').replace(/\r\n/g, '\n');
  const phone = css.slice(css.indexOf('@media (max-width: 760px) {\n  .acct-card .acct-phone-only'));
  assert.ok(phone.length > 0);
  for (const rule of [
    '.acct-index { position: static; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));',
    '.acct-body { display: none; }',
    '.acct-page[data-phone-open] .acct-index { display: none; }',
    '.acct-page[data-phone-open] .acct-body > [data-section]:not(.acct-phone-current) { display: none; }',
    '.acct-card .acct-quick .action-btn.edit:not(.acct-phone-only) { display: none; }',
  ]) assert.ok(phone.includes(rule), rule);
  assert.match(css, /\.acct-card \.acct-phone-only, \.acct-phone-back \{ display: none; \}/);

  // A tile or a header button opens one section on a phone; the page drawn
  // again after an action keeps it open.
  assert.match(accountPageJs, /function jumpToAccountSection\(card, key\) \{\n?\r?\n?\s*if \(accountPhoneQuery\.matches\) \{\s*openAccountPhoneSection\(card, key\);/);
  assert.match(accountPageJs, /if \(event\.target\.closest\('\[data-acct-back\]'\)\) \{\s*closeAccountPhoneSection\(card\);/);
  assert.match(accountPageJs, /accountPhoneOpen\.account === card\.dataset\.accountId/);
});

test('the same six doors on a phone: the menu is the bar at the bottom', () => {
  const sidebar = fs.readFileSync(path.join(root, 'src/views/admin/partials/sidebar.ejs'), 'utf8');
  assert.match(sidebar, /class="subject-item" data-subject="<%= door\.id %>"/);
  assert.match(main, /item\.addEventListener\('click', \(\) => openSubject\(item\.dataset\.subject\)\);/);
  const css = fs.readFileSync(path.join(root, 'src/public/css/style.css'), 'utf8');
  const phone = css.slice(css.lastIndexOf('@media (max-width: 760px)'));
  assert.match(phone, /\.sidebar \{[^}]*inset: auto 0 0/);
});

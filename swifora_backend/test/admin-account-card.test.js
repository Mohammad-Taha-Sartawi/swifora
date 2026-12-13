// The driver and customer cards of the dashboard (layout approved by the
// owner on 2026-12-04), drawn by the real code of main.js: the header with
// the state and contact, the most used buttons first, the key figures, one
// section per subject with its own buttons, deletion alone at the bottom,
// and every button the old cards had.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/public/js/main.js'), 'utf8');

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

/** Draws a card with main.js's code; returns its HTML. */
function draw(kind, data, { owner = true } = {}) {
  const container = { dataset: {}, innerHTML: '', classList: { add() {} } };
  const context = {
    adminAccount: { isOwner: owner },
    adminActionCapability: 'cap',
    document: { getElementById: () => container },
    formatDisplayDate: (value) => `[${value}]`,
    formatDisplayDateTime: (value) => `[${value}]`,
    adminCan: () => true,
    commissionActionLabel: () => 'تم الدفع',
    commissionUndoButton: () => '<button type="button" class="action-btn undo-commission" data-admin-action="undoCommissionAction">تراجع</button>',
  };
  vm.runInNewContext([
    fn('escapeHtml'),
    fn('verifiedBadge'),
    fn('getStatusBadge'),
    fn('accountStatusButton'),
    fn('freezeReasonField'),
    fn('accountVerifiedButton'),
    fn('billingCycleLabel'),
    fn('billingStatusHtml'),
    fn('emailStateChip'),
    fn('emailConfirmButton'),
    block('// ---- The driver and customer cards', 'async function clearProfileReports'),
    fn('renderDriverResultFromDB'),
    fn('renderUserResultFromDB'),
    kind === 'driver' ? 'renderDriverResultFromDB(data);' : 'renderUserResultFromDB(data);',
  ].join('\n'), { ...context, data });
  return container.innerHTML;
}

const actions = (html) => [...html.matchAll(/data-admin-action="([^"]+)"/g)].map((m) => m[1]);
const sections = (html) => [...html.matchAll(/data-section="([^"]+)"/g)].map((m) => m[1]);
const between = (html, from, to) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));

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

test('the driver card: header, quick buttons, figures, sections in order, deletion apart', () => {
  const html = draw('driver', driverAnswer());

  // Header: the name (escaped), id, state labels, contact with "نسخ".
  assert.match(html, /<h4 class="acct-name">أحمد &lt;b&gt;علي&lt;\/b&gt;/);
  assert.match(html, /سائق · ID 81001 · منذ \[2026-03-14\]/);
  for (const chip of ['نشط', 'متاح الآن', 'موثّق']) assert.ok(html.includes(`</i> ${chip}</span>`), chip);
  assert.match(html, /data-copy-text="0599410001"/);
  assert.match(html, /data-copy-text="ahmad@example\.com"/);

  // The most used buttons first, "مراسلة" leading.
  assert.deepEqual(actions(between(html, 'class="acct-quick"', 'class="acct-kpis"')),
    ['openChat', 'openInlineDriverEdit', 'viewDriverOrdersViaDB', 'viewDocuments', 'openAccountStatement', 'openAccountActivity']);

  // The figures, then the sections.
  // The team's notes come first, so the next colleague reads them before acting.
  const kpis = between(html, 'class="acct-kpis"', 'class="acct-hint"');
  for (const figure of ['طلبات مقبولة', 'طلبات غير مقبولة', 'بلاغات ضده', 'عمولة مستحقة']) assert.ok(kpis.includes(figure), figure);
  assert.match(kpis, /<strong>132<\/strong>/);
  assert.deepEqual(sections(html), ['notes', 'insurance', 'personal', 'money', 'reports', 'manage', 'devices']);

  // Each section carries its own buttons.
  assert.deepEqual(actions(between(html, 'data-section="money"', 'data-section="reports"')),
    ['openPaymentCodeWindow', 'markPaid', 'resetDriverCommission', 'openDriverInvoices']);
  assert.deepEqual(actions(between(html, 'data-section="reports"', 'data-section="manage"')),
    ['openDriverReports', 'clearProfileReports']);
  assert.deepEqual(actions(between(html, 'data-section="manage"', 'class="acct-danger"')),
    ['toggleDriverAvailability', 'toggleAccountVerified', 'changeDriverPassword', 'freezeDriver']);

  // Deletion is alone, at the bottom, and nowhere else.
  assert.deepEqual(actions(html.slice(html.indexOf('class="acct-danger"'))), ['deleteDriver']);
  assert.equal(actions(html).filter((action) => action === 'deleteDriver').length, 1);

  // Every button the old card had is still there, plus "تأكيد الدفع".
  const old = ['openInlineDriverEdit', 'openChat', 'viewDriverOrdersViaDB', 'openDriverReports', 'toggleAccountVerified',
    'toggleDriverAvailability', 'changeDriverPassword', 'markPaid', 'resetDriverCommission', 'viewDocuments',
    'openAccountStatement', 'openDriverInvoices', 'freezeDriver', 'deleteDriver', 'clearProfileReports'];
  assert.deepEqual([...new Set(actions(html))].sort(), [...old, 'openPaymentCodeWindow', 'openAccountActivity'].sort());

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
  assert.deepEqual(sections(html), ['notes', 'insurance', 'personal', 'reports', 'manage', 'devices']);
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
  for (const chip of ['مجمّد', 'غير متاح', 'مشغول بطلب', 'غير موثّق', 'بدون رخصة قيادة']) assert.ok(html.includes(chip), chip);
  assert.ok(actions(html).includes('activateDriver'));
  assert.equal(actions(html).includes('markPaid'), false);
  assert.match(html, /class="action-btn paid" disabled>.*تم دفع المستحقات/);
  assert.match(html, /class="action-btn clear-reports" disabled/);
  assert.match(html, /لا توجد بلاغات/);
});

// Owner request 2026-12-04: the reason given when freezing is on the card.
test('a frozen account shows the reason it was frozen; the freeze button names the account', () => {
  const frozen = driverAnswer();
  Object.assign(frozen.driver, { status: 'blocked', freezeReason: 'نشاط <i>مشبوه</i>' });
  const html = draw('driver', frozen);
  assert.match(html, /<dt>سبب التجميد<\/dt><dd>نشاط &lt;i&gt;مشبوه&lt;\/i&gt;<\/dd>/);

  const noReason = driverAnswer();
  Object.assign(noReason.driver, { status: 'blocked', freezeReason: '' });
  assert.equal(draw('driver', noReason).includes('سبب التجميد'), false);

  const active = driverAnswer();
  Object.assign(active.driver, { status: 'active', freezeReason: 'قديم' });
  const activeHtml = draw('driver', active);
  assert.equal(activeHtml.includes('سبب التجميد'), false);
  assert.match(activeHtml, /data-admin-action="freezeDriver" data-admin-arg-count="2" data-admin-arg-1="d1" data-admin-arg-2="أحمد &lt;b&gt;علي&lt;\/b&gt; · ID 81001"/);
});

test('the customer card follows the same layout, without money', () => {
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
  assert.deepEqual(actions(between(html, 'class="acct-quick"', 'class="acct-kpis"')),
    ['openChat', 'openEditUser', 'viewUserOrdersViaDB', 'openAccountStatement', 'openAccountActivity']);
  assert.match(html, /<strong>3<\/strong>/);
  assert.match(html, /4\.6 <small>من 5 \(12 تقييم\)<\/small>/);
  assert.deepEqual(sections(html), ['notes', 'insurance', 'personal', 'reports', 'manage', 'devices']);
  assert.deepEqual(actions(between(html, 'data-section="manage"', 'class="acct-danger"')),
    ['toggleAccountVerified', 'changeUserPassword', 'freezeUser']);
  assert.deepEqual(actions(html.slice(html.indexOf('class="acct-danger"'))), ['deleteUser']);
  const old = ['openChat', 'openEditUser', 'toggleAccountVerified', 'viewUserOrdersViaDB', 'openAccountStatement',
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
  assert.match(main, /if \(!event\.target\.closest\('\.acct-fields'\)\) return;/);
  assert.match(main, /if \(driverId && adminActionAllowed\('openInlineDriverEdit', \[driverId\]\)\) openInlineDriverEdit\(driverId\);/);
  const css = fs.readFileSync(path.join(root, 'src/public/css/style.css'), 'utf8');
  for (const rule of ['.acct-card {', '.acct-sections {', '.acct-danger {', '.acct-card .action-btn.chat {']) {
    assert.ok(css.includes(rule), rule);
  }
});

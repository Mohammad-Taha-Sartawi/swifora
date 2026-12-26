// «حساب المصاري» in the dashboard (src/public/js/money-account.js), run as
// it is on a small fake page: what it shows for what the server sent, what it
// says when nothing came, and what each form sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/public/js/money-account.js'), 'utf8');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };
/** What a person reads: no tags, one space between words. */
const words = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const zero = { charged: 0, received: 0, owed: 0 };
function answer(change = {}) {
  const { report = {}, ...rest } = change;
  return {
    success: true,
    today: '2026-12-24',
    report: {
      range: { key: 'month', fromDay: '2026-12-01', toDay: '2026-12-24', days: 24 },
      squares: { received: 1700, insurance: 400, insuranceReceived: 405.2, insuranceGivenBack: 5.2, wallets: 12, without: 1294.8, vat: 68.8 },
      net: { total: 1000, parts: { received: 1294.8, vat: -68.8, refunds: 0, platform: 0, expense: -226, withdrawal: 0, addition: 0 }, owner: 600, partner: 400, percents: [{ percent: 60, fromDay: '' }] },
      rows: ['driverCommission', 'storeCommission', 'driverSubscription', 'storeSubscription', 'commissionVat', 'subscriptionVat'].map((key) => ({ key, ...zero })),
      totals: ['without', 'insurance', 'total'].map((key) => ({ key, ...zero })),
      vatPercents: { commission: [16], subscription: [] },
      owedByGone: 0,
      waiting: 0,
      ...report,
    },
    entries: [],
    entriesTotal: 0,
    share: { percent: 60, ownerName: '', partnerName: '', version: 2, steps: [{ percent: 60, fromDay: '' }] },
    ...rest,
  };
}
const entry = (change = {}) => ({
  id: 'e1', kind: 'expense', amount: 226, purpose: 'ads', purposeText: '', title: 'إعلانات', day: '2026-12-10', payVia: 'cash', note: '', version: 1, cancelledAt: null, history: [], ...change,
});

function element() {
  const listeners = {};
  return {
    innerHTML: '', textContent: '', className: '', hidden: true, attributes: {}, dataset: {},
    addEventListener: (type, run) => { listeners[type] = run; },
    fire: (type, event) => listeners[type](event),
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    focus: () => {},
  };
}

/** The script on a page of its own. [answers]: one for each request, in turn. */
function load(answers = [], { now = '2026-12-24T12:00:00Z' } = {}) {
  const seen = { sent: [], alerts: [], confirmed: [], popup: null, yes: true };
  const parts = Object.fromEntries(['moneyAccount', 'moneyAccountBody', 'moneyAccountMessage', 'moneyAccountDays', 'moneyAccountMonth'].map((id) => [id, element()]));
  const buttons = ['today', 'month', 'lastMonth', 'all', 'days'].map((key) => Object.assign(element(), { dataset: { maPeriod: key } }));
  parts.moneyAccount.querySelectorAll = () => buttons;
  parts.moneyAccountDays.elements = { from: { value: '', focus: () => {} }, to: { value: '' } };
  const listeners = {};
  const context = vm.createContext({
    URLSearchParams,
    PALESTINE_TIME_ZONE: 'Asia/Hebron',
    Date: class extends Date { constructor(...given) { super(...(given.length ? given : [now])); } },
    escapeHtml,
    crypto: { randomUUID: () => 'press-1' },
    shekels: (value) => `${Number(value).toFixed(2)} ₪`,
    formatDisplayDate: (value) => String(value).split('-').reverse().map(Number).join('/'),
    formatDisplayDateTime: (value) => `[${value}]`,
    reportDaysText: ({ fromDay, toDay }) => `${fromDay} ${toDay}`,
    PAY_VIA_LABELS: { cash: 'كاش', transfer: 'تحويل', wallet: 'محفظة' },
    PAY_NOTE_MAX: 300,
    commissionMonthLabel: ({ year, month }) => `[${month}/${year}]`,
    adminFetch: async (url, options) => {
      seen.sent.push([options?.method || 'GET', url, options?.body ? JSON.parse(options.body) : null]);
      const next = await answers.shift();
      if (next === 'offline') throw new TypeError('Failed to fetch');
      const { status = 200, ...body } = next;
      return { ok: status < 400, json: async () => body };
    },
    adminAlert: (text) => seen.alerts.push(text),
    adminConfirm: async (text) => { seen.confirmed.push(text); return seen.yes; },
    openActionPopup: (title, html) => {
      const [form, error, button, free] = [element(), element(), element(), element()];
      form.elements = [];
      form.isConnected = true;
      // One popup for all the forms: a new one takes the place of the last.
      if (seen.popup) seen.popup.form.isConnected = false;
      const shown = new Set(['show']);
      form.querySelector = (selector) => ({ '.form-error': error, 'button[type="submit"]': button, '[data-ma-free]': free })[selector] || null;
      seen.popup = {
        title, html, form, error, closed: false, overlay: { dataset: {}, classList: { contains: (name) => shown.has(name) } }, content: { querySelector: () => form },
        close() { this.closed = true; shown.clear(); },
        /** Its × while it is saving: it does not ask. */
        dismiss: () => shown.clear(),
        /** Types [values] and presses «احفظ». */
        async save(values) {
          form.elements = Object.entries(values).map(([name, value]) => ({ name, value }));
          form.fire('submit', { preventDefault: () => {} });
          await settle();
        },
      };
      return seen.popup;
    },
    document: { getElementById: (id) => parts[id], addEventListener: (type, run) => { listeners[type] = run; } },
  });
  context.window = context;
  vm.runInContext(source, context);
  const press = async (dataset) => {
    parts.moneyAccount.fire('click', { target: { closest: (selector) => (selector === ('maPeriod' in dataset ? '[data-ma-period]' : '[data-ma-action]') ? { dataset } : null) } });
    await settle();
  };
  return {
    seen, press, buttons,
    days: parts.moneyAccountDays,
    monthBox: parts.moneyAccountMonth,
    body: () => parts.moneyAccountBody.innerHTML,
    said: () => parts.moneyAccountMessage.textContent,
    refresh: async () => { context.refreshMoneyAccount(); await settle(); },
    open: async () => { listeners['admin:page-open']({ detail: { page: 'money-account' } }); await settle(); },
  };
}

test('opened, it shows this month: the squares, the net with only what is not zero, and the shares', async () => {
  const page = load([answer()]);
  await page.open();
  assert.deepEqual(page.seen.sent, [['GET', '/admin/money-account?range=month', null]]);
  assert.equal(page.buttons[1].attributes['aria-pressed'], 'true');
  const text = words(page.body());
  for (const part of ['كل اللي وصلنا 1700.00 ₪', 'على جنب: التأمينات 400.00 ₪', 'ممنوع نتصرف فيها', 'منه ضريبة 68.80 ₪', 'الصافي إلكم: 1000.00 ₪', 'ناقص المصاريف −226.00 ₪', 'حصتك (60%) 600.00 ₪', 'حصة شريكك (40%) 400.00 ₪', 'عمولات السائقين بدون الضريبة', 'ضريبة العمولات 16%', 'ضريبة الاشتراكات اليوم 0%', 'اللي عليهم اليوم، مهما كانت الفترة', 'سجّل مصروف', 'سجّل سحب', 'زيد مصاري', 'أي مبلغ بينكتب هون بينحسب عليكم الثنين، مين ما دفعه.', 'ما في إشي مسجّل بهالفترة.']) assert.ok(text.includes(part), part);
  for (const part of ['السحوبات −', 'الزيادات', 'رجّعناها لزبائن', 'فروقات قديمة', 'تعديلات يدوية', 'خسارة']) assert.ok(!words(page.body().replace(/<h3 id="maEntriesTitle"[^>]*>.*?<\/h3>/, '')).includes(part), part);
});

test('a loss is said to be one, and two percents in a period are both written', async () => {
  const net = { ...answer().report.net, total: -300, owner: -180, partner: -120 };
  const page = load([answer({ report: { net } }), answer({ report: { net: { ...net, percents: [{ percent: 50, fromDay: '' }, { percent: 60, fromDay: '2026-12-10' }] } } })]);
  await page.open();
  const text = words(page.body());
  assert.ok(text.includes('خسارة عليكم: 300.00 ₪') && text.includes('ما في ربح ينقسم') && text.includes('حصتك من الخسارة (60%) 180.00 ₪'), text);
  assert.ok(!text.includes('الصافي إلكم'));
  await page.open();
  assert.ok(words(page.body()).includes('50%، وبعدين 60% من 10/12/2026'));
});

test('one partner up and the other down: each is said by its own sign', async () => {
  const percents = [{ percent: 50, fromDay: '' }, { percent: 60, fromDay: '2026-12-20' }];
  const net = { ...answer().report.net, total: 100, owner: 210, partner: -110, percents };
  const page = load([answer({ report: { net } }), answer({ report: { net: { ...net, total: -100, owner: -210, partner: 110 } } }), answer({ report: { net: { ...net, total: -100, owner: -100, partner: 0 } } })]);
  await page.open();
  let text = words(page.body());
  assert.ok(text.includes('الصافي إلكم: 100.00 ₪') && text.includes('حصتك 210.00 ₪') && text.includes('حصة شريكك −110.00 ₪'), text);
  assert.ok(!text.includes('من الخسارة'));
  await page.open();
  text = words(page.body());
  assert.ok(text.includes('خسارة عليكم: 100.00 ₪') && text.includes('حصتك من الخسارة 210.00 ₪') && text.includes('حصة شريكك 110.00 ₪'), text);
  assert.ok(!text.includes('ما في ربح ينقسم'), 'one of them has some');
  await page.open();
  assert.ok(words(page.body()).includes('حصة شريكك من الخسارة 0.00 ₪'));
});

test('a period that is over says its figures can still change', async () => {
  const over = answer({ report: { range: { key: 'lastMonth', fromDay: '2026-11-01', toDay: '2026-11-30', days: 30 } } });
  const page = load([answer(), over]);
  await page.open();
  assert.ok(!words(page.body()).includes('بتتغيّر معه'));
  await page.press({ maPeriod: 'lastMonth' });
  assert.ok(words(page.body()).includes('بتتغيّر معه'));
});

test('nothing read: no figure, the reason, and a button that reads again', async () => {
  const page = load(['offline', { status: 500, success: false, message: 'الخدمة مش متاحة <b>' }, answer()]);
  await page.open();
  assert.ok(words(page.body()).includes('ما في اتصال') && !/₪/.test(page.body()));
  await page.press({ maAction: 'retry' });
  assert.ok(page.body().includes('الخدمة مش متاحة &#60;b&#62;') && !/₪/.test(page.body()));
  await page.press({ maAction: 'retry' });
  assert.ok(words(page.body()).includes('كل اللي وصلنا'));
});

test('two periods pressed fast: the last one stays, whichever answer comes first', async () => {
  let late;
  const page = load([new Promise((resolve) => { late = resolve; }), answer({ report: { range: { key: 'today', fromDay: '2026-12-24', toDay: '2026-12-24' } } })]);
  await page.open();
  assert.equal(page.said(), 'جاري التحميل...');
  await page.press({ maPeriod: 'today' });
  late(answer());
  await settle();
  assert.ok(page.body().includes('2026-12-24 2026-12-24'));
  assert.equal(page.buttons[0].attributes['aria-pressed'], 'true');
});

test('from day to day: nothing is shown until both are written right', async () => {
  const page = load([answer(), answer()]);
  await page.open();
  await page.press({ maPeriod: 'days' });
  assert.equal(page.body(), '');
  assert.equal(page.days.hidden, false);
  page.days.elements.from.value = '1/12/2026';
  page.days.elements.to.value = 'بكرا';
  page.days.fire('submit', { preventDefault: () => {} });
  assert.match(page.said(), /يوم\/شهر\/سنة/);
  page.days.elements.to.value = '09/12/2026';
  page.days.fire('submit', { preventDefault: () => {} });
  await settle();
  assert.equal(page.seen.sent.at(-1)[1], '/admin/money-account?from=2026-12-01&to=2026-12-09');
});

test('an expense: what is missing is asked for, a refusal keeps what was typed, a save reads the figures again', async () => {
  const page = load([answer(), 'offline', { success: true, message: 'انسجّل المصروف.', entry: entry({ day: '2026-11-02' }) }, answer()]);
  await page.open();
  await page.press({ maAction: 'add', maKind: 'expense' });
  const { popup } = page.seen;
  assert.equal(popup.title, 'سجّل مصروف');
  assert.ok(popup.html.includes('السيرفر والتطبيق') && popup.html.includes('24/12/2026'));
  const typed = { amount: '12.5', purpose: 'ads', purposeText: '', day: '2/11/2026', payVia: 'cash', note: 'حملة' };
  for (const [wrong, said] of [[{ amount: '' }, /المبلغ/], [{ purpose: '' }, /لشو المصروف/], [{ purpose: 'other' }, /لشو المبلغ/], [{ day: '2026' }, /يوم\/شهر\/سنة/]]) {
    await popup.save({ ...typed, ...wrong });
    assert.match(popup.error.textContent, said);
  }
  assert.equal(page.seen.sent.length, 1, 'nothing was sent yet');
  await popup.save(typed);
  assert.match(popup.error.textContent, /ما في اتصال/);
  assert.deepEqual([popup.closed, popup.overlay.dataset.dirty], [false, '1']);
  await popup.save(typed);
  assert.equal(popup.closed, true);
  const [first, second] = page.seen.sent.slice(1, 3);
  assert.deepEqual(first, second, 'the same press, so it is written once');
  assert.deepEqual(first, ['POST', '/admin/money-account/entries', { ...typed, day: '2026-11-02', kind: 'expense', requestId: 'press-1' }]);
  assert.equal(page.seen.sent.length, 4);
  assert.match(page.seen.alerts[0], /برّا الفترة المعروضة/);
});

const good = { amount: '50', purpose: 'ads', purposeText: '', day: '24/12/2026', payVia: '', note: '' };

test('«1,500» is not one and a half: it is refused before it is sent', async () => {
  const page = load([answer(), { success: true, message: 'انسجّل.', entry: entry() }, answer()]);
  await page.open();
  await page.press({ maAction: 'add', maKind: 'expense' });
  for (const amount of ['1.500', '1.50000', '12.345']) {
    await page.seen.popup.save({ ...good, amount });
    assert.match(page.seen.popup.error.textContent, /بدون فاصلة للألوف/, amount);
  }
  assert.equal(page.seen.sent.length, 1);
  await page.seen.popup.save({ ...good, amount: '1500.50' });
  assert.equal(page.seen.sent[1][2].amount, '1500.50');
});

test('closed while it was saving: a failure is still told, and the next form stays', async () => {
  const replies = [];
  const late = () => new Promise((resolve) => { replies.push(resolve); });
  const page = load([answer(), late(), answer(), late(), answer()]);
  await page.open();
  await page.press({ maAction: 'add', maKind: 'expense' });
  await page.seen.popup.save(good);
  page.seen.popup.dismiss();
  replies[0]({ status: 500, success: false, message: 'ما انحفظ.' });
  await settle();
  assert.match(page.seen.alerts[0], /^سجّل مصروف: ما انحفظ.*الصفحة/);

  await page.press({ maAction: 'add', maKind: 'expense' });
  const first = page.seen.popup;
  await first.save(good);
  first.dismiss();
  await page.press({ maAction: 'add', maKind: 'withdrawal' });
  const second = page.seen.popup;
  replies[1]({ success: true, message: 'انسجّل.', entry: entry() });
  await settle();
  assert.equal(second.closed, false, 'what is typed in it stays');
  assert.equal(page.said(), 'انسجّل.');
});

test('saved while «من يوم ليوم» was pressed: said, and no other period is read under it', async () => {
  let reply;
  const page = load([answer(), new Promise((resolve) => { reply = resolve; })]);
  await page.open();
  await page.press({ maAction: 'add', maKind: 'expense' });
  await page.seen.popup.save(good);
  page.seen.popup.dismiss();
  await page.press({ maPeriod: 'days' });
  reply({ success: true, message: 'انسجّل.', entry: entry() });
  await settle();
  assert.equal(page.seen.sent.length, 2);
  assert.deepEqual([page.body(), page.seen.alerts], ['', ['انسجّل.']]);
});

test('the first save arrived and its answer was lost, then the amount was changed: what is stored is said', async () => {
  const said = 'انسجّل من قبل: مصروف 500.00 ₪.';
  const page = load([answer(), 'offline', { status: 409, success: false, code: 'RECORDED_DIFFERENT', message: said }, answer({ entries: [entry({ amount: 500 })] })]);
  await page.open();
  await page.press({ maAction: 'add', maKind: 'expense' });
  await page.seen.popup.save({ ...good, amount: '500' });
  await page.seen.popup.save(good);
  assert.deepEqual([page.seen.popup.closed, page.seen.alerts, page.said()], [true, [said], '']);
  assert.ok(words(page.body()).includes('−500.00 ₪'), 'the list has it, to be edited');
});

test('a withdrawal asks what it is for, and nobody’s name', async () => {
  const page = load([answer(), { success: true, message: 'انسجّل السحب.', entry: entry({ kind: 'withdrawal' }) }, answer()]);
  await page.open();
  await page.press({ maAction: 'add', maKind: 'withdrawal' });
  const { popup } = page.seen;
  assert.equal(popup.title, 'سجّل سحب');
  assert.ok(!popup.html.includes('name="purpose"') && popup.html.includes('name="purposeText"') && !popup.html.includes('مين'));
  await popup.save({ amount: '50', purposeText: 'سلفة', day: '24/12/2026', payVia: '', note: '' });
  assert.equal(page.seen.sent[1][2].kind, 'withdrawal');
  assert.equal(page.said(), 'انسجّل السحب.');
});

test('the list: escaped, cancelled ones stay with «رجّعه», and what an edit replaced', async () => {
  const entries = [
    entry({ note: '<img src=x>', history: [{ amount: 300, title: 'رواتب', day: '2026-12-09', payVia: '', note: '', at: 'T' }] }),
    entry({ id: 'e2', kind: 'addition', title: 'رأس مال', cancelledAt: '2026-12-11' }),
  ];
  const page = load([answer({ entries, entriesTotal: 700 }), { success: true, message: 'رجع.' }, answer()]);
  await page.open();
  assert.ok(!page.body().includes('<img'));
  const text = words(page.body());
  assert.ok(text.includes('−226.00 ₪') && text.includes('300.00 ₪ · رواتب') && text.includes('ملغي، مش محسوب') && text.includes('هاي آخر 2 من 700'), text);
  await page.press({ maAction: 'restore', maId: 'e2' });
  assert.deepEqual(page.seen.sent[1], ['POST', '/admin/money-account/entries/e2/restore', { version: 1 }]);
});

test('a payment to a rep is changed on the reps page only, and what is left for them is told beside the net', async () => {
  const entries = [entry({ rep: true, title: 'المندوبين', note: 'سامر' }), entry({ id: 'e3', rep: true, cancelledAt: '2026-12-11' })];
  const page = load([answer({ entries, reps: { count: 2, left: 85, paid: 240 } }), answer({ reps: { count: 2, left: 0, paid: 240 } }), answer({ reps: null })]);
  await page.open();
  assert.doesNotMatch(page.body(), /data-ma-action="(?:edit|cancel|restore)"/);
  assert.equal(page.body().match(/data-goto-page="reps"/g).length, 3);
  const text = words(page.body());
  assert.ok(/باقي للمندوبين هلأ 85\.00 ₪ ?\. مش منزّلة من الصافي/.test(text) && text.includes('1000.00 ₪'), text);
  for (const nothing of ['paid up', 'no reps']) {
    await page.refresh();
    assert.ok(!page.body().includes('باقي للمندوبين'), nothing);
  }
});

test('cancelling asks first; changed on another screen, the edit says what it is now', async () => {
  const page = load([answer({ entries: [entry()] }), { status: 409, success: false, code: 'ENTRY_CHANGED', message: 'تغيّر' }, answer({ entries: [entry({ version: 2, amount: 90 })] }), { success: true, message: 'انحفظ.', entry: entry() }, answer()]);
  await page.open();
  page.seen.yes = false;
  await page.press({ maAction: 'cancel', maId: 'e1' });
  assert.match(page.seen.confirmed[0], /226\.00 ₪/);
  assert.equal(page.seen.sent.length, 1);
  await page.press({ maAction: 'edit', maId: 'e1' });
  const typed = { amount: '80', purpose: 'ads', purposeText: '', day: '10/12/2026', payVia: '', note: '' };
  await page.seen.popup.save(typed);
  assert.match(page.seen.popup.error.textContent, /شاشة ثانية، وصار 90\.00 ₪/);
  await page.seen.popup.save(typed);
  assert.equal(page.seen.sent.filter(([method]) => method === 'PUT').at(-1)[2].version, 2);
  assert.equal(page.seen.popup.closed, true);
});

test('the edit says «انلغى» only about one that was', async () => {
  const refused = { status: 409, success: false, code: 'ENTRY_CHANGED', message: 'تغيّر' };
  const cases = [[answer({ entries: [] }), /مش ظاهر بهالفترة/], ['offline', /تغيّر من شاشة ثانية/], [answer({ entries: [entry({ cancelledAt: '2026-12-11' })] }), /انلغى/]];
  for (const [read, said] of cases) {
    const page = load([answer({ entries: [entry()] }), refused, read]);
    await page.open();
    await page.press({ maAction: 'edit', maId: 'e1' });
    await page.seen.popup.save(good);
    assert.match(page.seen.popup.error.textContent, said);
    assert.equal(/انلغى/.test(page.seen.popup.error.textContent), String(said) === '/انلغى/');
  }
});

test('«رجّعه» pressed twice is sent once', async () => {
  let reply;
  const page = load([answer({ entries: [entry({ cancelledAt: '2026-12-11' })] }), new Promise((resolve) => { reply = resolve; }), answer({ entries: [entry()] }), { success: true, message: 'انلغى.' }, answer()]);
  await page.open();
  await page.press({ maAction: 'restore', maId: 'e1' });
  await page.press({ maAction: 'restore', maId: 'e1' });
  reply({ success: true, message: 'رجع.' });
  await settle();
  assert.equal(page.seen.sent.filter(([method]) => method === 'POST').length, 1);
  assert.deepEqual([page.seen.alerts, page.said()], [[], 'رجع.']);
  await page.press({ maAction: 'cancel', maId: 'e1' });
  assert.equal(page.seen.sent.filter(([method]) => method === 'POST').length, 2, 'and it can be changed again');
});

test('a page left open past midnight writes on today', async () => {
  // 23:30 in London is already the 25th in Palestine.
  const page = load([answer()], { now: '2026-12-24T23:30:00Z' });
  await page.open();
  const today = '25/12/2026';
  await page.press({ maAction: 'add', maKind: 'withdrawal' });
  assert.ok(page.seen.popup.html.includes(`value="${today}"`), page.seen.popup.html);
  await page.press({ maAction: 'share' });
  assert.ok(page.seen.popup.html.includes(`value="${today}"`));
});

test('back to the tab: the figures of the period are read again, and nothing before one was chosen', async () => {
  const page = load([answer(), answer({ report: { net: { ...answer().report.net, total: 77 } } })]);
  await page.open();
  await page.refresh();
  assert.ok(words(page.body()).includes('الصافي إلكم: 77.00 ₪'));
  await page.press({ maPeriod: 'days' });
  await page.refresh();
  assert.equal(page.seen.sent.length, 2);
});

test('the shares: his percent from a day, with the version he read', async () => {
  const page = load([answer(), { success: true, message: 'انحفظت الحصص.' }, answer()]);
  await page.open();
  await page.press({ maAction: 'share' });
  const { popup } = page.seen;
  await popup.save({ percent: '101', fromDay: '24/12/2026', ownerName: '', partnerName: '' });
  assert.match(popup.error.textContent, /من 0 لـ 100/);
  await popup.save({ percent: '70', fromDay: '20/12/2026', ownerName: '', partnerName: 'سامر' });
  assert.deepEqual(page.seen.sent[1], ['PUT', '/admin/money-account/share', { percent: '70', fromDay: '2026-12-20', ownerName: '', partnerName: 'سامر', version: 2 }]);
  assert.equal(page.said(), 'انحفظت الحصص.');
});

// ---- The months, the monthly expenses and the file (2026-12-25) ----

const november = { key: 'lastMonth', fromDay: '2026-11-01', toDay: '2026-11-30', days: 30 };
const openNovember = { key: '2026-11', name: 'تشرين الثاني 2026', closed: null, canOpen: false, canClose: true, closeFirst: '', check: 'seen-1' };
const closedNovember = { ...openNovember, closed: { at: 'T', byName: 'صاحب' }, canOpen: true, canClose: false, check: '' };
const months = (closed) => [{ month: '2026-12', name: 'كانون الأول 2026', closed: false }, { month: '2026-11', name: 'تشرين الثاني 2026', closed }];
const overMonth = (month = {}) => answer({ report: { range: november, month: { ...openNovember, ...month } }, months: months(false), monthsVersion: 4 });
const shutMonth = (change = {}) => answer({ report: { range: november, month: closedNovember, ...change }, months: months(true), monthsVersion: 5, entries: [entry({ day: '2026-11-10', locked: true })], entriesTotal: 1 });

test('«سكّر الشهر»: its figures are shown first, then sent with what he saw', async () => {
  const page = load([overMonth(), 'offline', { success: true, message: 'تسكّر.' }, shutMonth()]);
  await page.open();
  assert.ok(words(page.body()).includes('سكّر الشهر لتثبت أرقامه'));
  await page.press({ maAction: 'close-month' });
  const { popup } = page.seen;
  assert.equal(popup.title, 'سكّر تشرين الثاني 2026');
  const text = words(popup.html);
  for (const part of ['كل اللي وصلنا 1700.00 ₪', 'المصاريف −226.00 ₪', 'الصافي إلكم 1000.00 ₪', 'حصتك 600.00 ₪', 'سكّر الشهر']) assert.ok(text.includes(part), part);
  await popup.save({});
  assert.equal(popup.closed, false, 'not sent: it waits');
  await popup.save({});
  assert.deepEqual(page.seen.sent[2], ['POST', '/admin/money-account/months/2026-11/close', { check: 'seen-1' }]);
  assert.deepEqual([popup.closed, page.said()], [true, 'تسكّر.']);
});

test('the figures changed before he pressed: they are read again, and it is not closed', async () => {
  const page = load([overMonth(), { status: 409, success: false, code: 'FIGURES_CHANGED', message: 'تغيّرت.' }, overMonth({ check: 'seen-2' })]);
  await page.open();
  await page.press({ maAction: 'close-month' });
  await page.seen.popup.save({});
  assert.deepEqual([page.seen.popup.closed, page.seen.alerts], [true, ['تغيّرت.']]);
  await page.press({ maAction: 'close-month' });
  assert.equal(page.seen.popup.closed, false);
});

test('an earlier month is still open: he is taken to it', async () => {
  const page = load([overMonth({ closeFirst: '2026-10' }), overMonth()]);
  await page.open();
  await page.press({ maAction: 'close-month' });
  assert.match(page.seen.confirmed[0], /تسكّر \[10\/2026\] أول/);
  assert.equal(page.seen.sent[1][1], '/admin/money-account?month=2026-10');
  assert.equal(page.seen.popup, null);
});

test('a closed month says so, its entries have no buttons, and what changed since is under it', async () => {
  const changed = {
    rows: [{ key: 'driverCommission', charged: -5, received: 0 }], parts: { refunds: 45 }, givenBack: 0, net: 45,
    countedIn: [{ month: '2026-12', name: 'كانون الأول 2026', net: 45 }],
  };
  const page = load([shutMonth({ changed }), { success: true, message: 'انفتح.' }, overMonth()]);
  await page.open();
  const text = words(page.body());
  for (const part of ['مسكّر', 'وما بتتغيّر', 'كان بمحافظ الزبائن وقت التسكير', 'اللي كان عليهم وقت ما تسكّر', 'تغيّر بعد التسكير', 'انحسب بشهر كانون الأول 2026', 'عمولات السائقين: انحسب −5.00 ₪', 'مبالغ رجّعناها لزبائن +45.00 ₪', 'الفرق بالصافي +45.00 ₪']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('لسا عندهم هلأ') && !page.body().includes('close-month'));
  assert.ok(!/data-ma-action="(edit|cancel|restore)"/.test(page.body()));
  assert.match(page.monthBox.innerHTML, /value="2026-11">تشرين الثاني 2026 \(مسكّر\)/);
  await page.press({ maAction: 'open-month' });
  assert.match(page.seen.confirmed[0], /فتح شهر تشرين الثاني 2026/);
  assert.deepEqual(page.seen.sent[1], ['POST', '/admin/money-account/months/2026-11/open', { version: 5 }]);
});

test('the month that counts a difference shows where it is from; days of closed months are said to stay', async () => {
  const carried = [{ month: '2026-11', name: 'تشرين الثاني 2026', rows: [], parts: {}, givenBack: 3, net: 0 }];
  const page = load([answer({ report: { carried } }), answer({ report: { range: { ...november, key: 'days', toDay: '2026-11-20' }, month: null }, months: months(true), entries: [entry({ locked: true })] })]);
  await page.open();
  let text = words(page.body());
  assert.ok(text.includes('فروقات من شهور مسكّرة') && text.includes('من شهر تشرين الثاني 2026') && text.includes('تأمينات رجّعناها لأصحابها +3.00 ₪') && text.includes('الفرق بالصافي 0.00 ₪'), text);
  page.monthBox.value = '2026-11';
  page.monthBox.fire('change');
  await settle();
  assert.equal(page.seen.sent[1][1], '/admin/money-account?month=2026-11');
  assert.ok(page.buttons.every((button) => button.attributes['aria-pressed'] === 'false'));
  text = words(page.body());
  assert.ok(text.includes('من شهور مسكّرة، فأرقامها ما بتتغيّر') && text.includes('شهره مسكّر'));
});

test('«بيتكرر كل شهر» is sent as a yes or a no, and only an expense has it', async () => {
  const page = load([answer(), { success: true, message: 'انسجّل.', entry: entry() }, answer()]);
  await page.open();
  await page.press({ maAction: 'add', maKind: 'withdrawal' });
  assert.ok(!page.seen.popup.html.includes('name="monthly"'));
  await page.press({ maAction: 'add', maKind: 'expense' });
  assert.ok(page.seen.popup.html.includes('بيتكرر كل شهر'));
  const { form } = page.seen.popup;
  form.elements = [...Object.entries(good).map(([name, value]) => ({ name, value })), { name: 'monthly', type: 'checkbox', value: 'on', checked: true }];
  form.fire('submit', { preventDefault: () => {} });
  await settle();
  assert.equal(page.seen.sent[1][2].monthly, true);
});

const rule = (change = {}) => ({ id: 'r1', amount: 300, purpose: 'other', purposeText: 'أجار <b>', title: 'أجار <b>', payVia: 'cash', note: '', dayOfMonth: 31, nextDay: '2027-01-31', version: 3, ...change });

test('«مصاريف كل شهر»: listed with the next day, edited with its version, stopped after a yes', async () => {
  const page = load([
    answer({ rules: [rule()], entries: [entry({ auto: true })] }),
    { success: true, message: 'تعدّل.' }, answer({ rules: [rule({ version: 4 })] }),
    { status: 409, success: false, code: 'RULE_CHANGED', message: 'تغيّر من شاشة ثانية.' }, answer({ rules: [rule({ version: 5 })] }),
    { success: true, message: 'وقف.' }, answer(),
  ]);
  await page.open();
  const text = words(page.body());
  assert.ok(text.includes('يوم 31 من كل شهر · الجاي 31/1/2027 · كاش') && text.includes('−300.00 ₪') && text.includes('انكتب لحاله'), text);
  assert.ok(!page.body().includes('<b>'));
  await page.press({ maAction: 'edit-rule', maId: 'r1' });
  const { popup } = page.seen;
  assert.ok(!popup.html.includes('name="day"') && popup.html.includes('value="31"'));
  const boxes = { amount: '400', purpose: 'other', purposeText: 'أجار', payVia: '', note: '', dayOfMonth: '5' };
  for (const dayOfMonth of ['', '0', '32', 'x']) {
    await popup.save({ ...boxes, dayOfMonth });
    assert.match(popup.error.textContent, /من 1 لـ 31/);
  }
  await popup.save(boxes);
  assert.deepEqual(page.seen.sent[1], ['PUT', '/admin/money-account/rules/r1', { ...boxes, version: 3 }]);
  await page.press({ maAction: 'stop-rule', maId: 'r1' });
  assert.match(page.seen.confirmed[0], /300\.00 ₪/);
  assert.deepEqual([page.seen.sent[3][2], page.seen.alerts.at(-1)], [{ version: 4 }, 'تغيّر من شاشة ثانية.']);
  await page.press({ maAction: 'stop-rule', maId: 'r1' });
  assert.deepEqual(page.seen.sent[5], ['POST', '/admin/money-account/rules/r1/stop', { version: 5 }]);
  assert.equal(page.said(), 'وقف.');
});

test('a monthly expense changed on another screen meanwhile: what he typed stays, and saving again is over the new one', async () => {
  const refused = { status: 409, success: false, code: 'RULE_CHANGED', message: 'تغيّر من شاشة ثانية.' };
  const boxes = { amount: '400', purpose: 'other', purposeText: 'أجار', payVia: '', note: 'كتبها هلأ', dayOfMonth: '5' };
  const page = load([answer({ rules: [rule()] }), refused, answer({ rules: [rule({ version: 4, amount: 350, dayOfMonth: 7 })] }), { success: true, message: 'تعدّل.' }, answer()]);
  await page.open();
  await page.press({ maAction: 'edit-rule', maId: 'r1' });
  const { popup } = page.seen;
  await popup.save(boxes);
  assert.deepEqual([popup.closed, popup.overlay.dataset.dirty, page.seen.alerts], [false, '1', []]);
  assert.match(popup.error.textContent, /شاشة ثانية، وصار 350\.00 ₪ · أجار <b> · يوم 7 من كل شهر.*«احفظ»/);
  await popup.save(boxes);
  assert.deepEqual(page.seen.sent[3], ['PUT', '/admin/money-account/rules/r1', { ...boxes, version: 4 }]);
  assert.deepEqual([popup.closed, page.said()], [true, 'تعدّل.']);

  // Stopped right after, or the new one could not be read: said, and the text stays.
  for (const [read, said] of [[answer({ rules: [] }), /وقف من شاشة ثانية/], ['offline', /ما قدرنا نجيب آخر نسخة/]]) {
    const other = load([answer({ rules: [rule()] }), refused, read]);
    await other.open();
    await other.press({ maAction: 'edit-rule', maId: 'r1' });
    await other.seen.popup.save(boxes);
    assert.equal(other.seen.popup.closed, false);
    assert.match(other.seen.popup.error.textContent, said);
  }
  // Already stopped: there is nothing left to save it on.
  const gone = load([answer({ rules: [rule()] }), { ...refused, code: 'RULE_STOPPED', message: 'وقف من قبل.' }, answer()]);
  await gone.open();
  await gone.press({ maAction: 'edit-rule', maId: 'r1' });
  await gone.seen.popup.save(boxes);
  assert.deepEqual([gone.seen.popup.closed, gone.seen.alerts], [true, ['وقف من قبل.']]);
});

test('«افتح الشهر» is still sent when the page behind its question could not be read again', async () => {
  const page = load([shutMonth(), 'offline', { success: true, message: 'انفتح.' }, overMonth()]);
  await page.open();
  page.seen.yes = page.refresh().then(() => true);
  await page.press({ maAction: 'open-month' });
  await settle();
  assert.deepEqual(page.seen.sent[2], ['POST', '/admin/money-account/months/2026-11/open', { version: 5 }]);
  assert.equal(page.said(), 'انفتح.');
});

test('the file and the print are of the period on the screen; a refusal is said', async () => {
  const page = load([overMonth(), { status: 500, success: false, message: 'صار خلل.' }, answer({ report: { range: { key: 'all', fromDay: '', toDay: '2026-12-24' } } })]);
  await page.open();
  assert.ok(page.body().includes('href="/admin/money-account/print?from=2026-11-01&#38;to=2026-11-30"'));
  await page.press({ maAction: 'excel' });
  assert.equal(page.seen.sent[1][1], '/admin/money-account/export.xlsx?from=2026-11-01&to=2026-11-30');
  assert.deepEqual(page.seen.alerts, ['صار خلل.']);
  await page.press({ maPeriod: 'all' });
  assert.ok(page.body().includes('print?range=all"'));
});

test('the file names every line as the page does', async () => {
  const keys = ['driverCommission', 'storeCommission', 'driverSubscription', 'storeSubscription', 'commissionVat', 'subscriptionVat', 'manual', 'platform', 'credit', 'old'];
  const parts = { received: 1, vat: -1, refunds: -1, platform: -1, expense: -1, withdrawal: -1, addition: 1 };
  const full = answer({ report: { rows: keys.map((key) => ({ key, ...zero })), net: { ...answer().report.net, parts }, changed: null, carried: [] } });
  const page = load([full]);
  await page.open();
  const text = words(page.body());
  const { moneyDocument } = require('../src/services/moneyAccountFile');
  const [, net, table] = moneyDocument({ ...full, entries: [] }).parts;
  assert.equal(table.rows.length, 13);
  for (const { cells } of [...net.rows, ...table.rows]) assert.ok(text.includes(cells[0]), cells[0]);
});

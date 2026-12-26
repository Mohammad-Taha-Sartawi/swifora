// «المندوبين» in the dashboard (src/public/js/reps.js), run as it is on a
// small page: what it shows of what the server sent, what each form sends,
// and what it does with each refusal (routes/adminReps.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const { Node, openPage } = require('./pageDom');

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const REP = {
  id: 'r1', name: 'سامر <b>', governorate: 'نابلس', code: 'K7QX-M4RT-9WHD-P3VC', link: 'https://swifora.test/rep/one', linkRenewedAt: null,
  driverPercent: 30, storePercent: 20, months: 6, stoppedAt: null, createdAt: '2026-09-01T00:00:00.000Z', version: 4,
  drivers: { joined: 12, now: 11 }, stores: { joined: 3, now: 3 }, received: 650, earned: 180, paid: 120, left: 60, thisMonth: 25, due: 35,
};
const ACCOUNT = {
  linkId: 'l1', accountId: 'd1', side: 'driver', name: 'عمر <i>', publicId: '71004', deleted: false, canOpen: true, signedUpDay: '2026-09-15', since: '', by: 'code', byName: '',
  received: 40, share: 12, percents: [{ percent: 30, received: 40, share: 12 }], state: 'on', stateText: 'تابع له',
};
const PAYMENT = { id: 'p1', amount: 70, day: '2026-12-01', payVia: 'cash', note: '', at: '2026-12-01T10:00:00.000Z', byName: 'صاحب', undoneAt: null, undoneByName: '' };
const PERIOD = { fromDay: '2026-11-01', toDay: '2026-11-30', month: '2026-11' };
const DOC = { rep: REP, period: PERIOD, rows: [ACCOUNT], totals: { received: 360, earned: 98, before: 32, taken: 70, left: 60 } };

/** The page «المندوبين» open. [reply](method, url, body) answers what is not only read. */
async function open({ owner = true, rep = {}, accounts = [ACCOUNT], payments = [PAYMENT], reply = () => ({ body: { success: true, message: 'تم' } }) } = {}) {
  const state = { rep: { ...REP, ...rep }, copied: [], yes: true };
  let page;
  const openActionPopup = (title, html) => {
    const overlay = new Node();
    overlay.className = 'modal-overlay show';
    const content = new Node();
    content.innerHTML = html;
    overlay.append(content);
    page.document.body.append(overlay);
    state.popup = { title, content, overlay, close() { state.popup = null; overlay.remove(); } };
    return state.popup;
  };
  page = openPage({
    files: ['reps.js'],
    ids: ['repsPage', 'repsMessage', 'repsBody', 'repsAdd'],
    answers: (url, init) => {
      if (init.method) return reply(init.method, url, JSON.parse(init.body));
      if (url === '/admin/reps') return { body: { success: true, totals: { joined: 23, due: 85, thisMonth: 25, paid: 240 }, reps: [state.rep], governorates: ['نابلس', 'جنين'], maxMonths: 60 } };
      if (url === '/admin/reps/r1') return { body: { success: true, rep: state.rep, terms: [], accounts, payments } };
      if (url.endsWith('/invoices')) return { body: { success: true, invoices: [] } };
      if (url.includes('/invoices/')) return { body: { success: true, invoice: { ...DOC, id: 'i7', number: 7, issuedAt: 'T', byName: '' }, totalsNow: null } };
      if (url.includes('/statement')) return { body: { success: true, ...DOC } };
      return { body: { success: true, accounts: [{ side: 'driver', accountId: 'd9', name: 'يزن', publicId: '71009', area: '', signedUpDay: '2026-12-01' }] } };
    },
    globals: {
      escapeHtml, openActionPopup,
      adminAccount: { isOwner: owner },
      adminSelect: { refresh() {} },
      adminConfirm: async (text) => { page.said.push(text); return state.yes; },
      navigator: { clipboard: { writeText: async (text) => { state.copied.push(text); } } },
      crypto: { randomUUID: () => 'press-0001' },
      shekels: (value) => `${Number(value).toFixed(2)} ₪`,
      formatDisplayDate: (value) => String(value).slice(0, 10).split('-').reverse().join('/'),
      formatDisplayDateTime: (value) => `[${value}]`,
      accountChip: (text, tone) => `<b data-tone="${tone}">${escapeHtml(text)}</b>`,
      quickAccountLink: (kind, id, name) => `<button data-open-account="${kind}:${id}">${escapeHtml(name)}</button>`,
      PALESTINE_TIME_ZONE: 'Asia/Hebron',
      PAY_VIA_LABELS: { cash: 'كاش' },
      PAY_NOTE_MAX: 300,
      setTimeout: (run, ms) => (ms > 1000 ? 0 : setTimeout(run, ms)),
    },
  });
  page.elements.repsPage.className = 'active-page';
  // The owner's button is in views/admin/partials/reps.ejs.
  page.elements.repsPage.innerHTML = '<button type="button" data-rep-do="add"></button>';
  page.elements.repsAdd.hidden = true;
  await page.open('reps');
  const press = async (action, root = page.document.body) => {
    const button = root.querySelectorAll(`[data-rep-do="${action}"]`).at(-1);
    assert.ok(button, `no button ${action}`);
    await page.document.fire('click', { target: button });
    await page.settle();
  };
  /** Types [values] in the open form and saves. */
  const save = async (values, form = state.popup.content.querySelector('form')) => {
    for (const [name, value] of Object.entries(values)) form.elements[name].value = value;
    form.isConnected = true;
    await form.fire('submit');
    await page.settle();
    return form.querySelector('.form-error').textContent;
  };
  return {
    page, press, save, state,
    body: () => page.elements.repsBody,
    said: () => page.elements.repsMessage.textContent,
    sent: () => page.asked.filter((one) => one.method !== 'GET'),
    actions: (root) => root.querySelectorAll('[data-rep-do]').map((node) => node.dataset.repDo),
  };
}

const ADD = { name: 'ليث', governorate: 'جنين', driverPercent: '30', storePercent: '20', months: '6' };

test('the list: the three sums, each rep with his figures and his code, escaped', async () => {
  const { body, actions } = await open();
  const text = body().textContent;
  for (const words of ['سجّلوا عن طريقهم23', 'هالشهر لحد هلأ25.00', 'إلهم للدفع من الشهور اللي خلصت85.00', 'دفعنالهم من البداية240.00', 'سامر <b>', 'نابلس · 30% من السائق · 20% من المتجر · لمدة 6 شهور', 'سائقين12', 'متاجر3', 'هالشهر لحد هلأ25.00', 'إله للدفع35.00', 'K7QX-M4RT-9WHD-P3VC']) assert.ok(text.includes(words), words);
  assert.deepEqual(actions(body()), ['pay', 'open', 'invoice', 'copy-link', 'edit', 'stop']);
});

test('staff look, copy the link and open the invoice; nothing that changes', async () => {
  const { page, body, actions, press } = await open({ owner: false });
  assert.deepEqual(actions(body()), ['open', 'invoice', 'copy-link']);
  await press('open');
  assert.deepEqual(actions(page.document.getElementById('repWindow')), ['copy-link']);
  await press('invoice');
  assert.deepEqual(actions(page.document.getElementById('repInvoice')), ['excel', 'period']);
});

test('one who took more than his says so, and a stopped one is started again', async () => {
  const { body, actions } = await open({ rep: { due: -15, stoppedAt: '2026-12-20T00:00:00.000Z' } });
  assert.ok(body().textContent.includes('أخد زيادة15.00') && body().textContent.includes('موقوف'));
  assert.ok(actions(body()).includes('start') && !actions(body()).includes('stop'));
});

test('adding: what is empty is asked for, the same name asks first, and the list is read again', async () => {
  const world = await open({ reply: (method, url, body) => (body.sameName ? { body: { success: true, id: 'r2', message: 'انضاف ليث.' } } : { status: 409, body: { success: false, code: 'REP_EXISTS', message: 'في مندوب بهالاسم.' } }) });
  const { page, press, save, sent, said } = world;
  await press('add');
  const form = page.elements.repsAdd.querySelector('form');
  assert.equal(await save({ ...ADD, months: '' }, form), 'عبّي كل الخانات.');
  assert.deepEqual(sent(), []);
  await save(ADD, form);
  assert.ok(page.said[0].includes('في مندوب بهالاسم.'));
  assert.deepEqual(sent().map(({ url, body }) => [url, body]), [['/admin/reps', ADD], ['/admin/reps', { ...ADD, sameName: true }]]);
  assert.equal(page.elements.repsAdd.hidden, true);
  assert.equal(said(), 'انضاف ليث.');
  // Its own live notice reads the list again, and does not take the words away.
  await page.context.window.refreshReps();
  assert.equal(said(), 'انضاف ليث.');
});

test('a refused rep keeps what was typed and says why', async () => {
  const { page, press, save } = await open({ reply: () => ({ status: 400, body: { success: false, code: 'INVALID_PERCENT', message: 'النسبة من 0 لـ 100.' } }) });
  await press('add');
  const form = page.elements.repsAdd.querySelector('form');
  assert.equal(await save({ ...ADD, driverPercent: '300' }, form), 'النسبة من 0 لـ 100.');
  assert.equal(form.elements.driverPercent.value, '300');
});

test('editing sends the version it read; changed on another screen, he is told what it is now', async () => {
  let refuse = true;
  const world = await open({ reply: () => (refuse ? { status: 409, body: { success: false, code: 'REP_CHANGED', message: 'تغيّر' } } : { body: { success: true, message: 'تعدّل.' } }) });
  await world.press('edit');
  world.state.rep = { ...REP, version: 5, driverPercent: 25 };
  assert.match(await world.save({ ...ADD, driverPercent: '35' }), /تغيّر من شاشة ثانية.*25% من السائق/);
  refuse = false;
  await world.save({});
  assert.deepEqual(world.sent().map(({ method, body }) => [method, body.version, body.driverPercent]), [['PUT', 4, '35'], ['PUT', 5, '35']]);
  assert.equal(world.state.popup, null);
});

test('stopping asks first, and «لا» sends nothing', async () => {
  const { press, sent, state } = await open();
  state.yes = false;
  await press('stop');
  assert.deepEqual(sent(), []);
  state.yes = true;
  await press('stop');
  assert.deepEqual(sent().map(({ url, body }) => [url, body]), [['/admin/reps/r1/stop', { version: 4 }]]);
});

test('«دفعتله»: the day as the server knows it, and never more than the months that are over', async () => {
  const { press, save, sent, state } = await open({
    reply: (method, url, body) => (Number(body.amount) > 35 ? { status: 409, body: { success: false, code: 'MORE_THAN_DUE', left: 30, message: 'ربح هالشهر بيندفع بعد ما يخلص.' } } : { body: { success: true, left: 0, message: 'انسجّل.' } }),
  });
  await press('pay');
  const said = () => state.popup.content.querySelector('[data-left-now]').textContent;
  assert.match(said(), /إله للدفع من الشهور اللي خلصت 35\.00/);
  assert.match(state.popup.content.textContent, /ربحه بهالشهر لحد هلأ 25\.00/);
  assert.equal(await save({ amount: '', day: '1/12/2026' }), 'اكتب المبلغ.');
  assert.match(await save({ amount: '1.500', day: '1/12/2026' }), /بدون فاصلة للألوف/);
  assert.match(await save({ amount: '100', day: 'مبارح' }), /يوم\/شهر\/سنة/);
  assert.deepEqual(sent(), []);
  assert.equal(await save({ amount: '60', day: '1/12/2026' }), 'ربح هالشهر بيندفع بعد ما يخلص.');
  assert.match(said(), /30\.00/);
  await save({ amount: '30', day: '1/12/2026' });
  const last = sent().at(-1);
  assert.equal(last.url, '/admin/reps/r1/payments');
  assert.deepEqual([last.body.day, last.body.left, last.body.confirmMore, last.body.requestId], ['2026-12-01', 30, undefined, 'press-0001']);
});

test('«دفعتله» with nothing of a month that is over: said, and no window', async () => {
  for (const [due, words] of [[0, /ما في إشي يندفع/], [-15, /أخد زيادة 15\.00/]]) {
    const { press, state, page } = await open({ rep: { due } }); // eslint-disable-line no-await-in-loop
    await press('pay'); // eslint-disable-line no-await-in-loop
    assert.ok(!state.popup);
    assert.match(page.said.at(-1), words);
    assert.match(page.said.at(-1), /25\.00 ₪، وبيندفع بعد ما يخلص الشهر/);
  }
});

test('«مين جاب»: who left, where to and why; undoing and removing ask and send', async () => {
  const gone = { ...ACCOUNT, linkId: 'l2', name: 'سعيد', canOpen: false, state: 'left', stateText: 'بطل تابع له', leftDay: '2026-11-14', leftTo: 'الخليل', leftWhy: 'governorate', leftReason: 'نقل سكنه', leftByName: '' };
  const { page, press, save, sent } = await open({ accounts: [ACCOUNT, gone], payments: [PAYMENT, { ...PAYMENT, id: 'p2', undoneAt: 'T', undoneByName: 'صاحب' }] });
  await press('open');
  const box = page.document.getElementById('repWindow');
  assert.ok(box.classList.contains('show'));
  const text = box.textContent;
  for (const words of ['المندوب سامر <b>', 'عمر <i>', 'غيّر محافظته للخليل يوم 14/11/2026، محسوب لحد هاليوم بس', 'نقل سكنه']) assert.ok(text.includes(words), words);
  assert.deepEqual(box.querySelectorAll('[data-open-account]').map((node) => node.dataset.openAccount), ['driver:d1'], 'only what he may open is a link');
  assert.equal(box.querySelectorAll('[data-rep-do="undo-payment"]').length, 1, 'an undone payment is not undone twice');
  assert.equal(box.querySelectorAll('[data-rep-do="remove-account"]').length, 1);
  await press('undo-payment', box);
  await press('remove-account', box);
  assert.equal(await save({ reason: 'x' }), 'اكتب السبب.');
  await save({ reason: 'انضاف بالغلط' });
  assert.deepEqual(sent().map(({ url, body }) => [url, body]), [['/admin/reps/r1/payments/p1/undo', {}], ['/admin/reps/r1/accounts/l1/remove', { reason: 'انضاف بالغلط' }]]);
});

test('the link is copied, and a new one is made only after a yes', async () => {
  const { press, sent, state, page } = await open();
  await press('copy-link');
  assert.deepEqual(state.copied, [REP.link]);
  await press('open');
  state.yes = false;
  await press('renew-link');
  assert.deepEqual(sent(), []);
  assert.ok(page.said[0].includes('القديم بيبطّل'));
});

test('the invoice: its figures, a number once, and an old one of the same period is offered', async () => {
  const { page, press, sent, state } = await open({ reply: () => ({ status: 409, body: { success: false, code: 'INVOICE_EXISTS', invoiceId: 'i7', number: 7, message: 'في فاتورة رقم 7.' } }) });
  await press('invoice');
  const box = page.document.getElementById('repInvoice');
  for (const words of ['فاتورة المندوب سامر <b>', 'عن شهر 11/2026', 'إله عن هالشهر98.00', 'باقي من قبل32.00', 'أخد خلال الشهر70.00', 'باقي إله60.00', 'لسا بدون رقم']) assert.ok(box.textContent.includes(words), words);
  let asked = 0;
  page.context.adminConfirm = async () => { asked += 1; return asked === 1; };
  await press('issue', box);
  assert.deepEqual(sent().map(({ url, body }) => [url, body]), [['/admin/reps/r1/invoices', { month: '2026-11', requestId: 'press-0001' }]]);
  assert.ok(box.textContent.includes('فاتورة رقم 7'), 'the one there is opens');
  assert.equal(state.popup, undefined);
});

test('an invoice just issued stays on a slow connection, whatever is read again meanwhile', async () => {
  const world = await open({ reply: () => ({ body: { success: true, invoice: { id: 'i7', number: 7 }, message: 'طلعت.' } }) });
  const { page, press } = world;
  await press('invoice');
  const box = page.document.getElementById('repInvoice');
  const real = page.context.adminFetch;
  const held = [];
  // The invoice itself is slow to come; the live event of it arrives before.
  page.context.adminFetch = async (url, init) => {
    if (url.endsWith('/invoices/i7')) await new Promise((go) => { held.push(go); });
    return real(url, init);
  };
  const pressed = press('issue', box);
  await page.settle();
  await page.settle();
  assert.equal(held.length, 1);
  page.context.window.repsLive(new Set(['reps']));
  await page.settle();
  for (let turn = 0; turn < 4; turn += 1) {
    held.splice(0).forEach((go) => go());
    await page.settle(); // eslint-disable-line no-await-in-loop
  }
  await pressed;
  assert.ok(box.textContent.includes('فاتورة رقم 7') && !box.textContent.includes('لسا بدون رقم'), box.textContent);
});

test('a month not over says until when, and more taken than his is never a minus', async () => {
  const { page, press } = await open();
  const real = page.context.adminFetch;
  const totals = { received: 0, earned: 0, before: -30, taken: 5, left: -35 };
  const period = { fromDay: '2026-12-01', toDay: '2026-12-26', month: '2026-12' };
  const old = { id: 'i7', number: 7, period, totals, issuedAt: 'T', byName: '' };
  page.context.adminFetch = async (url, init) => {
    const body = url.endsWith('/invoices') ? { success: true, invoices: [old] }
      : url.includes('/invoices/') ? { success: true, invoice: { ...DOC, ...old }, totalsNow: { earned: 1, left: -34 } } : { success: true, ...DOC, period, totals };
    return init?.method ? real(url, init) : { ok: true, status: 200, json: async () => body };
  };
  await press('invoice');
  const box = page.document.getElementById('repInvoice');
  assert.equal(box.textContent.split('عن شهر 12/2026 لحد 26/12/2026').length, 3, 'its heading and in the list');
  await press('open-invoice', box);
  const text = box.textContent;
  for (const words of ['أخد زيادة من قبل30.00', 'أخد زيادة35.00', 'أخد زيادة 35.00', 'وأخد زيادة 34.00']) assert.ok(text.includes(words), words);
  assert.doesNotMatch(text, /[−-]\d/);
});

test('one deleted says since when, and one elsewhere is not told where', async () => {
  const deleted = { ...ACCOUNT, deleted: true, canOpen: false, state: 'deleted', stateText: 'محذوف', deletedDay: '2026-12-20' };
  const elsewhere = { ...ACCOUNT, linkId: 'l2', state: 'left', stateText: 'بطل تابع له', name: 'حساب من محافظة ثانية', leftWhy: 'governorate', leftTo: '', leftDay: '2026-12-21', canOpen: false };
  const { page, press } = await open({ accounts: [deleted, elsewhere] });
  await press('open');
  const box = page.document.getElementById('repWindow');
  assert.match(box.textContent, /محذوف\s*من يوم 20\/12\/2026/);
  assert.doesNotMatch(box.textContent, /حسابه محذوف/);
  assert.match(box.textContent, /غيّر محافظته يوم 21\/12\/2026/);
  assert.equal(box.querySelector('[data-rep-do="remove-account"]'), null);
});

test('giving an account says until when he takes from it, that it was his, and that its months are over', async () => {
  const { page, press, state } = await open();
  const found = [
    { side: 'driver', accountId: 'd9', name: 'يزن', publicId: '', signedUpDay: '2026-12-01', monthsUntil: '2027-06-25', monthsOver: false, wasHis: true },
    { side: 'driver', accountId: 'd8', name: 'رامي', publicId: '', signedUpDay: '2026-01-01', monthsUntil: '2026-08-01', monthsOver: true, wasHis: false },
  ];
  const real = page.context.adminFetch;
  page.context.adminFetch = async (url, init) => (url.includes('/candidates') ? { ok: true, status: 200, json: async () => ({ success: true, accounts: found }) } : real(url, init));
  await press('open');
  // The form is on the page before it is searched.
  Object.defineProperty(Node.prototype, 'isConnected', { value: true, configurable: true, writable: true });
  await press('add-account');
  const list = state.popup.content;
  assert.match(list.textContent, /كان تابع إله من قبل، فبتكمّل نفس شهوره: بياخد منه لحد 25\/06\/2027/);
  assert.match(list.textContent, /شهوره عليه خلصت يوم 01\/08\/2026، فما بياخد منه إشي/);
  state.yes = false;
  await list.querySelectorAll('[data-add-account]')[1].fire('click');
  assert.match(page.said.at(-1), /شهوره عليه خلصت يوم 01\/08\/2026/);
});

test('the server is away: it says so and reads again on a press', async () => {
  const world = await open();
  const real = world.page.context.adminFetch;
  world.page.context.adminFetch = async () => { throw new TypeError('offline'); };
  await world.page.open('reps');
  assert.match(world.body().textContent, /ما في اتصال/);
  world.page.context.adminFetch = real;
  await world.press('retry');
  assert.ok(world.body().textContent.includes('سامر'));
});

test('a join request: whose code, and why it would not be linked', async () => {
  const { page } = await open();
  const { requestRepHtml } = page.context.window;
  assert.equal(requestRepHtml(null), '');
  const text = requestRepHtml({ id: 'r1', name: '<i>', governorate: 'نابلس', problem: 'الطلب من جنين.' });
  assert.ok(text.includes('&#60;i&#62;') && text.includes('ما بينربط فيه: الطلب من جنين.'));
  // Had an account that was deleted: said beside the code, and without one.
  const before = { role: 'provider', governorate: 'جنين', day: '2026-12-20' };
  for (const rep of [null, { id: 'r1', name: 'سامر', governorate: 'نابلس', problem: '' }]) {
    assert.ok(requestRepHtml(rep, before).includes('كان عنده حساب من قبل بمحافظة جنين، وانحذف يوم 20/12/2026'));
  }
});

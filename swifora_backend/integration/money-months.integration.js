// «حساب المصاري», its second part, over the dashboard's own routes on a real
// in-memory MongoDB: the expenses that write themselves every month, the
// months the owner closes and what changes in them later, and the file for the
// accountant.
const { after, before, beforeEach, mock, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const { sheetRows, unzip } = require('./xlsxReader');
const CommissionAction = require('../src/models/CommissionAction');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionSetting = require('../src/models/CommissionSetting');
const CustomerRefund = require('../src/models/CustomerRefund');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const MoneyClosing = require('../src/models/MoneyClosing');
const MoneyEntry = require('../src/models/MoneyEntry');
const MoneyMonths = require('../src/models/MoneyMonths');
const MoneyRule = require('../src/models/MoneyRule');
const StaffActivity = require('../src/models/StaffActivity');
const User = require('../src/models/User');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { describeActivity } = require('../src/services/activitySentence');
const { insuranceSettings, setInsuranceSettings } = require('../src/services/insurance');
const { writeDueEntries } = require('../src/services/moneyRules');

const URL_BASE = '/admin/money-account';
const REASON = 'صار فيه مشكلة من عنا';
const cents = (value) => Math.round((Number(value) || 0) * 100);

before(async () => {
  await h.start('swifora_money_months');
  await Promise.all([CommissionPayment, CustomerRefund, InsuranceEntry, MoneyEntry, MoneyRule].map((Model) => Model.createIndexes()));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  for (const [base, file] of Object.entries({ commissions: 'adminCommissions', 'payment-confirmation': 'adminPaymentConfirmation', 'money-account': 'adminMoneyAccount' })) {
    h.world.app.use(`/admin/${base}`, ...gate, require(`../src/routes/${file}`));
  }
});
beforeEach(async () => {
  await h.reset();
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 5, vatPercent: 16, subscriptionAmount: 149 });
  await setInsuranceSettings({ enabled: true, fee: 1 });
  await insuranceSettings({ fresh: true });
});
after(async () => { await h.settle(); await h.stop(); });

// Years ahead: the dashboard's session reads the real clock too, so a day
// that has passed would sign the owner out.
/** The clock at [iso] from here on, and the owner signed in at that time. */
function clock(t) {
  t.after(() => mock.timers.reset());
  return async (iso) => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['Date'], now: new Date(iso) });
    return h.dashboard();
  };
}

const read = async (owner, query = 'range=month') => (await owner.get(`${URL_BASE}?${query}`).expect(200)).body;
const post = (owner, url, body) => owner.post(`${URL_BASE}${url}`, body);
const expense = (change = {}) => ({ kind: 'expense', amount: 300, purpose: 'salaries', note: 'سامر', payVia: 'cash', ...change });
const autoDays = async () => (await MoneyEntry.find({ ruleId: { $ne: null } }).sort({ day: 1 }).lean()).map(({ day, amount }) => [day, amount]);

async function taken(customer, driver) {
  await User.updateOne({ _id: driver.id }, { $set: { isAvailable: true, blockedUntil: null } });
  const { _id } = await h.order(customer, { createdAt: new Date() });
  const sent = await driver.post('/api/offers', { orderId: String(_id), price: 20, estimatedTime: 15 });
  assert.equal(sent.status, 201, sent.text);
  const [offer] = (await customer.get(`/api/offers/order/${_id}`).expect(200)).body;
  await customer.post(`/api/offers/${offer._id}/accept`).expect(200);
  return _id;
}
async function completed(owner, customer, driver) {
  await owner.post(`/admin/orders/${await taken(customer, driver)}/complete`, { reason: REASON }).expect(200);
}
const payAll = (owner, driver) => owner.put(`/admin/commissions/pay/${driver.id}`, { payVia: 'cash' }).expect(200);

async function close(owner, month) {
  const { report } = await read(owner, `month=${month}`);
  return post(owner, `/months/${month}/close`, { check: report.month.check });
}

/** What adds up over the months, in agorot. */
function figures({ report: { squares, net, rows, totals } }) {
  const { wallets, ...moved } = squares;
  const all = { ...moved, ...Object.fromEntries(Object.entries(net.parts).map(([key, value]) => [`part ${key}`, value])), net: net.total, owner: net.owner, partner: net.partner };
  [...rows, ...totals].forEach(({ key, charged, received }) => { all[`${key} charged`] = charged; all[`${key} received`] = received; });
  return Object.fromEntries(Object.entries(all).map(([key, value]) => [key, cents(value)]).filter(([, value]) => value !== 0));
}
/** The months of the page together are «من البداية». */
async function addsUp(owner, moment) {
  const all = await read(owner, 'range=all');
  const sum = {};
  for (const { month } of all.months) {
    Object.entries(figures(await read(owner, `month=${month}`))).forEach(([key, value]) => { sum[key] = (sum[key] || 0) + value; });
  }
  assert.deepEqual(Object.fromEntries(Object.entries(sum).filter(([, value]) => value !== 0)), figures(all), moment);
  const paid = (await CommissionPayment.find().lean()).reduce((total, row) => total + cents(row.amount), 0);
  assert.equal(cents(all.report.squares.received), paid, `${moment}: what was paid`);
  return all;
}

test('a monthly expense: written once each month on its day, the 31st on the last day of a shorter one', async (t) => {
  const at = clock(t);
  let owner = await at('2035-01-31T10:00:00Z');
  const body = expense({ day: '2035-01-31', monthly: true, requestId: 'press-monthly-1' });
  const presses = await Promise.all([1, 2].map(() => post(owner, '/entries', body)));
  assert.deepEqual(presses.map((res) => res.status).sort(), [200, 409]);
  assert.match(presses.find((res) => res.status === 200).body.message, /كل شهر\. المرة الجاية 28\/02\/2035/);
  assert.equal(await MoneyRule.countDocuments(), 1, 'one press, one rule');
  await writeDueEntries();
  assert.equal(await MoneyEntry.countDocuments(), 1, 'January has its own');
  let now = await read(owner);
  assert.deepEqual(now.rules.map(({ title, dayOfMonth, nextDay }) => [title, dayOfMonth, nextDay]), [['رواتب', 31, '2035-02-28']]);

  // The day comes: two server processes at once, and again after.
  owner = await at('2035-02-27T21:59:00Z');
  await writeDueEntries();
  assert.deepEqual(await autoDays(), [], '23:59 in Palestine is still the 27th');
  owner = await at('2035-02-27T22:01:00Z');
  await Promise.all([1, 2, 3].map(() => writeDueEntries()));
  await writeDueEntries();
  assert.deepEqual(await autoDays(), [['2035-02-28', 300]]);
  now = await read(owner);
  assert.deepEqual(now.entries.map(({ auto, title, note, payVia, day }) => [auto, title, note, payVia, day]), [[true, 'رواتب', 'سامر', 'cash', '2035-02-28']]);
  assert.equal(now.rules[0].nextDay, '2035-03-31');

  // The server was off for two of its days: written later, on their own days.
  owner = await at('2035-05-02T10:00:00Z');
  await writeDueEntries();
  assert.deepEqual((await autoDays()).map(([day]) => day), ['2035-02-28', '2035-03-31', '2035-04-30']);

  // Each lives alone: one edited to another month, one cancelled, none written again.
  const [february, march] = await MoneyEntry.find({ ruleId: { $ne: null } }).sort({ day: 1 }).lean();
  await owner.put(`${URL_BASE}/entries/${february._id}`, { ...expense(), amount: 250, day: '2035-03-02', version: 1 }).expect(200);
  await post(owner, `/entries/${march._id}/cancel`, { version: 1 }).expect(200);
  await writeDueEntries();
  assert.deepEqual(await autoDays(), [['2035-03-02', 250], ['2035-03-31', 300], ['2035-04-30', 300]]);
  assert.equal((await MoneyRule.findOne().lean()).amount, 300);
});

test('a change of a monthly expense counts from the next one, and a stopped one writes no more', async (t) => {
  const at = clock(t);
  let owner = await at('2035-01-05T10:00:00Z');
  await post(owner, '/entries', expense({ day: '2035-01-05', monthly: true })).expect(200);
  // Off on the 5th of February: what was due before the change is as it was.
  owner = await at('2035-02-06T10:00:00Z');
  let [rule] = (await read(owner)).rules;
  const change = { ...expense(), amount: 400, dayOfMonth: '20', version: rule.version };
  for (const wrong of [{ dayOfMonth: '32' }, { dayOfMonth: '0' }, { dayOfMonth: '' }, { amount: 0 }, { purpose: 'x' }]) {
    assert.equal((await owner.put(`${URL_BASE}/rules/${rule.id}`, { ...change, ...wrong })).status, 400, JSON.stringify(wrong));
  }
  const both = await Promise.all([1, 2].map(() => owner.put(`${URL_BASE}/rules/${rule.id}`, change)));
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409], 'the later screen is told');
  assert.deepEqual(await autoDays(), [['2035-02-05', 300]]);
  [rule] = (await read(owner)).rules;
  assert.deepEqual([rule.amount, rule.dayOfMonth, rule.nextDay], [400, 20, '2035-03-20']);

  owner = await at('2035-03-25T10:00:00Z');
  const stopped = await post(owner, `/rules/${rule.id}/stop`, { version: rule.version });
  assert.equal(stopped.status, 200, stopped.text);
  assert.deepEqual(await autoDays(), [['2035-02-05', 300], ['2035-03-20', 400]], 'March was due before it stopped');
  assert.equal((await post(owner, `/rules/${rule.id}/stop`, { version: rule.version })).body.code, 'RULE_STOPPED');
  owner = await at('2035-06-01T10:00:00Z');
  await writeDueEntries();
  assert.equal((await autoDays()).length, 2);
  assert.deepEqual((await read(owner)).rules, []);
});

test('nothing for the months before the rule was made; only an expense repeats', async (t) => {
  const at = clock(t);
  const owner = await at('2035-03-20T10:00:00Z');
  const { message } = (await post(owner, '/entries', expense({ day: '2035-01-10', monthly: true })).expect(200)).body;
  assert.match(message, /وانكتب لحاله يوم 10\/03\/2035\. المرة الجاية 10\/04\/2035/);
  assert.deepEqual(await autoDays(), [['2035-03-10', 300]], 'not February');
  await post(owner, '/entries', { kind: 'withdrawal', amount: 5, purposeText: 'سلفة', monthly: true }).expect(200);
  assert.equal(await MoneyRule.countDocuments(), 1);
  // The answer was lost before the rule was made: the second press makes it.
  await post(owner, '/entries', expense({ day: '2035-03-20', requestId: 'press-cut-off-1' })).expect(200);
  const again = await post(owner, '/entries', expense({ day: '2035-03-20', requestId: 'press-cut-off-1', monthly: true }));
  assert.equal(again.body.code, 'ALREADY_RECORDED');
  assert.equal(await MoneyRule.countDocuments(), 2);
  assert.match(again.body.message, /انسجّل من قبل.*وبيتكرر كل شهر/);
});

test('saved to repeat and the answer lost, then the tick taken off: he is told it repeats, and where to stop it', async (t) => {
  const at = clock(t);
  const owner = await at('2035-03-20T10:00:00Z');
  const body = expense({ day: '2035-03-20', requestId: 'press-lost-answer-1' });
  await post(owner, '/entries', { ...body, monthly: true }).expect(200);
  for (const [change, code] of [[{}, 'ALREADY_RECORDED'], [{ amount: 5 }, 'RECORDED_DIFFERENT']]) {
    const res = await post(owner, '/entries', { ...body, ...change, monthly: false });
    assert.deepEqual([res.status, res.body.code], [409, code]);
    assert.match(res.body.message, /وبيتكرر كل شهر.*وقّفه من «مصاريف كل شهر»/);
  }
  const [rule] = (await read(owner)).rules;
  await post(owner, `/rules/${rule.id}/stop`, { version: rule.version }).expect(200);
  const stopped = await post(owner, '/entries', body);
  assert.equal(stopped.body.code, 'ALREADY_RECORDED');
  assert.doesNotMatch(stopped.body.message, /بيتكرر/);
});

test('a closed month: an order cancelled and a payment undone after it are counted once, in the first open month', async (t) => {
  const at = clock(t);
  let owner = await at('2035-01-10T10:00:00Z');
  const [customer, driver, other] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const first = await taken(customer, driver);
  await completed(owner, customer, other);
  await payAll(owner, driver);
  await payAll(owner, other);
  await post(owner, '/entries', expense({ amount: 3, day: '2035-01-10', monthly: true })).expect(200);
  const { entry } = (await post(owner, '/entries', { kind: 'addition', amount: 20, purposeText: 'رأس مال', day: '2035-01-10' }).expect(200)).body;
  await owner.put(`${URL_BASE}/share`, { percent: 60, fromDay: '2035-01-10', version: 0 }).expect(200);
  assert.equal((await close(owner, '2035-01')).body.code, 'MONTH_NOT_OVER');

  owner = await at('2035-02-03T10:00:00Z');
  const open = await read(owner, 'range=lastMonth');
  assert.deepEqual([open.report.month.key, open.report.month.canClose, open.report.month.closeFirst], ['2035-01', true, '']);
  assert.equal((await post(owner, '/months/2035-01/close', { check: 'old' })).body.code, 'FIGURES_CHANGED');
  const twice = await Promise.all([1, 2].map(() => post(owner, '/months/2035-01/close', { check: open.report.month.check })));
  assert.deepEqual(twice.map((res) => res.status).sort(), [200, 409], 'closed once');
  assert.equal(await MoneyClosing.countDocuments(), 1);
  const kept = await read(owner, 'range=lastMonth');
  assert.deepEqual(figures(kept), figures(open));
  assert.deepEqual([kept.report.rows, kept.report.totals], [open.report.rows, open.report.totals], 'what was owed then too');
  assert.ok(kept.report.month.closed.at && kept.entries.every((row) => row.locked));

  // Its entries, and a percent inside it, do not change.
  const refused = [
    post(owner, '/entries', expense({ day: '2035-01-31' })),
    owner.put(`${URL_BASE}/entries/${entry.id}`, { amount: 5, purposeText: 'رأس مال', day: '2035-02-01', version: entry.version }),
    post(owner, `/entries/${entry.id}/cancel`, { version: entry.version }),
    owner.put(`${URL_BASE}/share`, { percent: 10, fromDay: '2035-01-31', version: 1 }),
  ];
  for (const res of await Promise.all(refused)) assert.deepEqual([res.status, res.body.code], [409, 'MONTH_CLOSED'], res.text);
  const { entry: later } = (await post(owner, '/entries', { kind: 'addition', amount: 1, purposeText: 'تجربة', day: '2035-02-01' }).expect(200)).body;
  const moved = await owner.put(`${URL_BASE}/entries/${later.id}`, { amount: 1, purposeText: 'تجربة', day: '2035-01-31', version: later.version });
  assert.equal(moved.body.code, 'MONTH_CLOSED', 'nor moved into it');

  // The paid order is cancelled, and the other's payment is undone.
  await owner.post(`/admin/orders/${first}/cancel`, { reason: REASON }).expect(200);
  let now = await read(owner, 'range=lastMonth');
  assert.deepEqual(figures(now), figures(kept));
  const { charged, received } = now.report.changed.rows.find(({ key }) => key === 'driverCommission');
  // Paid in whole shekels: 5 of his 5.80, the VAT with it.
  assert.deepEqual([charged, received], [-5, -4.31]);
  assert.deepEqual(now.report.changed.countedIn.map(({ month }) => month), ['2035-02']);
  const pay = await CommissionAction.findOne({ driverId: other.id, type: 'payment' }).lean();
  await owner.post(`/admin/commissions/undo/${pay._id}`).expect(200);
  now = await read(owner, 'range=lastMonth');
  assert.deepEqual(figures(now), figures(kept));
  const february = await read(owner);
  assert.deepEqual(february.report.carried.map(({ month, net }) => [month, net]), [['2035-01', now.report.changed.net]]);
  assert.equal(february.report.squares.received, -cents(pay.amount) / 100);
  await addsUp(owner, 'one closed');

  // February takes the difference with it, and a new one goes to March.
  owner = await at('2035-03-04T10:00:00Z');
  await writeDueEntries();
  assert.equal((await close(owner, '2035-02')).status, 200);
  const shut = figures(await read(owner, 'month=2035-02'));
  assert.equal(shut.received, -cents(pay.amount));
  await payAll(owner, other);
  await CustomerRefund.collection.insertOne({ customerId: customer.id, amount: 7, at: new Date('2035-02-10T10:00:00Z'), cancelledAt: null });
  assert.deepEqual(figures(await read(owner, 'month=2035-02')), shut);
  const march = await read(owner);
  assert.equal(march.report.net.parts.refunds, -7);
  assert.deepEqual(march.report.carried.map(({ month }) => month), ['2035-02']);
  await addsUp(owner, 'two closed');

  // Only the last can be opened, and everything goes back into it.
  const { monthsVersion } = march;
  assert.equal((await post(owner, '/months/2035-01/open', { version: monthsVersion })).body.code, 'NOT_LAST');
  assert.equal((await post(owner, '/months/2035-02/open', { version: monthsVersion - 1 })).body.code, 'MONTHS_CHANGED');
  await post(owner, '/months/2035-02/open', { version: monthsVersion }).expect(200);
  const reopened = await read(owner, 'month=2035-02');
  assert.deepEqual([reopened.report.month.closed, reopened.report.net.parts.refunds], [null, -7]);
  assert.deepEqual((await read(owner)).report.carried, []);
  await addsUp(owner, 'opened');
  await post(owner, `/entries/${later.id}/cancel`, { version: later.version }).expect(200);
  assert.equal((await close(owner, '2035-02')).status, 200, 'and closed again');
  await addsUp(owner, 'closed again');
});

test('entries that change while the month is closing: it is not closed on a list its figures are not of', async (t) => {
  const at = clock(t);
  let owner = await at('2035-01-10T10:00:00Z');
  const addition = (amount) => ({ kind: 'addition', amount, purposeText: 'رأس مال', day: '2035-01-10' });
  await post(owner, '/entries', addition(100)).expect(200);
  const { entry } = (await post(owner, '/entries', addition(7)).expect(200)).body;
  owner = await at('2035-02-03T10:00:00Z');
  const seen = (await read(owner, 'month=2035-01')).report.month.check;

  // The second screen's changes land after the figures were read, right before the list is.
  const { find } = MoneyEntry;
  let meanwhile = async () => {
    await post(owner, `/entries/${entry.id}/cancel`, { version: entry.version }).expect(200);
    await post(owner, '/entries', { kind: 'withdrawal', amount: 9, purposeText: 'سلفة', day: '2035-01-07' }).expect(200);
  };
  const mocked = t.mock.method(MoneyEntry, 'find', function wrapped(filter, ...rest) {
    const query = find.call(this, filter, ...rest);
    if (!filter?.day || !meanwhile) return query;
    const change = meanwhile;
    meanwhile = null;
    const { lean } = query;
    query.lean = async () => { await change(); return lean.call(query); };
    return query;
  });
  const res = await post(owner, '/months/2035-01/close', { check: seen });
  mocked.mock.restore();
  assert.equal(meanwhile, null, 'they did change');
  assert.deepEqual([res.status, res.body.code], [409, 'FIGURES_CHANGED']);
  assert.deepEqual([await MoneyMonths.countDocuments(), await MoneyClosing.countDocuments()], [0, 0]);

  // Closed again on what he sees now: the list kept adds up to the net kept.
  assert.equal((await close(owner, '2035-01')).status, 200);
  const { report, entries } = await read(owner, 'month=2035-01');
  const listed = entries.filter((row) => !row.cancelledAt).reduce((sum, { kind, amount }) => sum + (kind === 'addition' ? amount : -amount), 0);
  assert.deepEqual([report.net.total, listed, entries.length, report.changed], [91, 91, 3, null]);
  await addsUp(owner, 'closed after the change');
});

test('closing goes in order, and writes first what the server was off for', async (t) => {
  const at = clock(t);
  let owner = await at('2034-11-20T10:00:00Z');
  await post(owner, '/entries', expense({ day: '2034-11-20', monthly: true })).expect(200);
  owner = await at('2035-02-02T10:00:00Z');
  const seen = await read(owner, 'month=2034-11');
  assert.equal((await read(owner, 'range=lastMonth')).report.month.canClose, true);
  // December and January are not written yet: closing November writes them.
  assert.equal((await post(owner, '/months/2034-11/close', { check: seen.report.month.check })).status, 200);
  assert.deepEqual((await autoDays()).map(([day]) => day), ['2034-12-20', '2035-01-20']);
  const january = await close(owner, '2035-01');
  assert.deepEqual([january.status, january.body.code], [409, 'CLOSE_FIRST']);
  assert.match(january.body.message, /كانون الأول 2034/);
  for (const month of ['2035-02', '2035-13', 'x']) assert.equal((await post(owner, `/months/${month}/close`, {})).status, 400, month);
  assert.equal((await close(owner, '2034-12')).status, 200);
  assert.equal((await close(owner, '2035-01')).status, 200);
  const { months } = await read(owner);
  assert.deepEqual(months.map(({ month, closed }) => [month, closed]), [['2035-02', false], ['2035-01', true], ['2034-12', true], ['2034-11', true]]);

  // Nothing is written by itself into a closed month.
  await MoneyEntry.deleteOne({ day: '2034-12-20' });
  await writeDueEntries();
  assert.deepEqual((await autoDays()).map(([day]) => day), ['2035-01-20']);
  assert.equal((await read(owner, 'month=2034-12')).entries.length, 1, 'its list is kept with it');
  await addsUp(owner, 'an entry gone from a closed month');
});

test('the file and the printed page are the page, and the staff log says it once', async (t) => {
  const at = clock(t);
  let owner = await at('2035-01-10T10:00:00Z');
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const id = await taken(customer, driver);
  await payAll(owner, driver);
  await post(owner, '/entries', expense({ day: '2035-01-10', purpose: 'other', purposeText: '=1+1', note: '+970 «قرطاسية»' })).expect(200);
  owner = await at('2035-02-03T10:00:00Z');
  await close(owner, '2035-01');
  await owner.post(`/admin/orders/${id}/cancel`, { reason: REASON }).expect(200);

  for (const query of ['range=lastMonth', 'range=month', 'range=all', 'from=2035-01-05&to=2035-02-02']) {
    const { report, entries } = await read(owner, query);
    const res = await owner.get(`${URL_BASE}/export.xlsx?${query}`).buffer(true).parse((stream, done) => {
      const parts = [];
      stream.on('data', (part) => parts.push(part)).on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    assert.match(res.headers['content-disposition'], /^attachment; filename="swifora-money-[a-z0-9-]+\.xlsx"$/);
    const [sums, list] = sheetRows(unzip(res.body));
    const valueOf = (name, column = 1) => sums.find((row) => row[0] === name)?.[column];
    assert.deepEqual(
      ['كل اللي وصلنا', 'على جنب: التأمينات', 'المجموع بدون التأمينات', 'منه ضريبة'].map((name) => valueOf(name)),
      [report.squares.received, report.squares.insurance, report.squares.without, report.squares.vat],
      query,
    );
    assert.equal(valueOf(report.net.total < 0 ? 'خسارة عليكم' : 'الصافي إلكم'), report.net.total);
    assert.deepEqual([valueOf('حصتك (50%)'), valueOf('حصة شريكك (50%)')], [report.net.owner, report.net.partner]);
    const { charged, received, owed } = report.totals.find(({ key }) => key === 'total');
    assert.deepEqual([1, 2, 3].map((column) => valueOf('المجموع الكامل', column)), [charged, received, owed]);
    assert.equal(list.length - 3, entries.length || 1);
    if (entries.length) assert.deepEqual([list[2][2], list[2][3], list[2][4], list[2][6]], ['=1+1', 300, -300, '+970 «قرطاسية»']);
    const print = (await owner.get(`${URL_BASE}/print?${query}`).expect(200)).text;
    assert.ok(print.includes(report.net.total.toFixed(2)) && print.includes('=1+1') === entries.length > 0, query);
  }
  assert.equal((await owner.get(`${URL_BASE}/export.xlsx?month=2040-01`)).status, 400);

  await h.settle();
  const lines = await StaffActivity.find({ path: /money-account\/export\.xlsx$/, success: true }).lean();
  assert.equal(lines.length, 4, 'a line for each period');
  assert.ok(lines.every((line) => line.actorIsOwner === true));
  assert.ok(lines.some((line) => /تنزيل حساب المصاري إكسل — كانون الثاني 2035/.test(describeActivity(line).headline)));
  const closed = await StaffActivity.findOne({ path: /months\/2035-01\/close$/, success: true }).lean();
  assert.match(describeActivity(closed).headline, /تسكّر شهر كانون الثاني 2035، وصافيه -?\d/);
});

test('staff are refused in every part of it', async (t) => {
  const at = clock(t);
  const owner = await at('2035-02-03T10:00:00Z');
  const staff = await h.dashboard(['dashboard.money', 'commissions.view', 'commissions.pay', 'statements.export', 'invoices.view']);
  const { entry } = (await post(owner, '/entries', expense({ day: '2035-01-10', monthly: true })).expect(200)).body;
  const { report } = await read(owner, 'range=lastMonth');
  for (const res of await Promise.all([
    staff.put(`${URL_BASE}/rules/${entry.id}`, { ...expense(), dayOfMonth: 5, version: 1 }),
    staff.post(`${URL_BASE}/rules/${entry.id}/stop`, { version: 1 }),
    staff.post(`${URL_BASE}/months/2035-01/close`, { check: report.month.check }),
    staff.post(`${URL_BASE}/months/2035-01/open`, { version: 0 }),
    staff.get(`${URL_BASE}/export.xlsx?range=all`),
    staff.get(`${URL_BASE}/print?range=all`),
  ])) assert.equal(res.status, 403, res.text);
  assert.deepEqual([await MoneyMonths.countDocuments(), await MoneyClosing.countDocuments(), (await MoneyRule.findOne().lean()).stoppedAt], [0, 0, null]);
});

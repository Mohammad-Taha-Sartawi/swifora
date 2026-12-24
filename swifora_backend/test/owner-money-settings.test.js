// The owner's money settings (2026-12-24), without a database: what each one
// accepts and says, and the dates of new accounts and of a put-off freeze.
const test = require('node:test');
const assert = require('node:assert/strict');

const contact = require('../src/services/paymentContact');
const pricing = require('../src/services/offerPricing');
const freeDays = require('../src/services/newAccountFreeDays');
const links = require('../src/services/contactLinks');
const { DEFAULT_LEGAL_TEXT } = require('../src/services/legalDefaults');
const refusals = require('../src/services/customerRefusals');
const times = require('../src/services/storeOrderTimes');
const { payText, paymentExtras } = require('../src/services/paymentMethods');
const { currentDeadline, deadlineFields, isPostponed, postponeDaysOf, postponementView } = require('../src/services/postponement');
const { firstPeriod } = require('../src/services/billingMonth');

const DAY = 24 * 60 * 60 * 1000;
const iso = (date) => new Date(date).toISOString();

test('how to pay: numbers are tidied, a half-filled account and a mistyped IBAN are refused', () => {
  const full = {
    whatsapp: ' 00970 59-000 0001 ',
    bank: { name: 'بنك التجربة', holder: 'شركة  التجربة', account: 'gb82 west 1234 5698 7654 32' },
    wallet: { name: 'محفظة', number: '0590000002' },
  };
  assert.deepEqual(contact.parse(full).value, {
    whatsapp: '+970590000001',
    bank: { name: 'بنك التجربة', holder: 'شركة التجربة', account: 'GB82WEST12345698765432' },
    wallet: { name: 'محفظة', number: '0590000002' },
  });
  assert.deepEqual(contact.parse({}).value, contact.DEFAULT, 'all empty: as before the setting');
  const bank = (account) => contact.parse({ ...full, bank: { ...full.bank, account } });
  assert.match(bank('GB82WEST12345698765431').error, /IBAN/);
  assert.match(bank('PS92PALS000000000400123456').error, /IBAN/, 'a Palestinian IBAN has 29 characters');
  assert.equal(bank('123456-7').value.bank.account, '123456-7', 'an account number that is not an IBAN');
  assert.match(bank('').error, /الثلاثة/);
  assert.match(bank('<b>1</b>').error, /رقم الحساب/);
  assert.match(contact.parse({ whatsapp: '12' }).error, /واتساب/);
  assert.match(contact.parse({ wallet: { name: 'محفظة' } }).error, /للمحفظة/);
  assert.match(contact.parse({ wallet: { name: 'x'.repeat(61), number: '0590000002' } }).error, /60/);
  assert.equal(contact.isValidIban('PS92PALS000000000400123456702'), true);
  assert.deepEqual(
    contact.changes(contact.DEFAULT, { ...contact.DEFAULT, whatsapp: '+970590000001' }),
    [{ label: 'واتساب الدفع', from: 'فاضي', to: '+970590000001' }],
  );
});

test('«تواصل معنا»: starts with the phone and the email of the terms, and invents nothing', () => {
  const { whatsapp, phone, email, ...rest } = links.DEFAULT;
  assert.match(phone, /^\+\d{9,15}$/);
  assert.equal(whatsapp, phone);
  assert.ok(email.includes('@'));
  for (const known of [phone, email]) assert.ok(DEFAULT_LEGAL_TEXT.terms.includes(known));
  assert.deepEqual(rest, { facebook: '', instagram: '', tiktok: '', threads: '', whatsappChannel: '', website: '' });
  assert.deepEqual(links.parse(links.DEFAULT).value, links.DEFAULT, 'saving it as it is changes nothing');
});

test('«تواصل معنا»: numbers are tidied, and a link only to the site it is for', () => {
  const parsed = (field, value) => { const { value: all, error } = links.parse({ [field]: value }); return error || all[field]; };
  assert.equal(parsed('whatsapp', '0590000001'), '+970590000001');
  assert.equal(parsed('whatsapp', '00970 59-000 0001'), '+970590000001');
  assert.equal(parsed('phone', '02 295 0000'), '022950000');
  for (const [field, given, kept] of [
    ['facebook', 'facebook.com/example', 'https://facebook.com/example'],
    ['facebook', 'https://www.facebook.com/profile.php?id=1', 'https://www.facebook.com/profile.php?id=1'],
    ['instagram', 'https://www.instagram.com/example/', 'https://www.instagram.com/example/'],
    ['tiktok', 'https://www.tiktok.com/@example', 'https://www.tiktok.com/@example'],
    ['threads', 'https://www.threads.net/@example', 'https://www.threads.net/@example'],
    ['whatsappChannel', 'https://whatsapp.com/channel/EXAMPLE', 'https://whatsapp.com/channel/EXAMPLE'],
    ['website', 'example.test', 'https://example.test/'],
    ['email', 'Help@Example.com', 'help@example.com'],
  ]) assert.equal(parsed(field, given), kept);
  for (const [field, given, error] of [
    ['whatsapp', '022950000', /مقدمة الدولة/],
    ['phone', '12', /رقم الهاتف/],
    ['facebook', 'https://facebook.com', /فيسبوك/],
    ['facebook', 'https://facebook.com.example.test/x', /فيسبوك/],
    ['facebook', 'https://notfacebook.com/x', /فيسبوك/],
    ['facebook', 'http://facebook.com/x', /فيسبوك/],
    ['facebook', 'https://a:b@facebook.com/x', /فيسبوك/],
    ['instagram', 'https://facebook.com/x', /إنستغرام/],
    ['whatsappChannel', 'https://whatsapp.com/x', /قناة الواتساب/],
    ['website', 'javascript:alert(1)', /الموقع/],
    ['website', 'https://localhost', /الموقع/],
    ['website', 'https://example.test/a b', /الموقع/],
    ['email', 'help@', /البريد/],
  ]) assert.match(parsed(field, given), error, `${field} ${given}`);
  assert.equal(links.parse({ facebook: { $gt: '' }, email: 5 }).value.facebook, '', 'only text is read');
  assert.deepEqual(links.changes(links.DEFAULT, { ...links.DEFAULT, website: 'https://example.test/' }), [
    { label: 'الموقع', from: 'فاضي', to: 'https://example.test/' },
  ]);
});

test('delivery prices: whole shekels, ascending buttons, none under the lowest', () => {
  assert.deepEqual(pricing.DEFAULT, { minPrice: 9, quickPrices: [9, 12, 15, 20] });
  assert.deepEqual(pricing.parse({ minPrice: '10', quickPrices: ['10', '15'] }).value, { minPrice: 10, quickPrices: [10, 15] });
  for (const [body, error] of [
    [{ minPrice: 0, quickPrices: [9] }, /أقل سعر توصيل/],
    [{ minPrice: 101, quickPrices: [101] }, /أقل سعر توصيل/],
    [{ minPrice: 9.5, quickPrices: [10] }, /أقل سعر توصيل/],
    [{ minPrice: 9 }, /أزرار/],
    [{ minPrice: 9, quickPrices: [] }, /من زر واحد/],
    [{ minPrice: 9, quickPrices: [9, 10, 11, 12, 13] }, /من زر واحد/],
    [{ minPrice: 9, quickPrices: [9, 10.5] }, /أرقام صحيحة/],
    [{ minPrice: 10, quickPrices: [9, 12] }, /10 ₪ أو أكثر/],
    [{ minPrice: 9, quickPrices: [12, 9] }, /رتّب/],
    [{ minPrice: 9, quickPrices: [9, 9] }, /رتّب/],
  ]) assert.match(pricing.parse(body).error, error, JSON.stringify(body));
});

test('free days of new accounts: 0 to 365, the driver and the store apart', () => {
  assert.deepEqual(freeDays.DEFAULT, { drivers: 30, stores: 30 });
  assert.deepEqual(freeDays.parse({ drivers: '0', stores: 365 }).value, { drivers: 0, stores: 365 });
  for (const body of [{ drivers: -1, stores: 30 }, { drivers: 30, stores: 366 }, { drivers: 1.5, stores: 1 }, { drivers: '', stores: 1 }, {}]) {
    assert.match(freeDays.parse(body).error, /من 0 إلى 365/);
  }
  assert.deepEqual(
    freeDays.changes({ drivers: 30, stores: 30 }, { drivers: 0, stores: 30 }),
    [{ label: 'السائق الجديد', from: '30 يوم', to: 'بدون أيام مجانية' }],
  );
});

test('a new account\'s first period follows its free days', () => {
  const now = new Date('2027-01-10T10:00:00Z');
  const ends = (days, subscription = false) => iso(firstPeriod({ subscription, freeDays: days, now }).cycleEndsAt);
  assert.equal(ends(30), '2027-02-28T22:00:00.000Z', 'as before: to the end of the month they end in');
  assert.equal(ends(30, true), '2027-02-09T10:00:00.000Z');
  assert.equal(ends(60), '2027-03-31T21:00:00.000Z');
  assert.equal(ends(0), '2027-01-31T22:00:00.000Z', 'none: the running month');
});

test('refusals before a freeze: 1 to 10, and what each warning says', () => {
  assert.deepEqual(refusals.DEFAULT, { freezeAt: 2 });
  assert.deepEqual(refusals.parse({ freezeAt: '3' }).value, { freezeAt: 3 });
  for (const freezeAt of [0, 11, 2.5, '', 'x', null]) assert.match(refusals.parse({ freezeAt }).error, /من 1 إلى 10/);
  // The text of today, word for word, while the number is 2.
  assert.equal(refusals.warningEnd(1, 2), 'هذا تحذير أول: إن تكرر ذلك سيُجمَّد حسابك.');
  assert.equal(refusals.warningEnd(2, 4), 'هذا التحذير رقم 2: عند المرة رقم 4 سيُجمَّد حسابك.');
  assert.equal(refusals.warningEnd(4, 4), '');
  assert.equal(refusals.refusalRule(2), 'رفض استلام طلبية جهّزها متجر لك يُسجَّل مخالفة على حسابك، وتكرارها يجمّد الحساب.');
  assert.match(refusals.refusalRule(1), /مخالفة على حسابك، ويجمّده\.$/);
});

test('times of store orders: whole minutes in their ranges, and up to eight ascending preparation times', () => {
  assert.deepEqual(times.DEFAULT, { storeMinutes: 10, customerMinutes: 30, prepChoices: [10, 15, 20, 30, 45, 60] });
  assert.deepEqual(
    times.parse({ storeMinutes: '15', customerMinutes: 45, prepChoices: ['5', '25'] }).value,
    { storeMinutes: 15, customerMinutes: 45, prepChoices: [5, 25] },
  );
  const usual = { storeMinutes: 10, customerMinutes: 30, prepChoices: [10] };
  for (const [change, error] of [
    [{ storeMinutes: 2 }, /مهلة رد المتجر.*من 3 إلى 120/],
    [{ storeMinutes: 121 }, /مهلة رد المتجر/],
    [{ storeMinutes: '' }, /مهلة رد المتجر/],
    [{ customerMinutes: 4 }, /مهلة موافقة الزبون.*من 5 إلى 240/],
    [{ customerMinutes: 30.5 }, /مهلة موافقة الزبون/],
    [{ prepChoices: 10 }, /أوقات التحضير/],
    [{ prepChoices: [] }, /من وقت واحد إلى 8/],
    [{ prepChoices: [5, 6, 7, 8, 9, 10, 11, 12, 13] }, /من وقت واحد إلى 8/],
    [{ prepChoices: [4] }, /من 5 إلى 180/],
    [{ prepChoices: [181] }, /من 5 إلى 180/],
    [{ prepChoices: [20, 10] }, /رتّب/],
    [{ prepChoices: [20, 20] }, /رتّب/],
  ]) assert.match(times.parse({ ...usual, ...change }).error, error, JSON.stringify(change));
  assert.deepEqual(times.changes(times.DEFAULT, { storeMinutes: 15, customerMinutes: 30, prepChoices: [10, 25] }), [
    { label: 'مهلة رد المتجر', from: '10 دقائق', to: '15 دقيقة' },
    { label: 'أوقات التحضير بالدقايق', from: '10، 15، 20، 30، 45، 60', to: '10، 25' },
  ]);
});

test('preparation times once offered are remembered, today\'s ones apart; an order without its own minutes has today\'s', () => {
  const first = times.carry(times.DEFAULT, { ...times.DEFAULT, prepChoices: [12, 25] });
  assert.deepEqual(first.pastPrepChoices, []);
  const second = times.carry(first, { ...times.DEFAULT, prepChoices: [10] });
  assert.deepEqual(second.pastPrepChoices, [12, 25]);
  assert.deepEqual(times.carry(second, times.DEFAULT).pastPrepChoices, [12, 25]);
  assert.equal(times.storeMinutesOf({}), 10);
  assert.equal(times.customerMinutesOf({ customerAnswerMinutes: null }), 30);
  assert.equal(times.customerMinutesOf({ customerAnswerMinutes: 45 }), 45);
});

test('the count starts again from its day; the older refusals stay', () => {
  const row = (at) => ({ at: new Date(at) });
  const customer = { storeRefusals: [row('2027-01-01'), row('2027-01-05'), row('2027-01-09')] };
  assert.equal(refusals.countedRefusals(customer).length, 3);
  assert.equal(refusals.countedRefusals({ ...customer, storeRefusalsCountFrom: new Date('2027-01-05') }).length, 1);
  assert.equal(refusals.countedRefusals(null).length, 0);
});

test('how a payment came and its note', () => {
  assert.deepEqual(paymentExtras({}), { payVia: '', note: '' });
  assert.deepEqual(paymentExtras({ payVia: 'cash', note: ' وصل   مع أحمد ' }), { payVia: 'cash', note: 'وصل مع أحمد' });
  assert.match(paymentExtras({ payVia: 'constructor' }).error, /طريقة الدفع/);
  assert.match(paymentExtras({ note: { $gt: '' } }).error, /الملاحظة/);
  assert.equal(payText({ payVia: 'wallet', note: 'أ' }), 'محفظة · أ');
  assert.equal(payText({ note: '' }), '');
});

test('a put-off freeze: whose day rules, and when it is over', () => {
  const now = new Date('2027-01-29T10:00:00Z');
  const end = new Date('2027-01-31T22:00:00Z');
  const until = new Date('2027-02-05T10:00:00Z');
  const put = { postponedUntil: until, postponedFrom: end, graceEndsAt: until, cycleEndsAt: end, postponedByName: 'المدير' };
  assert.equal(isPostponed(put, now), true);
  assert.equal(isPostponed({ ...put, graceEndsAt: end }, now), false, 'another deadline took over');
  assert.equal(isPostponed({ ...put, frozenAt: now }, now), false);
  assert.equal(isPostponed(put, until), false);
  assert.equal(isPostponed(undefined, now), false);
  assert.deepEqual(postponementView(put, now), { until, at: null, by: 'المدير' });
  // A nearer deadline does not take the day back; a later one ends it.
  assert.equal(deadlineFields('billing', put, end, now)['billing.graceEndsAt'], until);
  const later = new Date(until.getTime() + DAY);
  const over = deadlineFields('billing', put, later, now);
  assert.deepEqual([over['billing.graceEndsAt'], over['billing.postponedUntil']], [later, null]);
  assert.deepEqual(deadlineFields('billing', {}, end, now), { 'billing.graceEndsAt': end });
  // The account's own day, not the one it was put off to: that one may be
  // made nearer.
  assert.deepEqual(currentDeadline(put, now), end);
  assert.deepEqual(currentDeadline({ ...put, graceEndsAt: null, postponedFrom: null }, now), end, 'not told yet: the end of the month');
  assert.equal(currentDeadline({ ...put, postponedFrom: null }, now), null, 'it was frozen');
  assert.equal(currentDeadline({ frozenAt: now, cycleEndsAt: end }, now), null);
  for (const [raw, days] of [[1, 1], ['30', 30], [0, null], [31, null], [1.5, null], ['', null], [undefined, null]]) {
    assert.equal(postponeDaysOf(raw), days);
  }
});

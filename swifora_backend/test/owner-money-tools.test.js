// The owner's money tools of 2026-12-24, without a database: the payment
// code's hours, a driver's own commission, how an invoice looks, the lines
// the month's file gets, and who may ask the owner for what.
const test = require('node:test');
const assert = require('node:assert/strict');

const hours = require('../src/services/paymentCodeHours');
const company = require('../src/services/companyDetails');
const { bookedCommission, driverCommissionConfig, ownRateOf } = require('../src/services/commissionSettings');
const { extraCsvRows } = require('../src/services/commissionMonthExport');
const { KINDS } = require('../src/services/moneyApprovals');
const { ALL_PERMISSIONS, MONEY_PERMISSIONS } = require('../src/services/adminPermissions');
const { orderKeyOf } = require('../src/services/customerRefunds');

test('the payment code works from 1 to 168 whole hours, 24 until the owner says', () => {
  assert.equal(hours.DEFAULT.hours, 24);
  for (const given of [1, 24, 168, '48']) assert.deepEqual(hours.parse({ hours: given }), { value: { hours: Number(given) } });
  for (const given of [0, 169, 1.5, -3, '', ' ', 'x', null, undefined, [24]]) assert.match(hours.parse({ hours: given }).error, /من 1 إلى 168/);
  assert.deepEqual(hours.changes({ hours: 24 }, { hours: 24 }), []);
  assert.deepEqual(hours.changes({ hours: 24 }, { hours: 48 })[0], { label: 'مدة رمز الدفع', from: '24 ساعة', to: '48 ساعة' });
});

test('the lock is shown while it runs, then only who opened it', () => {
  const now = new Date('2026-12-24T10:00:00Z');
  const later = new Date(now.getTime() + 1000);
  assert.equal(hours.codeLockView({ codeLockedUntil: later }, now).lockedUntil, later);
  assert.deepEqual(hours.codeLockView({ codeLockedUntil: now, codeUnlockedAt: now, codeUnlockedByName: 'سارة' }, now), {
    lockedUntil: null, unlockedAt: now, unlockedByName: 'سارة',
  });
  assert.deepEqual(hours.codeLockView(undefined, now), { lockedUntil: null, unlockedAt: null, unlockedByName: '' });
});

test('a driver’s own commission comes before the common one and the one kept for his month', () => {
  const general = { type: 'fixed', value: 1 };
  const kept = { commissionBilling: { lockedRateType: 'fixed', lockedRateValue: 2, lockedRateUntil: new Date(Date.now() + 1000) } };
  assert.deepEqual(driverCommissionConfig({}, general), general);
  assert.equal(driverCommissionConfig(kept, general).value, 2);
  assert.deepEqual(driverCommissionConfig({ ...kept, ownCommission: { value: 0.5 } }, general), { type: 'fixed', value: 0.5 });
  assert.deepEqual(driverCommissionConfig({ ownCommission: { value: 0 } }, general), { type: 'fixed', value: 0 });
  for (const value of [undefined, null, 'x', -1, Number.NaN]) assert.equal(ownRateOf({ ownCommission: { value } }), null);
  // Half a shekel with 16% VAT is whole agorot: nothing is rounded away.
  assert.deepEqual(bookedCommission(20, { config: { type: 'fixed', value: 0.5 }, vatPercent: 16 }), {
    platformCommission: 0.58, commissionVat: 0.08, commissionVatPercent: 16,
  });
  assert.equal(bookedCommission(20, { plan: 'subscription', config: { type: 'fixed', value: 0.5 }, vatPercent: 16 }).platformCommission, 0);
});

test('the invoice’s phone, note and logo are checked, and absent while not set', () => {
  const given = { companyName: 'شركة', companyDealerNumber: '', companyAddress: '' };
  assert.deepEqual(company.validateCompanyDetails(given).details, { name: 'شركة', dealerNumber: '', address: '' });
  const look = company.validateCompanyDetails({ ...given, companyPhone: '٠٥٩٠-٠٠٠ ٠٠٠', companyNote: ' شكراً\n إلكم ', companyShowLogo: true });
  assert.deepEqual([look.details.phone, look.details.note, look.details.showLogo], ['0590-000 000', 'شكراً إلكم', true]);
  assert.equal(company.validateCompanyDetails({ ...given, companyPhone: '<b>' }).field, 'companyPhone');
  assert.equal(company.validateCompanyDetails({ ...given, companyNote: 'ا'.repeat(301) }).field, 'companyNote');
  assert.equal(company.validateCompanyDetails({ ...given, companyNote: 'ا'.repeat(300) }).ok, true);
  assert.equal('showLogo' in company.validateCompanyDetails({ ...given, companyShowLogo: 'true' }).details, false);
  assert.equal(company.companyView({ name: '', phone: '' }), null);
});

test('an invoice keeps the look it was issued with, and an old one never gets it', async () => {
  const current = { name: 'الجديدة', phone: '0590000000', note: 'ملاحظة', showLogo: true };
  assert.deepEqual(await company.invoiceCompany({ company: { name: 'القديمة' } }, current), { name: 'القديمة', dealerNumber: '', address: '' });
  assert.deepEqual(await company.invoiceCompany({}, current), { name: 'الجديدة', dealerNumber: '', address: '' });
});

test('the month’s file: a line for what was given back and let off, none when there is nothing', () => {
  const report = { totals: { all: { total: 100 } } };
  const none = { refunds: { total: 0 }, exempted: { drivers: 0, stores: 0, orders: 0 } };
  assert.deepEqual(extraCsvRows(report, none), []);
  const rows = extraCsvRows(report, { refunds: { total: 30 }, exempted: { drivers: 1.16, stores: 5, orders: 2 } });
  assert.equal(rows.length, 3);
  assert.match(rows[0].join('|'), /رجّعناها.*-30/);
  assert.match(rows[1].join('|'), /الصافي.*70/);
  assert.match(rows[2].join('|'), /2\|.*6\.16/);
});

test('each approval names a real permission, and its money is hidden with the rest', () => {
  assert.deepEqual(Object.keys(KINDS).sort(), ['commissionExempt', 'commissionExemptUndo', 'customerRefund', 'customerRefundCancel', 'storePayUndo']);
  for (const [name, kind] of Object.entries(KINDS)) {
    assert.ok(ALL_PERMISSIONS.includes(kind.permission), name);
    assert.ok(MONEY_PERMISSIONS.includes(kind.permission), `${name} is about money`);
    assert.match(kind.label, /[ء-ي]/);
  }
});

test('the order of a refund: an id, or the number on the screens with or without #', () => {
  assert.equal(orderKeyOf({ orderNumber: ' #a1b2c3d4 ' }), 'A1B2C3D4');
  assert.equal(orderKeyOf({ orderNumber: 'a1b2c3d4' }), 'A1B2C3D4');
  assert.equal(orderKeyOf({ orderId: 'abc', orderNumber: 'x' }), 'ABC');
  assert.equal(orderKeyOf({}), '');
});

// The company's tax details on every invoice (the owner, 2026-12-12):
// validation, the invoice views (present / absent), the permission rules,
// the staff log labels, the printed driver invoice and the dashboard form.
// The database paths are in integration/invoice-company-details.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const {
  NAME_MAX_LENGTH,
  ADDRESS_MAX_LENGTH,
  validateCompanyDetails,
  normalizeCompanyDetails,
  companyView,
  hasCompanyDetails,
  invoiceCompany,
} = require('../src/services/companyDetails');
const driverInvoices = require('../src/services/driverInvoices');
const storeBilling = require('../src/services/storeBilling');
const { ruleFor, requiredPermission } = require('../src/services/adminPermissions');
const { FIELD_LABELS } = require('../src/services/staffActivity');

const backendRoot = path.resolve(__dirname, '..');
const source = (file) => fs.readFileSync(path.join(backendRoot, file), 'utf8');

const COMPANY = { name: 'سويفورا دليفري م.خ.م', dealerNumber: '562345678', address: 'رام الله — شارع الإرسال' };

test('the details are trimmed, folded to one line, and every field may be empty', () => {
  const checked = validateCompanyDetails({
    companyName: '  سويفورا \n دليفري  ',
    companyDealerNumber: ' 562 345-678 ',
    companyAddress: '\tرام الله   البيرة ',
  });
  assert.deepEqual(checked, {
    ok: true,
    details: { name: 'سويفورا دليفري', dealerNumber: '562345678', address: 'رام الله البيرة' },
  });
  assert.deepEqual(validateCompanyDetails({}), { ok: true, details: { name: '', dealerNumber: '', address: '' } });
  // Anything but a string counts as empty.
  assert.deepEqual(
    validateCompanyDetails({ companyName: 5, companyDealerNumber: ['1'], companyAddress: null }).details,
    { name: '', dealerNumber: '', address: '' },
  );
});

test('the licensed dealer number is digits only, 6 to 12 of them; Arabic digits are read as digits', () => {
  for (const ok of ['123456', '562345678', '123456789012']) {
    assert.equal(validateCompanyDetails({ companyDealerNumber: ok }).ok, true, ok);
  }
  assert.equal(validateCompanyDetails({ companyDealerNumber: '٥٦٢٣٤٥٦٧٨' }).details.dealerNumber, '562345678');
  for (const bad of ['12345', '1234567890123', '56234567a', '+562345678', '562.345.678']) {
    const checked = validateCompanyDetails({ companyDealerNumber: bad });
    assert.equal(checked.ok, false, bad);
    assert.equal(checked.field, 'companyDealerNumber');
    assert.match(checked.error, /رقم المشتغل المرخص/);
  }
});

test('the name is up to 120 characters and the address up to 200', () => {
  assert.equal(NAME_MAX_LENGTH, 120);
  assert.equal(ADDRESS_MAX_LENGTH, 200);
  assert.equal(validateCompanyDetails({ companyName: 'ش'.repeat(120) }).ok, true);
  const longName = validateCompanyDetails({ companyName: 'ش'.repeat(121) });
  assert.equal(longName.ok, false);
  assert.equal(longName.field, 'companyName');
  assert.equal(validateCompanyDetails({ companyAddress: 'ع'.repeat(200) }).ok, true);
  const longAddress = validateCompanyDetails({ companyAddress: 'ع'.repeat(201) });
  assert.equal(longAddress.ok, false);
  assert.equal(longAddress.field, 'companyAddress');
});

test('an invoice shows its own details, else the current ones, else none', async () => {
  assert.equal(companyView(undefined), null);
  assert.equal(companyView({ name: ' ', dealerNumber: '', address: '' }), null);
  assert.equal(hasCompanyDetails(normalizeCompanyDetails({})), false);
  assert.deepEqual(companyView({ name: 'X' }), { name: 'X', dealerNumber: '', address: '' });

  const frozen = { name: 'القديمة', dealerNumber: '111111111', address: 'نابلس' };
  // Frozen at issue: the current details do not replace them.
  assert.deepEqual(await invoiceCompany({ company: frozen }, COMPANY), frozen);
  // Issued before the details existed: the current ones.
  assert.deepEqual(await invoiceCompany({}, COMPANY), COMPANY);
  assert.deepEqual(await invoiceCompany({ company: { name: '', dealerNumber: '', address: '' } }, COMPANY), COMPANY);
  // None anywhere: nothing.
  assert.equal(await invoiceCompany({}, { name: '', dealerNumber: '', address: '' }), null);
});

const driverInvoice = (extra = {}) => ({
  _id: '64b000000000000000000001',
  number: 1,
  code: 'INV-000001',
  issuedAt: new Date('2026-12-12T10:00:00Z'),
  periodFrom: null,
  periodTo: new Date('2026-12-12T10:00:00Z'),
  method: 'manual_admin',
  driver: { name: 'سائق', publicId: '80001', phone: '0599000000', governorate: '', area: '' },
  summary: {},
  orders: [],
  gross: 0,
  commission: 0,
  ...extra,
});

const storeInvoice = (extra = {}) => ({
  _id: '64b000000000000000000002',
  code: 'SINV-000001',
  issuedAt: new Date('2026-12-12T10:00:00Z'),
  store: { name: 'مطعم', publicId: '90001' },
  lines: [],
  ...extra,
});

test('the driver and store invoice views carry the details only when there are some', () => {
  assert.deepEqual(driverInvoices.invoiceView(driverInvoice({ company: COMPANY })).company, COMPANY);
  assert.equal('company' in driverInvoices.invoiceView(driverInvoice()), false);
  assert.equal('company' in driverInvoices.invoiceView(driverInvoice({ company: null })), false);
  assert.equal(
    'company' in driverInvoices.invoiceView(driverInvoice({ company: { name: '', dealerNumber: '', address: '' } })),
    false,
  );

  assert.deepEqual(storeBilling.invoiceView(storeInvoice({ company: COMPANY })).company, COMPANY);
  assert.equal('company' in storeBilling.invoiceView(storeInvoice()), false);
  assert.equal('company' in storeBilling.invoiceView(storeInvoice({ company: { name: '', dealerNumber: '', address: '' } })), false);
});

test('the details are seen with the settings and changed with commissions.settings, like the VAT', () => {
  const read = ruleFor('GET', '/admin/api/company-details');
  const write = ruleFor('PUT', '/admin/api/company-details');
  assert.ok(read);
  assert.ok(write);
  assert.equal(requiredPermission(read), 'self');
  assert.equal(requiredPermission(write), 'commissions.settings');
  assert.equal(requiredPermission(write), requiredPermission(ruleFor('PUT', '/admin/api/commission-plan-settings')));
  // The route checks settings.view or commissions.settings for the read.
  assert.match(
    source('src/routes/adminApi.js'),
    /router\.get\('\/company-details'[\s\S]{0,200}adminCan\(req\.adminUser, 'settings\.view'\) && !adminCan\(req\.adminUser, 'commissions\.settings'\)/,
  );
});

test('the staff log names each field of the details in Arabic', () => {
  assert.equal(FIELD_LABELS.companyName, 'اسم الشركة');
  assert.equal(FIELD_LABELS.companyDealerNumber, 'رقم المشتغل المرخص');
  assert.equal(FIELD_LABELS.companyAddress, 'عنوان الشركة');
});

function renderDriverInvoice(invoice) {
  return ejs.renderFile(path.join(backendRoot, 'src/views/admin/driver-invoice.ejs'), {
    invoice,
    time: require('../src/services/displayTime'),
    timeFormat: '24h',
    methodLabel: 'تأكيد من لوحة التحكم',
  });
}

test('the printed driver invoice shows the details at the top, and nothing of them when there are none', async () => {
  const withCompany = await renderDriverInvoice(driverInvoices.invoiceView(driverInvoice({ company: COMPANY })));
  assert.match(withCompany, /class="company-details"/);
  assert.match(withCompany, /سويفورا دليفري م\.خ\.م/);
  assert.match(withCompany, /رقم المشتغل المرخص: <span dir="ltr">562345678<\/span>/);
  assert.match(withCompany, /رام الله — شارع الإرسال/);
  // The details sit in the header, above the title.
  assert.ok(withCompany.indexOf('company-details') < withCompany.indexOf('<h1>'));

  const onlyNumber = await renderDriverInvoice(driverInvoices.invoiceView(driverInvoice({
    company: { name: '', dealerNumber: '562345678', address: '' },
  })));
  assert.match(onlyNumber, /رقم المشتغل المرخص/);
  assert.doesNotMatch(onlyNumber, /company-name/);

  const without = await renderDriverInvoice(driverInvoices.invoiceView(driverInvoice()));
  assert.doesNotMatch(without, /company-details/);
  assert.doesNotMatch(without, /رقم المشتغل المرخص/);
});

test('the settings page has the details form beside the VAT, saved without inline handlers', () => {
  const page = source('src/views/admin/index.ejs');
  const settings = page.slice(page.indexOf('id="page-settings"'), page.indexOf('id="page-legal"'));
  assert.ok(settings.indexOf('commissionPlanSettingsForm') < settings.indexOf('companyDetailsForm'));
  for (const id of ['companyName', 'companyDealerNumber', 'companyAddress']) {
    assert.match(settings, new RegExp(`<input id="${id}"[^>]*data-perm-disable="commissions\\.settings"`));
  }
  assert.match(settings, /id="companyDetailsMessage" class="settings-message" role="status"/);

  const main = source('src/public/js/main.js');
  assert.match(main, /companyDetailsForm\.addEventListener\('submit', saveCompanyDetails\)/);
  assert.match(main, /adminFetch\('\/admin\/api\/company-details', \{\s*method: 'PUT'/);
  // Loaded with the other settings, for either permission.
  assert.equal((main.match(/loadCommissionPlanSettings\(\);\s*loadCompanyDetails\(\);/g) || []).length, 2);
  // The store invoice in the dashboard shows them only when sent, escaped.
  assert.match(main, /const companyBlock = company\s*\?/);
  assert.match(main, /escapeHtml\(company\.dealerNumber\)/);
});

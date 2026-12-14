// A dashboard form names each field left empty (the owner, 2026-12-13),
// not "fill in all the required fields"; إضافة متجر says when there is no
// section yet, and reads the store's place as the server does before
// sending it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { storeLocationFromText } = require('../src/services/storeFields');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const main = read('src/public/js/main.js');
const page = read('src/views/admin/index.ejs');
const css = read('src/public/css/style.css');
const serverFields = read('src/services/storeFields.js');

function pick(name) {
  const match = main.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`));
  assert.ok(match, `${name} must exist`);
  return match[0];
}

function helpers() {
  const context = {};
  vm.runInNewContext(
    ['emptyFields', 'missingFieldsMessage', 'storeLocationPoint', 'storeLocationProblem'].map(pick).join('\n')
      + '\nthis.emptyFields = emptyFields; this.missingFieldsMessage = missingFieldsMessage;'
      + ' this.storeLocationPoint = storeLocationPoint; this.storeLocationProblem = storeLocationProblem;'
      + ' function fieldLabelText(field) { return field.label; }',
    context,
  );
  return context;
}

test('the message names each empty field as its label reads', () => {
  const { emptyFields, missingFieldsMessage } = helpers();
  const fields = [
    { label: 'اسم المتجر', value: 'الزيتون' },
    { label: 'القسم', value: '' },
    { label: 'رقم الجوال', value: '   ' },
    null,
  ];
  const missing = emptyFields(fields);
  assert.deepEqual(missing.map((field) => field.label), ['القسم', 'رقم الجوال']);
  assert.equal(missingFieldsMessage(missing), 'أكمل هذه الحقول: «القسم»، «رقم الجوال».');
  assert.equal(missingFieldsMessage([fields[1]]), 'أكمل حقل «القسم».');
  // No form says only "fill in all the fields" any more, the server included.
  assert.doesNotMatch(main, /الرجاء ملء جميع الحقول/);
  assert.doesNotMatch(page, /الرجاء ملء جميع الحقول/);
  assert.doesNotMatch(read('src/routes/adminDrivers.js'), /الرجاء ملء جميع الحقول/);
});

test('the label of a field: its own label, without the star, the small note or a box inside it', () => {
  // A small stand-in for the page: just what fieldLabelText reads.
  const label = (text, extras = []) => ({
    cloneNode: () => {
      const parts = [{ kind: 'text', text }, ...extras.map((extra) => ({ ...extra }))];
      return {
        querySelectorAll: () => parts.filter((part) => part.kind === 'drop').map((part) => ({
          remove: () => parts.splice(parts.indexOf(part), 1),
        })),
        get textContent() { return parts.map((part) => part.text).join(''); },
      };
    },
  });
  const context = { CSS: { escape: (value) => value }, document: { querySelector: () => null } };
  vm.runInNewContext(`${pick('fieldLabelText')}\nthis.fieldLabelText = fieldLabelText;`, context);

  const withFor = label('  اسم المتجر', [{ kind: 'drop', text: '* ' }]);
  const form = { querySelector: (selector) => (selector === 'label[for="addStoreName"]' ? withFor : null) };
  assert.equal(context.fieldLabelText({ id: 'addStoreName', form }), 'اسم المتجر');

  // No "for": the label of the field's own group.
  const grouped = label(' كلمة المرور الأولية ', [{ kind: 'drop', text: '(للإضافة المباشرة)' }]);
  assert.equal(context.fieldLabelText({
    id: '',
    form: { querySelector: () => null },
    closest: () => ({ querySelector: () => grouped }),
  }), 'كلمة المرور الأولية');

  // No label at all: what the box says of itself.
  assert.equal(context.fieldLabelText({
    id: 'currentPassword',
    form: null,
    closest: () => null,
    getAttribute: () => null,
    placeholder: 'كلمة المرور الحالية',
    name: '',
  }), 'كلمة المرور الحالية');
});

test("the store's place is read exactly as the server reads it", () => {
  const { storeLocationPoint, storeLocationProblem } = helpers();
  // The same patterns, in the same order.
  const patterns = (source) => [...source.matchAll(/^\s+(\/.+\/),$/gm)].map((match) => match[1]);
  const serverPatterns = patterns(serverFields.slice(serverFields.indexOf('function storeLocationFromText')));
  assert.equal(serverPatterns.length, 3);
  assert.deepEqual(patterns(pick('storeLocationPoint')), serverPatterns);

  const samples = [
    '31.90, 35.20',
    '31.9038,35.2034',
    ' 31.9038 , 35.2034 ',
    'https://www.google.com/maps/place/X/@31.9038,35.2034,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d31.9041!4d35.2040!16s',
    'https://www.google.com/maps/@31.9038,35.2034,17z',
    'https://www.openstreetmap.org/?mlat=31.9038&mlon=35.2034#map=17/31.9038/35.2034',
    'https://www.google.com/maps?q=31.9038%2C35.2034',
    'https://maps.app.goo.gl/abc123',
    'ث456غ7عغ36543',
    '31, 35',
    'http://example.com',
    '',
    '0.0, 0.0',
    '35.2034, 31.9038',
  ];
  for (const sample of samples) {
    const onServer = storeLocationFromText(sample);
    const onPage = storeLocationPoint(sample);
    // The page never refuses what the server takes.
    if (onServer) assert.ok(onPage, `the page must read: ${sample}`);
    // ... and reads the very same point (the server also rounds it and
    // refuses one outside Palestine).
    if (onServer && onPage) {
      assert.equal(Number(onPage.lat).toFixed(4), onServer.lat.toFixed(4), sample);
      assert.equal(Number(onPage.lng).toFixed(4), onServer.lng.toFixed(4), sample);
    }
  }
  // The place's own point (!3d !4d) before the map's centre (@).
  assert.deepEqual({ ...storeLocationPoint(samples[3]) }, { lat: '31.9041', lng: '35.2040' });
  // A short link and gibberish carry no point, and each says why.
  assert.equal(storeLocationPoint('https://maps.app.goo.gl/abc123'), null);
  assert.equal(storeLocationPoint('ث456غ7عغ36543'), null);
  assert.match(storeLocationProblem('https://maps.app.goo.gl/abc123'), /لا يحمل إحداثيات المكان/);
  assert.match(storeLocationProblem('ث456غ7عغ36543'), /الموقع غير مفهوم/);
});

test('إضافة متجر: no section yet says where to add one; what the map check found shows under the field', () => {
  assert.match(page, /id="addStoreNoSections" hidden/);
  assert.match(page, /id="addStoreGoSections"/);
  assert.match(page, /id="addStoreSectionsFailed"[^>]*hidden/);
  assert.match(page, /id="addStoreLocationNote"[^>]*hidden/);
  assert.match(main, /navigateTo\('store-sections'\)/);
  assert.match(main, /لا توجد أقسام بعد/);
  // A failed load is not "no sections yet".
  const fill = main.slice(main.indexOf('async function fillAddStoreSections'), main.indexOf('function openAddStorePanel'));
  assert.match(fill, /if \(!res\.ok\) throw/);
  assert.match(fill, /catch \(_\) \{[\s\S]*failed\.hidden = false/);
  // These notes are <small>, shown as blocks in the form: hidden must win.
  assert.match(css, /\.add-driver-form \.form-group small\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.field-missing \{[^}]*border-color: var\(--danger\) !important/);
});

test('the page message shows, not the browser bubble; a window opened again starts clean', () => {
  // Without novalidate the browser stops the send with its own bubble on
  // the first empty field, and the named message never shows.
  assert.match(page, /<form id="addDriverForm" novalidate>/);
  assert.match(page, /<form id="addStoreForm" novalidate>/);
  assert.match(pick('openAddDriverPanel'), /clearMissingFields\(/);
  assert.match(pick('openAddStorePanel'), /clearMissingFields\(/);
  assert.match(pick('openResetPassword'), /clearMissingFields\(/);
  // The next store does not get the last one's place under its field.
  assert.match(main, /form\.reset\(\);\s*showStoreLocationNote\(''\);/);
  const fill = main.slice(main.indexOf('async function fillAddStoreSections'), main.indexOf('function openAddStorePanel'));
  assert.match(fill, /catch \(_\) \{[\s\S]*none\.hidden = true/);
});

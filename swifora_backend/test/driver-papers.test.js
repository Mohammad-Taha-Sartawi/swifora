// The rules of «وثائقي» and of the owner's day, without a database
// (services/driverPapers.js, services/papersDue.js, services/driverStops.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { driverPhotoDocument } = require('../src/services/driverIdentity');
const { REQUIRABLE, missingPapers, paperState } = require('../src/services/driverPapers');
const { PAPERS_MISSING, driverStop, notStoppedFilter } = require('../src/services/driverStops');
const { checkedDay, stepDue } = require('../src/services/papersDue');
const { remainingStops } = require('../src/services/remainingStops');

const NOW = new Date('2027-03-01T10:00:00Z');
const day = (value) => new Date(`${value}T10:00:00Z`);

test('a paper is there, missing, or its licence ran out and none was sent since', () => {
  const driver = { licenseExpiresOn: '2027-02-10', providerDocuments: [{ kind: 'driver_license', uploadedAt: day('2026-01-01') }] };
  assert.equal(paperState(driver, 'driver_license', NOW), 'expired');
  assert.equal(paperState(driver, 'vehicle_license', NOW), 'missing');
  driver.providerDocuments.push({ kind: 'driver_license', uploadedAt: day('2027-02-20') });
  assert.equal(paperState(driver, 'driver_license', NOW), 'arrived');
  assert.equal(paperState({ ...driver, licenseExpiresOn: '' }, 'driver_license', NOW), 'arrived');
  assert.ok(!REQUIRABLE.includes('other'));
});

test('nothing required: nobody misses anything; who works without a licence owes none', () => {
  assert.deepEqual(missingPapers({}, [], NOW), []);
  assert.deepEqual(missingPapers({}, ['driver_license', 'vehicle_license'], NOW), ['driver_license', 'vehicle_license']);
  assert.deepEqual(missingPapers({ licenseNotAvailable: true }, ['driver_license', 'vehicle_license'], NOW), ['vehicle_license']);
});

test('the day: from 3 to 90 days ahead, a real one', () => {
  assert.equal(checkedDay('2027-03-04', NOW), '2027-03-04');
  assert.equal(checkedDay('2027-05-30', NOW), '2027-05-30');
  for (const wrong of ['2027-03-03', '2027-05-31', '2027-02-30', '', null, { $gt: '' }]) {
    assert.throws(() => checkedDay(wrong, NOW), (error) => error.status === 400 && /من 3 إلى 90/.test(error.message));
  }
});

test('told at once, again the day before, stopped only after the last day is over', () => {
  const due = { day: '2027-03-10', setAt: NOW, toldAt: null, soonAt: null, frozenAt: null };
  const step = (now, extra = {}) => stepDue({ ...due, ...extra }, ['vehicle_license'], day(now))?.field || null;
  assert.equal(step('2027-03-01'), 'toldAt');
  const told = { toldAt: NOW };
  assert.equal(step('2027-03-08', told), null);
  assert.equal(step('2027-03-09', told), 'soonAt');
  assert.equal(step('2027-03-10', { ...told, soonAt: NOW }), null);
  assert.equal(step('2027-03-11', told), 'frozenAt');
  assert.equal(step('2027-03-12', { ...told, frozenAt: NOW }), null);
  // Never told (the server was off): never stopped.
  assert.equal(step('2027-03-12'), null);
});

test('the stop is one of its own: its code and words, and it stays in the words of the others', () => {
  assert.equal(driverStop({}, NOW), null);
  assert.equal(driverStop({ papersDue: { day: '2027-03-10', frozenAt: null } }, NOW), null);
  const frozen = { papersDue: { frozenAt: NOW } };
  assert.equal(driverStop(frozen, NOW).code, PAPERS_MISSING);
  assert.equal(notStoppedFilter(NOW)['papersDue.frozenAt'], null);
  assert.match(remainingStops({ status: 'active', ...frozen }, NOW).join(), /وثائقي/);
  assert.deepEqual(remainingStops({ status: 'active' }, NOW), []);
});

test('a photo he sent himself is not the customer\'s to see before the team says so', () => {
  const key = (digit) => `${digit.repeat(8)}-1111-4111-8111-${digit.repeat(12)}.jpg`;
  const team = { kind: 'personal_photo', storageKey: key('a'), contentType: 'image/jpeg', uploadedAt: day('2026-01-01') };
  const his = { ...team, storageKey: key('b'), uploadedAt: day('2027-01-01'), byDriver: true, shown: false };
  assert.equal(driverPhotoDocument([his]), null);
  assert.equal(driverPhotoDocument([team, his]).storageKey, key('a'));
  assert.equal(driverPhotoDocument([team, { ...his, shown: true }]).storageKey, key('b'));
});

/** The day's window of driver-papers.js, with one form. */
function dayWindow(answer) {
  const calls = [];
  const element = (extra = {}) => {
    const listeners = {};
    return { value: '', innerHTML: '', textContent: '', disabled: false, addEventListener: (type, run) => { listeners[type] = run; }, fire: (type) => listeners[type]({ preventDefault() {} }), ...extra };
  };
  const [input, preview, error, button] = [element(), element(), element(), element()];
  const form = element({ elements: { day: input }, querySelector: (selector) => ({ '[data-papers-preview]': preview, '.form-error': error, button }[selector]) });
  let closed = 0;
  const context = vm.createContext({
    encodeURIComponent, console, PART_ACTIONS: {},
    escapeHtml: (value) => String(value ?? ''),
    formatDisplayDate: (value) => `[${value}]`,
    document: { addEventListener() {}, getElementById: () => null },
    accountListPage: () => () => {},
    refreshAccountParts() {}, refreshDriverWaitingBadges() {}, adminAlert() {},
    openActionPopup: () => ({ content: { querySelector: () => form }, close: () => { closed += 1; } }),
    adminFetch: async (url, options = {}) => {
      calls.push([options.method, url, options.body && JSON.parse(options.body)]);
      const body = answer(url);
      return { ok: body.success !== false, json: async () => body };
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/public/js/driver-papers.js'), 'utf8'), context);
  return { context, calls, input, preview, error, form, closed: () => closed };
}

test('the window shows how many and the day before anything is sent; another day asks again', async () => {
  const shown = { success: true, day: '2027-03-10', stopsFrom: '2027-03-11', missing: 5, withoutPage: 2, already: 1, kinds: [{ label: 'رخصة المركبة', count: 5 }] };
  const page = dayWindow((url) => (url.includes('/preview') ? shown : { success: true, message: 'تم' }));
  page.context.openPapersDue();
  await page.form.fire('submit');
  assert.match(page.error.textContent, /اختار اليوم/);
  page.input.value = '2027-03-10';
  await page.form.fire('submit');
  assert.match(page.preview.innerHTML, /5 سائق.*رخصة المركبة \(5\).*2 منهم تطبيقهم لسا بدون صفحة.*1 منهم إلهم موعد.*آخر يوم \[2027-03-10\]\. من \[2027-03-11\]/s);
  assert.deepEqual(page.calls.map(([method]) => method), ['GET']);
  page.input.fire('input');
  assert.equal(page.preview.innerHTML, '');
  await page.form.fire('submit');
  await page.form.fire('submit');
  assert.equal(JSON.stringify(page.calls.at(-1)), JSON.stringify(['POST', '/admin/driver-papers/due', { day: '2027-03-10', seen: 5 }]));
  assert.equal(page.closed(), 1);
});

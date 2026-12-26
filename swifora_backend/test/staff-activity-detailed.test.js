// Owner request 2026-12-13: the staff log says everything plainly, with
// nothing folded: the day, the date and the time of each action, who did
// it, exactly what, and each field as it was before and as it became.
// Runs the server's wording and staff.js's own card code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { presentActivity, diffRecords, requestDetails, targetLabel } = require('../src/services/staffActivity');

const root = path.join(__dirname, '..');
const staffJs = fs.readFileSync(path.join(root, 'src/public/js/staff.js'), 'utf8').replace(/\r\n/g, '\n');
const view = fs.readFileSync(path.join(root, 'src/views/admin/index.ejs'), 'utf8');

// ------------------------------------------------------------------
// The server's wording
// ------------------------------------------------------------------
test('what a window saw when it opened is not a field of the account', () => {
  const lines = requestDetails({ fullName: 'سامر مثال', vehicleType: 'motorcycle', seenVehicleType: 'motorcycle', seenStatus: 'active', seen: '' });
  assert.deepEqual(lines.map((line) => line.key), ['fullName', 'vehicleType']);
  // Lines written before it was left out.
  const shown = presentActivity({ action: 'تعديل ملف سائق', details: [{ key: 'seenVehicleType', label: 'seenVehicleType', value: 'دراجة نارية مرخّصة' }] });
  assert.doesNotMatch(JSON.stringify(shown), /seenVehicleType/);
});

test('an inner object is opened into named parts, before and after; bookkeeping is left out', () => {
  const billing = (start, end) => JSON.stringify({
    cycleDays: 30, cycleStartedAt: start, cycleEndsAt: end, enabled: true, frozenAt: null, codeFailures: 0, availableAtFreeze: false,
  });
  const shown = presentActivity({
    action: 'تصفير عمولة سائق',
    changes: [{
      field: 'commissionBilling',
      label: 'التحصيل الدوري',
      from: billing('2026-12-03T05:41:54.799Z', '2027-01-02T05:41:54.799Z'),
      to: billing('2026-12-12T18:46:21.790Z', '2027-01-11T18:46:21.790Z'),
    }],
  });
  assert.deepEqual(shown.changes.map((row) => row.label).sort(), ['بداية الشهر', 'نهاية الشهر']);
  for (const row of shown.changes) {
    assert.doesNotMatch(`${row.from}${row.to}`, /[{}"]|T\d\d:/, 'no code, no raw dates');
    assert.notEqual(row.from, row.to);
  }
});

test('a report is named by what it is, never by its sender’s number in the database', () => {
  const label = (reporter) => targetLabel('report', { reportType: 'driver', reporter, category: 'الابلاغ عن سائق' }, 'RPT-1');
  assert.equal(label('6b2e02e89ce76c00f2a687d5'), 'بلاغ عن سائق (الابلاغ عن سائق)');
  assert.equal(label('النظام (تلقائي)'), 'بلاغ عن سائق من النظام (تلقائي) (الابلاغ عن سائق)');
});

test('a value that did not really change, and the order timers, are not listed', () => {
  const shown = presentActivity({
    action: 'إلغاء طلب',
    changes: [
      { field: 'phoneNumbers', label: 'أرقام الهاتف', from: '0599123456', to: '0599123456' },
      { field: 'offerWindowExpiredAt', label: 'انتهاء مدة العروض', from: '08/12/2026 03:43', to: '—' },
      { field: 'offerSuspendedUntil', label: 'موقوف حتى', from: '08/12/2026 03:48', to: '—' },
      { field: 'status', label: 'الحالة', from: 'منتهي', to: 'ملغي' },
    ],
  });
  assert.deepEqual(shown.changes, [{ label: 'الحالة', from: 'منتهي', to: 'ملغي' }]);
});

test('a code that cannot be read says the field changed, never shows the code', () => {
  const shown = presentActivity({
    action: 'تعديل بيانات سائق',
    changes: [{ field: 'documents', label: 'الوثائق', from: '[{"a":1}]', to: '[{"a":2}]' }],
  });
  assert.deepEqual(shown.changes, [{ label: 'الوثائق', from: '—', to: 'تغيّرت' }]);
});

test('a deletion keeps who or what was deleted; an older deletion line shows no "السجل" row', () => {
  const rows = diffRecords({ fullName: 'أحمد علي', publicId: '62014', email: 'a@example.com', password: 'hash', governorate: '' }, null);
  assert.deepEqual(rows.map((row) => [row.label, row.from, row.to]), [
    ['الاسم', 'أحمد علي', 'حُذف'],
    ['رقم الحساب', '62014', 'حُذف'],
    ['البريد الإلكتروني', 'a@example.com', 'حُذف'],
  ]);
  assert.deepEqual(diffRecords({ password: 'x' }, null), [{ field: '', label: 'السجل', from: 'موجود', to: 'حُذف' }]);
  const older = presentActivity({ action: 'حذف زبون', changes: [{ field: '', label: 'السجل', from: 'موجود', to: 'حُذف' }] });
  assert.deepEqual(older.changes, []);
});

test('headlines say which of two things happened', () => {
  const maintenance = (value) => presentActivity({ action: 'تشغيل أو إيقاف وضع الصيانة', details: [{ key: 'enabled', label: 'مفعّل', value }] }).headline;
  assert.equal(maintenance('نعم'), 'تشغيل وضع الصيانة');
  assert.equal(maintenance('لا'), 'إيقاف وضع الصيانة');
  const stores = presentActivity({ action: 'تشغيل أو إيقاف المتاجر في التطبيق', details: [{ key: 'enabled', label: 'مفعّل', value: 'نعم' }] });
  assert.equal(stores.headline, 'تشغيل المتاجر في التطبيق');

  const undo = presentActivity({ action: 'التراجع عن دفع أو تصفير', message: 'تم التراجع عن تصفير 2 شيكل للسائق ياسر صرصور (158105268443)' });
  assert.equal(undo.headline, 'التراجع عن تصفير 2 شيكل للسائق ياسر صرصور (158105268443)');
  // Without the server's answer (an older line), the route's name stays.
  assert.equal(presentActivity({ action: 'التراجع عن دفع أو تصفير' }).headline, 'التراجع عن دفع أو تصفير');

  const store = presentActivity({
    action: 'تجميد أو تفعيل متجر',
    target: { kind: 'store', id: 's1', label: 'متجر الأمل' },
    changes: [{ field: 'status', label: 'الحالة', from: 'نشط', to: 'مجمّد' }],
  });
  assert.match(store.headline, /^تجميد /);
});

// ------------------------------------------------------------------
// The card in the dashboard (staff.js)
// ------------------------------------------------------------------
function cards() {
  const start = staffJs.indexOf('  // Every line in full');
  const end = staffJs.indexOf('  const SUBJECT_ICONS');
  assert.ok(start > 0 && end > start, 'card code found');
  const context = {
    Intl,
    adminTimeFormat: '24h',
    escapeHtml: (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    formatDisplayDate: (value) => new Date(value).toISOString().slice(0, 10).split('-').reverse().join('/'),
    formatDisplayTime: (value) => new Date(value).toISOString().slice(11, 16),
    shown: (value) => (value === null || value === undefined || value === '' ? '—' : String(value)),
    icon: () => '<i></i>',
    count: (n, one, two, few) => (n === 1 ? one : n === 2 ? two : `${n} ${few}`),
    dayLabel: (value) => new Date(value).toISOString().slice(0, 10),
  };
  vm.createContext(context);
  vm.runInContext(staffJs.slice(start, end), context);
  return context;
}

const LINE = {
  at: '2026-12-11T21:34:00.000Z',
  actorName: 'محمد طه',
  headline: 'تعديل بيانات السائق Test Provider (68409605541)',
  tone: 'ok',
  changes: [{ label: 'البريد الإلكتروني', from: 'old@example.com', to: 'new@example.com' }],
  details: [{ label: 'السبب', value: 'طلب السائق' }],
  device: 'Edge على Windows',
};

test('a card shows the day, the date, the time, who, and each field before and after, unfolded', () => {
  const html = cards().activityEntry(LINE);
  assert.match(html, /11\/12\/2026/);
  // Palestine time, to the second.
  assert.match(html, /23:34:00/);
  assert.match(html, /(الجمعة|السبت)/, 'the day of the week');
  assert.match(html, /مين:<\/span> <strong class="activity-actor">محمد طه<\/strong> \(موظف\)/);
  assert.match(html, /<th scope="col">قبل<\/th><th scope="col">بعد<\/th>/);
  assert.match(html, /<td class="activity-from">old@example.com<\/td>\s*<td class="activity-to">new@example.com<\/td>/);
  assert.match(html, /<dt>السبب:<\/dt><dd>طلب السائق<\/dd>/);
  assert.match(html, /من جهاز: Edge على Windows/);
  assert.match(html, /class="activity-result" data-result="ok">تمّ</);
  assert.doesNotMatch(html, /<details/, 'nothing folded');
});

test('the owner is named as such; a failed action says why and that nothing changed', () => {
  const page = cards();
  assert.match(page.activityEntry({ ...LINE, actorName: 'Swifora Admin', actorIsOwner: true }), /\(المدير\)/);
  const failed = page.activityEntry({ ...LINE, tone: 'failed', changes: [], details: [], note: 'السبب: كلمة المرور قصيرة' });
  assert.match(failed, /data-result="failed">ما نجح</);
  assert.match(failed, /السبب: كلمة المرور قصيرة\. ما تغيّر شيء\./);
  const denied = page.activityEntry({ ...LINE, tone: 'denied', changes: [], details: [], note: 'ليس لديه صلاحية: حذف سائق' });
  assert.match(denied, /انمنع: مش مسموح إله/);
});

test('every line is its own card with its own time to the second; a day starts with its heading', () => {
  const wrong = (minute) => ({
    at: `2026-12-11T21:${minute}:07.000Z`, actorName: 'محمد طه', headline: 'محاولة دخول برمز تحقق خاطئ — لم ينجح', tone: 'failed', changes: [], details: [],
  });
  const html = cards().entriesByDay([wrong('28'), wrong('27'), wrong('26'), { ...LINE, at: '2026-12-11T21:20:00.000Z' }]);
  assert.equal((html.match(/<article/g) || []).length, 4, 'nothing folded away');
  for (const minute of ['28', '27', '26']) assert.match(html, new RegExp(`23:${minute}:07`));
  assert.equal((html.match(/class="activity-day"/g) || []).length, 1);
});

test('an opening counted again on its line says how many times, from when to when', () => {
  const html = cards().activityEntry({
    ...LINE, changes: [], details: [], at: '2026-12-11T21:30:05.000Z', lastAt: '2026-12-11T21:33:41.000Z', repeats: 2,
  });
  assert.match(html, /3 مرات، من 23:30:05 لـ 23:33:41/);
  assert.doesNotMatch(cards().activityEntry({ ...LINE, repeats: 0 }), /activity-repeat/);
});

test('a typed day is read as day/month/year; a wrong one is refused', () => {
  const start = staffJs.indexOf('  function isoDay(');
  const end = staffJs.indexOf('\n  }\n', start) + 4;
  const context = {};
  vm.createContext(context);
  vm.runInContext(staffJs.slice(start, end), context);
  assert.equal(context.isoDay('13/12/2026'), '2026-12-13');
  assert.equal(context.isoDay(' 3-1-2027 '), '2027-01-03');
  assert.equal(context.isoDay(''), '');
  assert.equal(context.isoDay('31/02/2026'), null);
  assert.equal(context.isoDay('2026-12-13'), null);
});

test('the page has the quick days, and the rest of the filters folded under one line', () => {
  for (const range of ['today', 'yesterday', 'week', 'all']) {
    assert.match(view, new RegExp(`data-staff-action="activity-range" data-range="${range}"`));
  }
  assert.match(view, /<details class="activity-more-filters">/);
  assert.match(view, /id="activityFrom" inputmode="numeric" dir="ltr"/);
  assert.doesNotMatch(view, /type="date" id="activity/, 'the browser\'s date box showed broken letters in Arabic');
  assert.match(staffJs, /else if \(action === 'activity-range'\) setRange\(button\.dataset\.range\);/);
});

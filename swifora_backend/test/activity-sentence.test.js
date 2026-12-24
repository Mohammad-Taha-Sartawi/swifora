// The staff activity log in plain words (owner request 2026-12-04): each
// line says exactly what was done on exactly which record, with the one fact
// that matters; a refused attempt is red and says what the account lacked;
// lines are grouped by the record they are about.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  QUIET_ACTIONS,
  SUBJECT_TYPES,
  describeActivity,
  detailsBesideChanges,
  notQuietFilter,
  subjectOf,
} = require('../src/services/activitySentence');
const { presentActivity } = require('../src/services/staffActivity');

const AHMAD = { kind: 'driver', id: '64b000000000000000000001', label: 'سائق: أحمد علي (62014)' };
const SARA = { kind: 'user', id: '64b000000000000000000002', label: 'زبون: سارة محمود (52017)' };
const line = (fields) => ({ success: true, denied: false, view: false, changes: [], details: [], ...fields });

test('freezing and activating say which of the two, on whom, and why', () => {
  const frozen = describeActivity(line({
    action: 'تجميد أو تفعيل سائق',
    target: AHMAD,
    changes: [
      { field: 'status', label: 'حالة الحساب', from: 'نشط', to: 'مجمّد' },
      { field: 'freezeReason', label: 'سبب التجميد', from: '—', to: 'شكوى من زبون' },
    ],
  }));
  assert.equal(frozen.headline, 'تجميد حساب السائق أحمد علي (62014)');
  assert.equal(frozen.note, 'السبب: شكوى من زبون');
  assert.equal(frozen.icon, 'lock');
  assert.equal(frozen.tone, 'ok');

  const activated = describeActivity(line({
    action: 'تجميد أو تفعيل سائق',
    target: AHMAD,
    changes: [
      { field: 'status', label: 'حالة الحساب', from: 'مجمّد', to: 'نشط' },
      { field: 'freezeReason', label: 'سبب التجميد', from: 'شكوى من زبون', to: '—' },
    ],
  }));
  assert.equal(activated.headline, 'تفعيل حساب السائق أحمد علي (62014)');
  assert.equal(activated.note, 'كان مجمّداً بسبب: شكوى من زبون');

  const customer = describeActivity(line({
    action: 'تجميد أو تفعيل مستخدم',
    target: SARA,
    changes: [{ field: 'status', label: 'حالة الحساب', from: 'نشط', to: 'مجمّد' }],
  }));
  assert.equal(customer.headline, 'تجميد حساب الزبون سارة محمود (52017)');
  assert.equal(customer.note, '');
});

test('availability, the badge, payments and the platform commission read as what happened', () => {
  assert.equal(describeActivity(line({
    action: 'تغيير توفر سائق', target: AHMAD,
    changes: [{ field: 'isAvailable', label: 'متاح', from: 'نعم', to: 'لا' }],
  })).headline, 'إيقاف استقبال الطلبات عند السائق أحمد علي (62014)');
  assert.equal(describeActivity(line({
    action: 'تغيير توفر سائق', target: AHMAD, details: [{ key: 'available', label: 'متاح', value: 'نعم' }],
  })).headline, 'تشغيل استقبال الطلبات عند السائق أحمد علي (62014)');

  assert.equal(describeActivity(line({
    action: 'تغيير شارة توثيق سائق', target: AHMAD,
    changes: [{ field: 'accountVerified', label: 'موثّق', from: 'لا', to: 'نعم' }],
  })).headline, 'منح شارة التوثيق للسائق أحمد علي (62014)');
  assert.equal(describeActivity(line({
    action: 'تغيير شارة توثيق مستخدم', target: SARA,
    changes: [{ field: 'accountVerified', label: 'موثّق', from: 'نعم', to: 'لا' }],
  })).headline, 'إزالة شارة التوثيق عن الزبون سارة محمود (52017)');

  const paid = describeActivity(line({
    action: 'تسجيل دفع مستحقات سائق', target: AHMAD,
    details: [{ key: 'amount', label: 'المبلغ', value: '38.00 ₪' }],
  }));
  assert.equal(paid.headline, 'تسجيل دفع مستحقات السائق أحمد علي (62014)');
  assert.equal(paid.note, 'المبلغ: 38.00 ₪');
  assert.equal(paid.icon, 'money-bill-wave');

  assert.equal(describeActivity(line({
    action: 'تغيير عمولة المنصة',
    target: { kind: '', id: '', label: '' },
    details: [{ key: 'type', label: 'النوع', value: 'percent' }, { key: 'value', label: 'القيمة', value: '12' }],
  })).headline, 'تغيير عمولة المنصة إلى 12%');
  assert.equal(describeActivity(line({
    action: 'تغيير عمولة المنصة',
    target: { kind: '', id: '', label: '' },
    details: [{ key: 'type', label: 'النوع', value: 'fixed' }, { key: 'value', label: 'القيمة', value: '3' }],
  })).headline, 'تغيير عمولة المنصة إلى 3.00 ₪ لكل طلب');
});

test('any other action names its record instead of the generic word', () => {
  assert.equal(describeActivity(line({ action: 'حذف سائق', target: AHMAD })).headline, 'حذف السائق أحمد علي (62014)');
  assert.equal(describeActivity(line({
    action: 'تعديل طلب', target: { kind: 'order', id: '64b0000000000000000000a1', label: 'طلب #000000a1' },
  })).headline, 'تعديل الطلب #000000a1');
  assert.equal(describeActivity(line({
    action: 'حذف إعلان', target: { kind: 'ad', id: '64b0000000000000000000b1', label: 'إعلان: خصم الشتاء' },
  })).headline, 'حذف الإعلان «خصم الشتاء»');
  // A record whose name was not kept is still called by its kind.
  assert.equal(describeActivity(line({
    action: 'حذف سائق', target: { kind: 'driver', id: '64b000000000000000000009', label: '#00000009' },
  })).headline, 'حذف السائق');
  // What changed, in words, with what it was.
  const edited = describeActivity(line({
    action: 'تعديل بيانات سائق', target: AHMAD,
    changes: [{ field: 'phone', label: 'الهاتف', from: '0599123456', to: '0599888777' }],
  }));
  assert.equal(edited.headline, 'تعديل بيانات السائق أحمد علي (62014)');
  assert.equal(edited.note, 'الهاتف: 0599888777 (كان 0599123456)');
  // A new record has no "before": its name is already in the sentence.
  assert.equal(describeActivity(line({
    action: 'إنشاء حساب موظف',
    target: { kind: 'staff', id: '64b0000000000000000000c1', label: 'رنا خليل (rana@example.test)' },
    changes: [{ field: 'fullName', label: 'الاسم', from: '—', to: 'رنا خليل' }],
  })).note, '');
});

test('a refused attempt is red, starts "حاول:" and says what the account lacked', () => {
  const refused = describeActivity(line({ action: 'تجميد أو تفعيل سائق', target: AHMAD, success: false, denied: true }),
    { needs: 'تجميد وتفعيل السائقين' });
  assert.equal(refused.tone, 'denied');
  assert.equal(refused.icon, 'ban');
  assert.match(refused.headline, /^حاول: /);
  assert.equal(refused.note, 'ليس لديه صلاحية: تجميد وتفعيل السائقين');
  assert.equal(describeActivity(line({ action: 'حذف موظف', denied: true, success: false })).note, 'هذا للمدير فقط');

  // The same through what the log page receives.
  const shown = presentActivity(line({
    action: 'حذف سائق', permission: 'drivers.delete', target: AHMAD, success: false, denied: true,
  }));
  assert.equal(shown.tone, 'denied');
  assert.equal(shown.headline, 'حاول: حذف السائق أحمد علي (62014)');
  assert.match(shown.note, /^ليس لديه صلاحية: /);
});

test('a failed action says so and why, in the words the account was told', () => {
  const failed = describeActivity(line({
    action: 'تسجيل دفع مستحقات سائق', target: AHMAD, success: false,
    message: 'تغيّرت مستحقات هذا السائق للتو',
  }));
  assert.equal(failed.tone, 'failed');
  assert.equal(failed.headline, 'تسجيل دفع مستحقات السائق أحمد علي (62014) — لم ينجح');
  assert.equal(failed.note, 'السبب: تغيّرت مستحقات هذا السائق للتو');
  // A technical message is not shown as a reason.
  assert.equal(describeActivity(line({ action: 'حذف سائق', target: AHMAD, success: false, message: 'E11000 duplicate key' })).note, 'لم ينجح');
});

test('the details leave out what the changes already say', () => {
  const entry = line({
    action: 'تجميد أو تفعيل سائق',
    target: AHMAD,
    changes: [{ field: 'status', label: 'حالة الحساب', from: 'نشط', to: 'مجمّد' }, { field: 'freezeReason', label: 'سبب التجميد', from: '—', to: 'شكوى' }],
    details: [
      { key: 'status', label: 'الحالة', value: 'blocked' },
      { key: 'reason', label: 'السبب', value: 'شكوى' },
      { key: 'amount', label: 'المبلغ', value: '5.00 ₪' },
    ],
  });
  assert.deepEqual(detailsBesideChanges(entry).map((detail) => detail.key), ['amount']);
  // Without changes, everything sent is kept.
  assert.equal(detailsBesideChanges({ ...entry, changes: [] }).length, 3);
});

test('each line belongs to its record; a line about no record to its action', () => {
  assert.deepEqual(subjectOf(line({ action: 'حذف سائق', target: AHMAD })),
    { key: AHMAD.id, type: 'account', noun: 'السائق أحمد علي (62014)', label: 'السائق أحمد علي (62014)' });
  assert.equal(subjectOf(line({ action: 'تعديل مستخدم', target: SARA })).type, 'account');
  assert.equal(subjectOf(line({ action: 'حذف طلب', target: { kind: 'order', id: 'o1', label: 'طلب #1' } })).type, 'order');
  assert.deepEqual(subjectOf(line({ action: 'تغيير عمولة المنصة', target: { kind: '', id: '', label: '' } })),
    { key: 'topic:تغيير عمولة المنصة', type: 'topic', noun: '', label: 'تغيير عمولة المنصة' });
  assert.equal(describeActivity(line({ action: 'حذف سائق', target: AHMAD })).subject.key, AHMAD.id);

  // Every kind a log line can be about is in one group of the type filter.
  const grouped = Object.values(SUBJECT_TYPES).flat();
  for (const kind of ['driver', 'user', 'order', 'ad', 'report', 'feedback', 'staff', 'invoice']) {
    assert.ok(grouped.includes(kind), kind);
  }
});

test('signing in and opening pages are hidden unless asked for; wrong passwords are not', () => {
  const filter = notQuietFilter();
  assert.deepEqual(filter.$nor[0], { view: true });
  assert.deepEqual(filter.$nor[1], { action: { $in: QUIET_ACTIONS } });
  assert.ok(QUIET_ACTIONS.includes('تسجيل دخول'));
  assert.equal(QUIET_ACTIONS.some((action) => /محاولة|إيقاف الدخول/.test(action)), false);
});

test('money settings, a put-off freeze and a payment by hand say the whole of it', () => {
  const setting = describeActivity(line({
    action: 'تغيير أقل سعر توصيل وأزرار الأسعار',
    message: 'أسعار التوصيل: أقل سعر توصيل من «9 ₪» إلى «10 ₪»',
  }));
  assert.equal(setting.headline, 'أسعار التوصيل: أقل سعر توصيل من «9 ₪» إلى «10 ₪»');
  const put = describeActivity(line({ action: 'تأجيل تجميد سائق أو إلغاء التأجيل', target: AHMAD, message: 'تأجّل تجميد السائق أحمد علي لحد الأحد.' }));
  assert.deepEqual([put.headline, put.icon], ['تأجّل تجميد السائق أحمد علي لحد الأحد', 'hourglass-half']);
  // Refused: its name, and why.
  const refused = describeActivity(line({ action: 'تأجيل تجميد سائق أو إلغاء التأجيل', target: AHMAD, success: false, message: 'ما عليه إشي.' }));
  assert.match(refused.headline, /لم ينجح$/);
  assert.equal(refused.note, 'السبب: ما عليه إشي.');
  const paid = describeActivity(line({
    action: 'تسجيل دفع مستحقات سائق',
    target: AHMAD,
    details: [{ key: 'payVia', label: 'كيف وصلت الدفعة', value: 'كاش' }, { key: 'amount', label: 'المبلغ', value: '12.00 ₪' }],
  }));
  assert.equal(paid.note, 'المبلغ: 12.00 ₪ · كاش');
});

// What the staff log and the rights page show in the words of today, while
// the names stored in the log stay as they are (services/clearWords.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { clearWords } = require('../src/services/clearWords');
const { PERMISSION_GROUPS } = require('../src/services/adminPermissions');

test('an action reads in the words of today, with its joined letters', () => {
  assert.equal(clearWords('تصفير عمولة سائق'), 'مسامحة سائق باللي عليه');
  assert.equal(clearWords('تسجيل دفع مستحقات السائق أحمد علي (62014)'), 'تسجيل دفع اللي على السائق أحمد علي (62014)');
  assert.equal(clearWords('إضافة قالب صلاحيات'), 'إضافة قالب جاهز لشو مسموح للموظف');
  assert.equal(clearWords('عرض أنواع أقسام المتاجر'), 'عرض أنواع المتاجر');
  assert.doesNotMatch(clearWords('إلغاء شارة الحساب الموثّق'), /شارة|الموثّق/);
});

test('what a person wrote stays as they wrote it, and what is not text is left alone', () => {
  assert.equal(clearWords('سبب «تصفير عمولة سائق»'), 'سبب «تصفير عمولة سائق»');
  for (const value of ['', null, undefined, 5]) assert.equal(clearWords(value), value);
});

test('said twice, it says the same: nothing is changed again', () => {
  const labels = JSON.stringify(PERMISSION_GROUPS || []).match(/[\u0600-\u06ff][^"]*/g) || [];
  for (const label of labels) assert.equal(clearWords(clearWords(label)), clearWords(label), label);
});

test('an alert to the team sends to a page by the name it has now, and shows no formal words', () => {
  const alerts = fs.readFileSync(path.join(__dirname, '../src/services/adminAlerts.js'), 'utf8');
  const page = fs.readFileSync(path.join(__dirname, '../src/views/admin/index.ejs'), 'utf8');
  const texts = [...alerts.matchAll(/title: '([^']*)', body: '([^']*)'/g)].map((found) => `${found[1]} ${found[2]}`);
  assert.ok(texts.length > 20);
  for (const text of texts) {
    for (const [, name] of text.matchAll(/افتح «([^»]+)»|شوف «([^»]+)»/g)) {
      if (name) assert.ok(page.includes(`name: '${name}'`), `${name}: no such page`);
    }
    assert.doesNotMatch(text, /المنصة|المسؤول|ينتظر|إن لم|لم يؤكد|بلاغ/, text);
  }
});

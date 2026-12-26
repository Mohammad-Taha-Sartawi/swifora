// What the staff log and the rights page show in the words of today, while
// the names stored in the log stay as they are (services/clearWords.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { clearWords } = require('../src/services/clearWords');
const { PERMISSION_GROUPS } = require('../src/services/adminPermissions');

test('an action reads in the words of today, with its joined letters', () => {
  assert.equal(clearWords('تصفير عمولة سائق'), 'مسامحة سائق باللي عليه');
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

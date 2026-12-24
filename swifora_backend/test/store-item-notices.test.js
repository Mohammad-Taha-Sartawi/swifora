// What the store and the activity log read when the team changes an item
// (services/storeItemNotices.js; the owner, 2026-12-24).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { itemFacts, logChanges, newItemChanges, noticeOf, shekels } = require('../src/services/storeItemNotices');
const { originalWords } = require('../src/services/noticeTexts');

/** What the store reads of [facts] about the item called [name]. */
function noticeWords(facts, name) {
  const { notice, parts } = noticeOf(facts, name);
  return originalWords(notice, parts);
}

const item = (over = {}) => ({
  name: 'كعك', price: 5, categoryName: 'معجنات', status: 'available', sellBy: 'piece', unit: '', description: '', optionGroups: [], ...over,
});
const size = (...options) => [{ name: 'الحجم', max: 1, options: options.map(([name, price]) => ({ name, price })) }];

test('only what differs is a fact, with its old and new text', () => {
  assert.deepEqual(itemFacts(item(), item()), []);
  assert.deepEqual(itemFacts(item(), item({ price: 6.5, optionGroups: size(['كبير', 2], ['صغير', 0]) })), [
    { field: 'price', from: '5 ₪', to: '6.50 ₪' },
    { field: 'options', from: '', to: 'الحجم: كبير (+2 ₪)، صغير' },
  ]);
  assert.equal(shekels(12), '12 ₪');
});

test('the log keeps both sides, and a dash for nothing', () => {
  assert.deepEqual(logChanges(itemFacts(item({ description: 'سمسم' }), item({ sellBy: 'weight', unit: 'كيلو' }))), [
    { field: 'sale', label: 'طريقة البيع', from: 'بالحبة', to: 'بالوزن (السعر للكيلو)' },
    { field: 'description', label: 'الوصف', from: 'سمسم', to: '—' },
  ]);
  assert.deepEqual(newItemChanges(item()).map((change) => change.field), ['name', 'price', 'category', 'status', 'sale']);
  const long = logChanges([{ field: 'options', from: '', to: 'خ'.repeat(5000) }]);
  assert.ok(long[0].to.length <= 301);
});

test('several changes of one item read as one sentence, from the first value to the last', () => {
  const facts = [
    { field: 'price', from: '5 ₪', to: '6 ₪' },
    { field: 'price', from: '6 ₪', to: '7 ₪' },
    { field: 'status', from: 'متوفر', to: 'نفد' },
    { field: 'picture', from: '', to: 'added' },
    { field: 'picture', from: '', to: 'added' },
  ];
  assert.equal(noticeWords(facts, 'كعك').body, 'عدّل فريق Swifora «كعك»: السعر صار 7 ₪ (كان 5 ₪)، وصار «نفد»، وانضافت صورتين.');
  // Under the name the store knows.
  assert.match(noticeWords([{ field: 'name', from: 'كعك', to: 'كعك القدس' }], 'كعك القدس').body, /«كعك»: الاسم صار «كعك القدس»/);
  // Changed and changed back.
  assert.equal(noticeWords([{ field: 'status', from: 'متوفر', to: 'نفد' }, { field: 'status', from: 'نفد', to: 'متوفر' }], 'كعك').body, 'رجّع فريق Swifora «كعك» زي ما كان.');
});

test('a new item changed in its first minutes is still one «added», as it is now', () => {
  const facts = [
    { field: 'created', from: '', to: { category: 'معجنات', price: '5 ₪' } },
    { field: 'price', from: '5 ₪', to: '6 ₪' },
    { field: 'picture', from: '', to: 'added' },
  ];
  assert.deepEqual(noticeWords(facts, 'كعك'), {
    title: 'أضفنا صنفاً لقائمتك',
    body: 'أضاف فريق Swifora «كعك» لقسم «معجنات» بسعر 6 ₪، وانضافت صورة.',
  });
});

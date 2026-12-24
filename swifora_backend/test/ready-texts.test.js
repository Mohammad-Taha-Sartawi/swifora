'use strict';

// The ready reasons and messages as the owner keeps them (services/
// readyTexts.js): what may be saved, what is offered, and what the money
// words mean.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { LISTS, PARTS } = require('../src/services/readyTextLists');
const ready = require('../src/services/readyTexts');
const { reasonForStaff } = require('../src/services/moneyVisibility');
const { readyTextsPage } = require('./readyTextsPage');

const asTyped = (key, saved = {}) => ready.pageOf(saved).lists.find((list) => list.key === key).items
  .map(({ id, label, text, hidden }) => ({ id, label, text, hidden }));
/** What is saved when [change] is made to the list as it is. */
function edit(key, change, saved = {}) {
  const items = asTyped(key, saved);
  return ready.inputOf(key, change(items) || items);
}
const words = (key, value) => ready.offeredFrom({ [key]: value })[key].map((item) => item.text);

test('every usual text can be saved as it is, and that saves nothing', () => {
  for (const [key, list] of Object.entries(LISTS)) {
    assert.deepEqual(ready.inputOf(key, asTyped(key)), { value: null }, key);
    assert.ok(list.where && list.name && list.items.length > 0, key);
    assert.equal(new Set(list.items.map((item) => item.id)).size, list.items.length, key);
    for (const part of list.parts) assert.ok(PARTS[part], part);
  }
});

test('every window that asks for a ready list asks for one there is', () => {
  const js = path.join(__dirname, '../src/public/js');
  const source = fs.readdirSync(js).map((name) => fs.readFileSync(path.join(js, name), 'utf8')).join('\n');
  const asked = [...source.matchAll(/(?:ready: |readyTexts\(|readyReasonButtons\()'([\w-]+)'/g)].map((match) => match[1]);
  assert.ok(asked.length > 10);
  for (const key of asked) assert.ok(LISTS[key], key);
});

test('changed, added, hidden and in another order: only what differs is kept', () => {
  const { value } = edit('order-cancel', (items) => {
    items[1].text = 'الطلب  مكرر مرتين ';
    items[2].hidden = true;
    return [{ id: '', text: 'سبب جديد' }, ...items];
  });
  assert.match(value[0].id, /^c[0-9a-f]{10}$/);
  assert.deepEqual(value.slice(1), [
    { id: 'r1' }, { id: 'r2', label: 'الطلب مكرر مرتين', text: 'الطلب مكرر مرتين' }, { id: 'r3', hidden: true }, { id: 'r4' },
  ]);
  assert.deepEqual(words('order-cancel', value), ['سبب جديد', 'بطلب من الزبون', 'الطلب مكرر مرتين', 'ما في سائق متاح للطلب']);
  // The added one keeps its name in the next save, and can go.
  const again = edit('order-cancel', (items) => items, { 'order-cancel': value }).value;
  assert.equal(again[0].id, value[0].id);
  assert.equal(edit('order-cancel', (items) => items.slice(1), { 'order-cancel': value }).value.length, 4);
});

test('a usual one that a newer server brings is offered under what the owner kept', () => {
  assert.equal(words('order-cancel', [{ id: 'r2' }, { id: 'gone-from-the-server' }]).length, LISTS['order-cancel'].items.length);
});

test('refused: an empty list where a reason is a must, empty or long or repeated texts, and a usual one left out', () => {
  const hideAll = (items) => { items.forEach((item) => { item.hidden = true; }); };
  assert.match(edit('order-cancel', hideAll).error, /واحد ظاهر/);
  assert.ok(edit('freeze-customer', hideAll).value, 'the reason of a freeze is optional');
  assert.match(edit('picture', (items) => { items[0].text = ' '; }).error, /3 أحرف/);
  assert.match(edit('picture', (items) => { items[0].text = 'ا'.repeat(201); }).error, /200/);
  assert.match(edit('picture', (items) => { items[0].text = items[1].text; }).error, /مرتين/);
  assert.match(edit('picture', (items) => items.slice(1)).error, /ما بينحذف/);
  assert.match(edit('picture', (items) => [...items, ...Array.from({ length: 30 }, (_, i) => ({ id: '', text: `سبب ${i}` }))]).error, /25/);
  assert.match(edit('signup-driver', (items) => { items[0].label = ''; }).error, /اسم قصير/);
  assert.match(edit('picture', (items) => { items[0].text = 'مرحبا {الاسم}'; }).error, /ما فيه أجزاء/);
  assert.ok(ready.inputOf('picture', null).error);
  assert.ok(ready.inputOf('picture', [null]).error);
});

test('the money reason is fixed: staff who may not see money never read it, wherever the owner puts it', () => {
  const unpaid = 'عدم دفع عمولة المنصة';
  const at = (items) => items.find((item) => item.text === unpaid);
  assert.match(edit('freeze-driver', (items) => { Object.assign(at(items), { text: 'ما سكّر حسابه', label: 'x' }); }).error, /ثابت/);
  assert.match(edit('freeze-driver', (items) => { at(items).hidden = true; }).error, /ثابت/);
  const moved = edit('freeze-driver', (items) => [at(items), ...items.filter((item) => item.text !== unpaid)]).value;
  assert.equal(words('freeze-driver', moved)[0], unpaid);
  // Whatever got into the settings, its words stay.
  assert.ok(words('freeze-driver', [{ id: 'r6', text: 'غيره', label: 'غيره', hidden: true }]).includes(unpaid));
  assert.equal(reasonForStaff(unpaid, false), 'السبب مالي: اسأل المدير');
  // One the owner writes about money is said to be read so.
  const [added] = ready.pageOf({ 'freeze-driver': [{ id: 'c1', label: 'عليه ديون', text: 'عليه ديون' }] }).lists.find((list) => list.key === 'freeze-driver').items;
  assert.equal(added.money, true);
  // Said only where it is so: a report's kind is read by everybody.
  assert.ok(ready.pageOf({}).lists.find((list) => list.key === 'report-kinds').items.every((item) => !item.money));
});

test('the messages: the link stays where it must, and one that needs it is offered only with it', () => {
  assert.match(edit('message-confirm', (items) => { items[0].text = 'بدون رابط'; }).error, /رابط_التأكيد/);
  assert.match(edit('message-accepted-store', (items) => { items[0].hidden = true; }).error, /لازم يضل ظاهر/);
  assert.match(edit('message-accepted-store', (items) => { items[0].text = 'أهلاً'; }).error, /لازم يضل بالنص: \{رابط_التأكيد\}/);
  assert.match(edit('message-accepted-store', (items) => { items[1].text = 'أهلاً {الهوية}'; }).error, /مش معروف/);

  const { value } = edit('message-accepted-store', (items) => {
    items[1].text = 'يا هلا {الاسم}\nمتجرك جاهز';
    return [items[1], items[0], items[2]].concat(items[3], { id: '', label: 'مع الرابط بس', text: 'أكّد: {رابط_التأكيد}' });
  });
  const page = readyTextsPage({ 'message-accepted-store': value });
  const vm = require('node:vm');
  const context = vm.createContext(page);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/public/js/signup-message.js'), 'utf8'), context);
  const texts = (contact) => context.signupMessageChoices({ role: 'store', outcome: 'approved', ...contact }).map((choice) => choice.text);
  assert.deepEqual([texts({ name: 'رنا' })[0], texts({ name: 'رنا' }).length], ['يا هلا رنا\nمتجرك جاهز', 4]);
  const withLink = texts({ name: '', confirmLink: 'https://api.swifora.com/v?t=1' });
  assert.match(withLink[0], /^أهلاً، .*https:\/\/api\.swifora\.com\/v\?t=1/);
  assert.equal(withLink[1], 'أكّد: https://api.swifora.com/v?t=1');
  assert.equal(withLink[2], 'يا هلا\nمتجرك جاهز');
});

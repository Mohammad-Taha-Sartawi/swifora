// Each تسوّق section gives its stores their own add-item form (the owner,
// 2026-12-18): the kind is guessed from the section's name until staff pick
// one. The 29 sections live on 2026-12-18 must each get theirs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { guessKind, kindOf, isKind, sellsByWeight, kindChoices } = require('../src/services/sectionKinds');

const LIVE = {
  'مطاعم': 'restaurant',
  'سوبرماركت وبقالة': 'grocery',
  'خضار وفواكه': 'produce',
  'مخابز ومعجنات': 'bakery',
  'حلويات': 'sweets',
  'صيدليات': 'pharmacy',
  'لحوم ودواجن': 'meat',
  'قهوة وكافيهات': 'coffee',
  'عصائر ومشروبات': 'juice',
  'محامص ومكسرات': 'roastery',
  'ألبان وأجبان': 'dairy',
  'أسماك': 'fish',
  'مياه وغاز': 'water_gas',
  'بهارات وعطارة': 'spices',
  'ملابس وأحذية': 'clothes',
  'إلكترونيات وجوالات': 'electronics',
  'أدوات منزلية ومنظفات': 'household',
  'عطور وتجميل': 'perfume',
  'مستلزمات أطفال وألعاب': 'kids',
  'هدايا وإكسسوارات': 'gifts',
  'مكتبات وقرطاسية': 'stationery',
  'ساعات ومجوهرات': 'jewelry',
  'بصريات ونظارات': 'optics',
  'ورود ونباتات': 'flowers',
  'أثاث ومفروشات': 'furniture',
  'أدوات بناء وعدة': 'building',
  'رياضة ولياقة': 'sports',
  'مستلزمات حيوانات أليفة': 'pets',
  'قطع سيارات': 'car_parts',
};

test('every live section gets its own form from its name', () => {
  for (const [name, kind] of Object.entries(LIVE)) assert.equal(guessKind(name), kind, name);
  assert.equal(new Set(Object.values(LIVE)).size, 29);
});

test('a name no word fits gets the neutral form; staff can pick another', () => {
  assert.equal(guessKind('متفرقات'), 'general');
  assert.equal(guessKind(''), 'general');
  assert.equal(kindOf({ name: 'متفرقات', formKind: 'gifts' }), 'gifts');
  assert.equal(kindOf({ name: 'عطور', formKind: '' }), 'perfume');
  assert.equal(kindOf({ name: 'عطور', formKind: 'nonsense' }), 'perfume');
  assert.equal(isKind('general'), true);
  assert.equal(isKind('rockets'), false);
});

test('only food sold by the kilo may sell by weight: never perfume or clothes', () => {
  const weighed = kindChoices().filter((kind) => kind.weight).map((kind) => kind.id).sort();
  assert.deepEqual(weighed, ['dairy', 'fish', 'meat', 'produce', 'roastery', 'spices', 'sweets']);
  assert.equal(sellsByWeight('perfume'), false);
  assert.equal(sellsByWeight('general'), false);
});

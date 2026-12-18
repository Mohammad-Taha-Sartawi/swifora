// What kind of store a تسوّق section holds (the owner, 2026-12-18: «لكل
// قسم نموذج خاص فيه»): the app shows a store the add-item form of its kind
// (its examples, its ready questions, whether it may sell by weight), so a
// perfume store never sees the butcher's form. Staff pick the kind of each
// section in the dashboard; until they do, it is guessed from the section's
// name, and a name no word fits gets the neutral «عام» form. The app keeps
// the same ids and words (lib/services/store_section_kinds.dart).

/** [id, label in the dashboard, may sell by weight, words in a name]. */
const KINDS = Object.freeze([
  ['restaurant', 'مطاعم', false, ['مطاعم', 'مطعم', 'مشاوي', 'شاورما', 'وجبات', 'restaurant', 'grill']],
  ['grocery', 'سوبرماركت وبقالة', false, ['سوبرماركت', 'سوبر ماركت', 'بقاله', 'ميني ماركت', 'super', 'grocer']],
  ['produce', 'خضار وفواكه', true, ['خضار', 'خضروات', 'فواكه', 'vegetable', 'fruit']],
  ['bakery', 'مخابز ومعجنات', false, ['مخابز', 'مخبز', 'معجنات', 'فطاير', 'بيتزا', 'baker', 'pastr', 'pizza']],
  ['sweets', 'حلويات', true, ['حلويات', 'حلو', 'كنافه', 'sweet', 'dessert', 'cake']],
  ['pharmacy', 'صيدليات', false, ['صيدل', 'pharma']],
  ['meat', 'لحوم ودواجن', true, ['لحوم', 'لحمه', 'ملحمه', 'ملاحم', 'دواجن', 'دجاج', 'meat', 'butcher', 'poultry']],
  ['roastery', 'محامص ومكسرات', true, ['محامص', 'محمص', 'مكسرات', 'roast', 'nut']],
  ['coffee', 'قهوة وكافيهات', false, ['قهوه', 'كافيه', 'كافي', 'coffee', 'cafe']],
  ['juice', 'عصائر ومشروبات', false, ['عصائر', 'عصاير', 'عصير', 'مشروبات', 'juice', 'drink']],
  ['dairy', 'ألبان وأجبان', true, ['البان', 'اجبان', 'جبن', 'dairy', 'cheese']],
  ['fish', 'أسماك', true, ['اسماك', 'سمك', 'fish', 'seafood']],
  ['water_gas', 'مياه وغاز', false, ['مياه', 'غاز', 'water', 'gas']],
  ['spices', 'بهارات وعطارة', true, ['بهارات', 'عطاره', 'عطار', 'spice', 'herb']],
  ['clothes', 'ملابس وأحذية', false, ['ملابس', 'احذيه', 'أحذية', 'cloth', 'shoe', 'fashion']],
  ['electronics', 'إلكترونيات وجوالات', false, ['الكترونيات', 'جوالات', 'موبايل', 'electronic', 'mobile', 'phone']],
  ['household', 'أدوات منزلية ومنظفات', false, ['منزليه', 'منظفات', 'household', 'clean']],
  ['perfume', 'عطور وتجميل', false, ['عطور', 'عطر', 'تجميل', 'مكياج', 'perfume', 'beauty', 'cosmetic']],
  ['kids', 'مستلزمات أطفال وألعاب', false, ['اطفال', 'العاب', 'kid', 'baby', 'toy']],
  ['gifts', 'هدايا وإكسسوارات', false, ['هدايا', 'اكسسوار', 'gift', 'accessor']],
  ['stationery', 'مكتبات وقرطاسية', false, ['مكتبات', 'مكتبه', 'قرطاسيه', 'stationer', 'book']],
  ['jewelry', 'ساعات ومجوهرات', false, ['ساعات', 'مجوهرات', 'ذهب', 'watch', 'jewel']],
  ['optics', 'بصريات ونظارات', false, ['بصريات', 'نظارات', 'optic', 'glasses']],
  ['flowers', 'ورود ونباتات', false, ['ورود', 'زهور', 'نباتات', 'مشتل', 'flower', 'plant']],
  ['furniture', 'أثاث ومفروشات', false, ['اثاث', 'مفروشات', 'furniture']],
  ['building', 'أدوات بناء وعدة', false, ['بناء', 'عده', 'عدد', 'ادوات صحيه', 'hardware', 'tool']],
  ['sports', 'رياضة ولياقة', false, ['رياضه', 'لياقه', 'sport', 'fitness']],
  ['pets', 'مستلزمات حيوانات أليفة', false, ['حيوانات', 'اليفه', 'pet']],
  ['car_parts', 'قطع سيارات', false, ['سيارات', 'قطع غيار', 'car', 'auto']],
]);

const GENERAL = 'general';
const GENERAL_LABEL = 'عام (بدون أمثلة)';

const byId = new Map(KINDS.map(([id, label, weight]) => [id, { id, label, weight }]));

/** A name made comparable: lower case, أ/إ/آ → ا, ة → ه, ى → ي. */
function folded(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

/** The kind a section's [name] suggests, or 'general'. */
function guessKind(name) {
  const text = folded(name);
  if (!text) return GENERAL;
  for (const [id, , , words] of KINDS) {
    if (words.some((word) => text.includes(folded(word)))) return id;
  }
  return GENERAL;
}

const isKind = (value) => value === GENERAL || byId.has(value);

/** A section's kind: the one staff picked, else the one its name suggests. */
function kindOf(section) {
  const picked = section?.formKind;
  return picked && isKind(picked) ? picked : guessKind(section?.name);
}

/** Whether a store of [kind] may sell by weight (food sold by the kilo). */
const sellsByWeight = (kind) => byId.get(kind)?.weight === true;

/** The kinds for the dashboard's list, «عام» last. */
function kindChoices() {
  return [
    ...KINDS.map(([id, label, weight]) => ({ id, label, weight })),
    { id: GENERAL, label: GENERAL_LABEL, weight: false },
  ];
}

module.exports = { GENERAL, folded, guessKind, isKind, kindChoices, kindOf, sellsByWeight };

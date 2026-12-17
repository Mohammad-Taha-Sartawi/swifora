/// Examples for an item's choices, by what the store sells (the owner,
/// 2026-12-17): a clothes shop sees «المقاس» and «اللون», a grill «الكمية»
/// and «مع الوجبة», a bakery «الحجم» and «الإضافات». They fill the ready
/// buttons and stand grey in the empty boxes («مثال: كبيرة»); nothing of
/// them is saved unless the store writes it.
library;

/// A text in Arabic and English.
typedef StoreExampleText = ({String ar, String en});

String storeExampleText(StoreExampleText text, bool arabic) =>
    arabic ? text.ar : text.en;

/// An answer and what it adds to the price.
typedef StoreExampleAnswer = ({StoreExampleText name, double price});

/// A ready question: its button, its name, whether the customer must
/// answer, how many answers they may take, and example answers.
class StoreOptionPreset {
  final StoreExampleText button;
  final StoreExampleText question;
  final bool required;
  final int max;
  final List<StoreExampleAnswer> answers;

  const StoreOptionPreset({
    required this.button,
    required this.question,
    required this.required,
    required this.max,
    required this.answers,
  });
}

/// What a kind of store asks: the help box's example, and its ready
/// questions (the first one's answers also stand in an empty «سؤال آخر»).
class StoreOptionExamples {
  final String id;
  final StoreExampleText intro;
  final List<StoreOptionPreset> presets;

  const StoreOptionExamples({
    required this.id,
    required this.intro,
    required this.presets,
  });
}

StoreExampleAnswer _a(String ar, String en, [double price = 0]) =>
    (name: (ar: ar, en: en), price: price);

const _size = (ar: 'الحجم', en: 'Size');
const _extras = (ar: 'الإضافات', en: 'Extras');
const _weight = (ar: 'الوزن', en: 'Weight');
const _pack = (ar: 'العبوة', en: 'Pack');

final _clothes = StoreOptionExamples(
  id: 'clothes',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب القطعة، مثل «أي مقاس؟» أو «أي لون؟». إذا القطعة مقاس واحد ولون واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the piece, like "Which size?" or "Which colour?". Not needed for one size and one colour.',
  ),
  presets: [
    StoreOptionPreset(
      button: (ar: 'مقاسات', en: 'Sizes'),
      question: (ar: 'المقاس', en: 'Size'),
      required: true,
      max: 1,
      answers: [_a('S', 'S'), _a('M', 'M'), _a('L', 'L'), _a('XL', 'XL', 5)],
    ),
    StoreOptionPreset(
      button: (ar: 'ألوان', en: 'Colours'),
      question: (ar: 'اللون', en: 'Colour'),
      required: true,
      max: 1,
      answers: [_a('أسود', 'Black'), _a('أبيض', 'White'), _a('كحلي', 'Navy')],
    ),
  ],
);

final _bakery = StoreOptionExamples(
  id: 'bakery',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب الصنف، مثل «أي حجم؟» أو «بدك إضافات؟». إذا الصنف إله سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the item, like "Which size?" or "Any extras?". Not needed for an item with one price.',
  ),
  presets: [
    StoreOptionPreset(
      button: (ar: 'أحجام', en: 'Sizes'),
      question: _size,
      required: true,
      max: 1,
      answers: [
        _a('صغيرة', 'Small'),
        _a('وسط', 'Medium', 3),
        _a('كبيرة', 'Large', 6),
      ],
    ),
    StoreOptionPreset(
      button: (ar: 'إضافات', en: 'Extras'),
      question: _extras,
      required: false,
      max: 3,
      answers: [
        _a('جبنة زيادة', 'Extra cheese', 3),
        _a('زعتر', 'Thyme', 1),
        _a('سجق', 'Sausage', 4),
      ],
    ),
  ],
);

final _grill = StoreOptionExamples(
  id: 'grill',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب الوجبة، مثل «كم الكمية؟» أو «شو بدك معها؟». إذا الوجبة إلها سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the meal, like "How much?" or "What with it?". Not needed for a meal with one price.',
  ),
  presets: [
    StoreOptionPreset(
      button: (ar: 'الكمية', en: 'Amount'),
      question: (ar: 'الكمية', en: 'Amount'),
      required: true,
      max: 1,
      answers: [
        _a('ربع كيلو', 'Quarter kilo'),
        _a('نص كيلو', 'Half kilo', 35),
        _a('كيلو', 'Kilo', 100),
      ],
    ),
    StoreOptionPreset(
      button: (ar: 'إضافات', en: 'Extras'),
      question: (ar: 'مع الوجبة', en: 'With the meal'),
      required: false,
      max: 4,
      answers: [
        _a('ثومية', 'Garlic sauce', 2),
        _a('بطاطا', 'Fries', 8),
        _a('خبز زيادة', 'Extra bread', 1),
        _a('سلطة', 'Salad', 5),
      ],
    ),
  ],
);

final _sweets = StoreOptionExamples(
  id: 'sweets',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب الصنف، مثل «كم الوزن؟» أو «بدك تغليف؟». إذا الصنف إله سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the item, like "What weight?" or "Gift wrap?". Not needed for an item with one price.',
  ),
  presets: [
    StoreOptionPreset(
      button: _weight,
      question: _weight,
      required: true,
      max: 1,
      answers: [_a('نص كيلو', 'Half kilo'), _a('كيلو', 'Kilo', 40)],
    ),
    StoreOptionPreset(
      button: (ar: 'إضافات', en: 'Extras'),
      question: _extras,
      required: false,
      max: 3,
      answers: [
        _a('شمعة', 'Candle', 2),
        _a('كرت تهنئة', 'Greeting card', 5),
        _a('تغليف هدية', 'Gift wrap', 8),
      ],
    ),
  ],
);

final _drinks = StoreOptionExamples(
  id: 'drinks',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب المشروب، مثل «أي حجم؟» أو «كم سكر؟». إذا المشروب إله سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the drink, like "Which size?" or "How much sugar?". Not needed for a drink with one price.',
  ),
  presets: [
    StoreOptionPreset(
      button: (ar: 'أحجام', en: 'Sizes'),
      question: _size,
      required: true,
      max: 1,
      answers: [
        _a('صغير', 'Small'),
        _a('وسط', 'Medium', 3),
        _a('كبير', 'Large', 5),
      ],
    ),
    StoreOptionPreset(
      button: (ar: 'السكر', en: 'Sugar'),
      question: (ar: 'السكر', en: 'Sugar'),
      required: true,
      max: 1,
      answers: [_a('بدون', 'None'), _a('وسط', 'Medium'), _a('زيادة', 'Extra')],
    ),
  ],
);

final _grocery = StoreOptionExamples(
  id: 'grocery',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب المنتج، مثل «أي عبوة؟» أو «أي نكهة؟». إذا المنتج إله سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the product, like "Which pack?" or "Which flavour?". Not needed for a product with one price.',
  ),
  presets: [
    StoreOptionPreset(
      button: _pack,
      question: _pack,
      required: true,
      max: 1,
      answers: [
        _a('حبة', 'One'),
        _a('كرتونة 6', 'Box of 6', 20),
        _a('كرتونة 12', 'Box of 12', 38),
      ],
    ),
    StoreOptionPreset(
      button: (ar: 'النكهة', en: 'Flavour'),
      question: (ar: 'النكهة', en: 'Flavour'),
      required: true,
      max: 1,
      answers: [
        _a('أصلي', 'Original'),
        _a('ليمون', 'Lemon'),
        _a('فراولة', 'Strawberry'),
      ],
    ),
  ],
);

final _byWeight = StoreOptionExamples(
  id: 'byWeight',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب الصنف، مثل «كم الوزن؟» أو «كيف بدك إياه؟». إذا الصنف إله سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the item, like "What weight?" or "How do you want it?". Not needed for an item with one price.',
  ),
  presets: [
    StoreOptionPreset(
      button: _weight,
      question: _weight,
      required: true,
      max: 1,
      answers: [
        _a('نص كيلو', 'Half kilo'),
        _a('كيلو', 'Kilo', 30),
        _a('2 كيلو', '2 kilos', 60),
      ],
    ),
    StoreOptionPreset(
      button: (ar: 'التجهيز', en: 'Preparation'),
      question: (ar: 'التجهيز', en: 'Preparation'),
      required: false,
      max: 1,
      answers: [
        _a('صحيح', 'Whole'),
        _a('مقطّع', 'Cut'),
        _a('مفروم', 'Minced', 2),
      ],
    ),
  ],
);

final _pharmacy = StoreOptionExamples(
  id: 'pharmacy',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب المنتج، مثل «أي عبوة؟» أو «أي حجم؟». إذا المنتج إله سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the product, like "Which pack?" or "Which size?". Not needed for a product with one price.',
  ),
  presets: [
    StoreOptionPreset(
      button: _pack,
      question: _pack,
      required: true,
      max: 1,
      answers: [_a('شريط', 'Strip'), _a('علبة كاملة', 'Full box', 15)],
    ),
    StoreOptionPreset(
      button: (ar: 'الحجم', en: 'Size'),
      question: _size,
      required: true,
      max: 1,
      answers: [_a('100 مل', '100 ml'), _a('200 مل', '200 ml', 12)],
    ),
  ],
);

final _general = StoreOptionExamples(
  id: 'general',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب الصنف، مثل «أي حجم؟» أو «أي لون؟». إذا الصنف إله سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the item, like "Which size?" or "Which colour?". Not needed for an item with one price.',
  ),
  presets: [
    StoreOptionPreset(
      button: (ar: 'أحجام', en: 'Sizes'),
      question: _size,
      required: true,
      max: 1,
      answers: [
        _a('صغير', 'Small'),
        _a('وسط', 'Medium', 5),
        _a('كبير', 'Large', 10),
      ],
    ),
    StoreOptionPreset(
      button: (ar: 'ألوان', en: 'Colours'),
      question: (ar: 'اللون', en: 'Colour'),
      required: true,
      max: 1,
      answers: [_a('أسود', 'Black'), _a('أبيض', 'White'), _a('أزرق', 'Blue')],
    ),
  ],
);

/// Words in a section's name and the examples they bring, checked in
/// order (the store's sections, 2026-12-17: «مطاعم»، «ملابس وأحذية»...).
final _byWords = <(List<String>, StoreOptionExamples)>[
  (['ملابس', 'أحذية', 'احذية', 'رياضة', 'cloth', 'shoe', 'sport'], _clothes),
  (['مخابز', 'معجنات', 'فطائر', 'بيتزا', 'baker', 'pastr', 'pizza'], _bakery),
  (['مطاعم', 'مطعم', 'مشاوي', 'شاورما', 'restaurant', 'grill'], _grill),
  (['حلويات', 'حلو', 'sweet', 'dessert', 'cake'], _sweets),
  (
    [
      'قهوة',
      'كافيه',
      'كافي',
      'عصائر',
      'مشروبات',
      'coffee',
      'cafe',
      'juice',
      'drink',
    ],
    _drinks,
  ),
  (
    [
      'لحوم',
      'دواجن',
      'أسماك',
      'اسماك',
      'خضار',
      'فواكه',
      'محامص',
      'مكسرات',
      'بهارات',
      'عطارة',
      'meat',
      'fish',
      'vegetable',
      'fruit',
      'nut',
      'spice',
    ],
    _byWeight,
  ),
  (['صيدل', 'عطور', 'تجميل', 'pharma', 'perfume', 'beauty'], _pharmacy),
  (
    [
      'سوبرماركت',
      'بقالة',
      'ألبان',
      'البان',
      'مياه',
      'غاز',
      'منظفات',
      'منزلية',
      'super',
      'grocer',
      'dairy',
      'water',
    ],
    _grocery,
  ),
];

/// The examples for a store in [sectionName]; general ones (الحجم، اللون)
/// when no word fits or it has no section yet.
StoreOptionExamples storeOptionExamplesFor(String sectionName) {
  final name = sectionName.trim().toLowerCase();
  if (name.isNotEmpty) {
    for (final (words, examples) in _byWords) {
      if (words.any(name.contains)) return examples;
    }
  }
  return _general;
}

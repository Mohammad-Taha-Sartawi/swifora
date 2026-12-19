/// Each تسوّق section gives its stores their own add-item form (the owner,
/// 2026-12-17, then 2026-12-18: «لكل قسم نموذج خاص فيه»): a perfume store
/// never sees the butcher's form. A kind brings the examples that stand grey
/// in the empty boxes («مثال: عطر عود 100 مل»), its ready questions for the
/// customer (all optional), the sections it may start its list with, the
/// hint in the customer's note, and whether it may sell by the kilo (food
/// only). Nothing of them is saved unless the store writes it. The kind ids
/// are the server's (swifora_backend/src/services/sectionKinds.js): staff
/// pick a section's kind in the dashboard, else it is guessed from the
/// section's name, and a name no word fits gets the neutral «عام» form.
library;

/// A text in Arabic and English.
typedef StoreExampleText = ({String ar, String en});

String storeExampleText(StoreExampleText text, bool arabic) =>
    arabic ? text.ar : text.en;

/// An answer and what it adds to the price.
typedef StoreExampleAnswer = ({StoreExampleText name, double price});

/// A ready question: its button, its name, how many answers the customer
/// may take, and example answers.
class StoreOptionPreset {
  final StoreExampleText button;
  final StoreExampleText question;
  final int max;
  final List<StoreExampleAnswer> answers;

  const StoreOptionPreset({
    required this.button,
    required this.question,
    required this.max,
    required this.answers,
  });
}

/// What a kind of store gets in its add-item form.
class StoreOptionExamples {
  /// The server's kind id ('meat', 'perfume'… or 'general').
  final String id;

  /// The help box: what a question for the customer is, by its examples.
  final StoreExampleText intro;

  /// Its ready questions («+ مقاسات»…); none for «عام».
  final List<StoreOptionPreset> presets;

  /// Examples in the empty name, unit and description boxes.
  final StoreExampleText itemName;
  final StoreExampleText unit;
  final StoreExampleText description;

  /// Sections a store of this kind may start its list with («رجالي»…).
  final List<StoreExampleText> categories;

  /// The hint in the customer's note on an item («اكتب نوع سيارتك»).
  final StoreExampleText customerNote;

  /// May sell by the kilo (food only), and whether a new item starts so.
  final bool weight;
  final bool startsByWeight;

  const StoreOptionExamples({
    required this.id,
    required this.intro,
    required this.presets,
    required this.itemName,
    required this.unit,
    required this.description,
    this.categories = const [],
    required this.customerNote,
    this.weight = false,
    this.startsByWeight = false,
  });

  /// The question whose examples stand in an empty «سؤال آخر»: its first
  /// ready one, or «الحجم» for «عام».
  StoreOptionPreset get sample => presets.isEmpty ? _sizeSample : presets.first;
}

StoreExampleText _t(String ar, String en) => (ar: ar, en: en);

StoreExampleAnswer _a(String ar, String en, [double price = 0]) =>
    (name: (ar: ar, en: en), price: price);

StoreOptionPreset _q(
  String ar,
  String en,
  List<StoreExampleAnswer> answers, {
  int max = 1,
  String? buttonAr,
  String? buttonEn,
}) => StoreOptionPreset(
  button: (ar: buttonAr ?? ar, en: buttonEn ?? en),
  question: (ar: ar, en: en),
  max: max,
  answers: answers,
);

/// «سؤال يسأله التطبيق للزبون لما يطلب الصنف، مثل «…» أو «…». إذا الصنف
/// إله سعر واحد، ما تحتاجها.»
StoreExampleText _intro(
  String nounAr,
  String nounEn,
  String askAr,
  String askEn,
  String orAr,
  String orEn,
) => (
  ar: 'سؤال يسأله التطبيق للزبون لما يطلب $nounAr، مثل «$askAr» أو «$orAr». إذا $nounAr إله سعر واحد، ما تحتاجها.',
  en: 'A question the app asks the customer when they order the $nounEn, like "$askEn" or "$orEn". Not needed for one with one price.',
);

final _sizeSample = _q('الحجم', 'Size', [
  _a('صغير', 'Small'),
  _a('وسط', 'Medium', 5),
  _a('كبير', 'Large', 10),
]);

final _giftWrap = _q(
  'التغليف',
  'Wrapping',
  [_a('عادي', 'Plain'), _a('تغليف هدية', 'Gift wrap', 8)],
  buttonAr: 'تغليف هدية',
  buttonEn: 'Gift wrap',
);

final _card = _q('بطاقة إهداء', 'Gift card', [
  _a('بدون', 'None'),
  _a('مع بطاقة', 'With a card', 3),
]);

StoreOptionPreset _colours(List<StoreExampleAnswer> answers) =>
    _q('اللون', 'Colour', answers, buttonAr: 'ألوان', buttonEn: 'Colours');

StoreOptionPreset _sizes(
  List<StoreExampleAnswer> answers, {
  bool fit = false,
}) => _q(
  fit ? 'المقاس' : 'الحجم',
  'Size',
  answers,
  buttonAr: fit ? 'مقاسات' : 'أحجام',
  buttonEn: 'Sizes',
);

final _cardNote = _t('اكتب رسالة البطاقة هون', 'Write the card message here');

final _kinds = <StoreOptionExamples>[
  StoreOptionExamples(
    id: 'restaurant',
    intro: _intro(
      'الوجبة',
      'meal',
      'أي حجم؟',
      'Which size?',
      'شو بدك معها؟',
      'What with it?',
    ),
    presets: [
      _sizes([_a('عادي', 'Regular'), _a('كبير', 'Large', 6)]),
      _q(
        'مع الوجبة',
        'With the meal',
        [
          _a('ثومية', 'Garlic sauce', 2),
          _a('بطاطا', 'Fries', 8),
          _a('خبز زيادة', 'Extra bread', 1),
          _a('سلطة', 'Salad', 5),
        ],
        max: 4,
        buttonAr: 'إضافات',
        buttonEn: 'Extras',
      ),
      _q('بدون', 'Without', [
        _a('بصل', 'Onion'),
        _a('مخلل', 'Pickles'),
        _a('ثوم', 'Garlic'),
      ], max: 3),
    ],
    itemName: _t('شاورما دجاج عربي', 'Chicken shawarma'),
    unit: _t('وجبة', 'meal'),
    description: _t(
      'صدر دجاج مع ثومية وبطاطا',
      'Chicken with garlic and fries',
    ),
    categories: [
      _t('وجبات', 'Meals'),
      _t('سندويشات', 'Sandwiches'),
      _t('مقبلات', 'Starters'),
      _t('مشروبات', 'Drinks'),
    ],
    customerNote: _t('مثال: بدون بصل', 'e.g. no onion'),
  ),
  StoreOptionExamples(
    id: 'grocery',
    intro: _intro(
      'المنتج',
      'product',
      'أي عبوة؟',
      'Which pack?',
      'أي نكهة؟',
      'Which flavour?',
    ),
    presets: [
      _q('العبوة', 'Pack', [
        _a('حبة', 'One'),
        _a('كرتونة 6', 'Box of 6', 20),
        _a('كرتونة 12', 'Box of 12', 38),
      ]),
      _q('النكهة', 'Flavour', [
        _a('أصلي', 'Original'),
        _a('ليمون', 'Lemon'),
        _a('فراولة', 'Strawberry'),
      ]),
    ],
    itemName: _t('زيت زيتون 1 لتر', 'Olive oil 1 litre'),
    unit: _t('علبة', 'can'),
    description: _t('زيت بلدي عصرة أولى', 'Local, first press'),
    categories: [
      _t('معلبات', 'Canned'),
      _t('منظفات', 'Cleaning'),
      _t('مشروبات', 'Drinks'),
      _t('سناكات', 'Snacks'),
    ],
    customerNote: _t(
      'مثال: إذا خلص، بدّله بنوع ثاني',
      'e.g. if it ran out, another brand',
    ),
  ),
  StoreOptionExamples(
    id: 'produce',
    intro: _intro(
      'الصنف',
      'item',
      'حبّات صغار ولا كبار؟',
      'Small or big ones?',
      'مستوي ولا لأ؟',
      'Ripe or not?',
    ),
    presets: [
      _q('الحبّات', 'Pieces', [
        _a('صغار', 'Small'),
        _a('كبار', 'Big'),
        _a('مشكّل', 'Mixed'),
      ]),
      _q('النضج', 'Ripeness', [
        _a('مستوي', 'Ripe'),
        _a('نص مستوي', 'Half ripe'),
      ]),
    ],
    itemName: _t('بندورة بلدية', 'Local tomatoes'),
    unit: _t('كيلو', 'kilo'),
    description: _t('قطف اليوم', 'Picked today'),
    categories: [
      _t('خضار', 'Vegetables'),
      _t('فواكه', 'Fruit'),
      _t('ورقيات', 'Greens'),
    ],
    customerNote: _t(
      'مثال: بدي البندورة مش مستوية كثير',
      'e.g. tomatoes not too ripe',
    ),
    weight: true,
    startsByWeight: true,
  ),
  StoreOptionExamples(
    id: 'bakery',
    intro: _intro(
      'الصنف',
      'item',
      'أي حشوة؟',
      'Which filling?',
      'بدك إضافات؟',
      'Any extras?',
    ),
    presets: [
      _q('الحشوة', 'Filling', [
        _a('جبنة', 'Cheese'),
        _a('زعتر', 'Thyme'),
        _a('سبانخ', 'Spinach'),
      ]),
      _q(
        'الإضافات',
        'Extras',
        [
          _a('جبنة زيادة', 'Extra cheese', 3),
          _a('زيت زيتون', 'Olive oil', 1),
          _a('سجق', 'Sausage', 4),
        ],
        max: 3,
        buttonAr: 'إضافات',
        buttonEn: 'Extras',
      ),
      _sizes([
        _a('صغيرة', 'Small'),
        _a('وسط', 'Medium', 3),
        _a('كبيرة', 'Large', 6),
      ]),
    ],
    itemName: _t('مناقيش زعتر', 'Thyme manakish'),
    unit: _t('حبة', 'piece'),
    description: _t('زعتر بلدي وزيت زيتون', 'Local thyme and olive oil'),
    categories: [
      _t('خبز', 'Bread'),
      _t('معجنات', 'Pastries'),
      _t('كعك', 'Kaak'),
    ],
    customerNote: _t('مثال: سخّنها قبل التوصيل', 'e.g. warm it before'),
  ),
  StoreOptionExamples(
    id: 'sweets',
    intro: _intro(
      'الصنف',
      'item',
      'ناعمة ولا خشنة؟',
      'Fine or coarse?',
      'بدك تغليف هدية؟',
      'Gift wrap?',
    ),
    presets: [
      _q('النوع', 'Kind', [_a('ناعمة', 'Fine'), _a('خشنة', 'Coarse')]),
      _giftWrap,
      _q('إضافات', 'Extras', [
        _a('شمعة', 'Candle', 2),
        _a('كرت تهنئة', 'Greeting card', 5),
      ], max: 2),
    ],
    itemName: _t('كنافة نابلسية', 'Nabulsi knafeh'),
    unit: _t('كيلو', 'kilo'),
    description: _t('جبنة نابلسية وقطر', 'Nabulsi cheese and syrup'),
    categories: [
      _t('كنافة', 'Knafeh'),
      _t('بقلاوة', 'Baklava'),
      _t('كيك', 'Cakes'),
      _t('شوكولاتة', 'Chocolate'),
    ],
    customerNote: _t(
      'مثال: اكتب على الكيكة «كل عام وأنت بخير»',
      'e.g. write "Happy birthday" on the cake',
    ),
    weight: true,
    startsByWeight: true,
  ),
  StoreOptionExamples(
    id: 'pharmacy',
    intro: _intro(
      'المنتج',
      'product',
      'أي عبوة؟',
      'Which pack?',
      'أي حجم؟',
      'Which size?',
    ),
    presets: [
      _q(
        'حجم العبوة',
        'Pack',
        [_a('24 حبة', '24 tablets'), _a('48 حبة', '48 tablets', 10)],
        buttonAr: 'العبوة',
        buttonEn: 'Pack',
      ),
      _sizes([_a('100 مل', '100 ml'), _a('200 مل', '200 ml', 12)]),
    ],
    itemName: _t('بنادول أدفانس 24 حبة', 'Panadol Advance 24'),
    unit: _t('علبة', 'box'),
    description: _t('مسكّن وخافض حرارة', 'Pain and fever relief'),
    categories: [
      _t('أدوية بدون وصفة', 'No prescription'),
      _t('فيتامينات', 'Vitamins'),
      _t('عناية بالبشرة', 'Skin care'),
      _t('أطفال', 'Children'),
    ],
    customerNote: _t(
      'مثال: إذا في بديل بنفس المادة، تمام',
      'e.g. the same medicine by another maker is fine',
    ),
  ),
  StoreOptionExamples(
    id: 'meat',
    intro: _intro(
      'الصنف',
      'item',
      'كيف بدك إياه مقطّع؟',
      'How should it be cut?',
      'بدك تتبيلة؟',
      'Marinated?',
    ),
    presets: [
      _q(
        'طريقة التقطيع',
        'Cut',
        [
          _a('مفروم', 'Minced'),
          _a('شرائح', 'Slices'),
          _a('مكعبات', 'Cubes'),
          _a('قطعة كاملة', 'Whole'),
        ],
        buttonAr: 'التقطيع',
        buttonEn: 'Cut',
      ),
      _q('التنظيف', 'Trimming', [
        _a('بدون دهن', 'No fat'),
        _a('مع دهن', 'With fat'),
      ]),
      _q('التتبيلة', 'Marinade', [
        _a('بدون', 'None'),
        _a('شاورما', 'Shawarma', 3),
        _a('مشاوي', 'Grill', 3),
      ]),
    ],
    itemName: _t('لحم عجل بلدي', 'Local veal'),
    unit: _t('كيلو', 'kilo'),
    description: _t('ذبح اليوم', 'Slaughtered today'),
    categories: [
      _t('لحم عجل', 'Veal'),
      _t('لحم خاروف', 'Lamb'),
      _t('دجاج', 'Chicken'),
      _t('مفروم وجاهز', 'Minced and ready'),
    ],
    customerNote: _t(
      'مثال: قطّعها قطع صغيرة للطبخ',
      'e.g. small pieces for cooking',
    ),
    weight: true,
    startsByWeight: true,
  ),
  StoreOptionExamples(
    id: 'roastery',
    intro: _intro(
      'الصنف',
      'item',
      'أي تحميص؟',
      'Which roast?',
      'كيف الطحن؟',
      'How ground?',
    ),
    presets: [
      _q('التحميص', 'Roast', [
        _a('فاتح', 'Light'),
        _a('وسط', 'Medium'),
        _a('غامق', 'Dark'),
      ]),
      _q('الطحن', 'Grind', [
        _a('حب', 'Beans'),
        _a('ناعم', 'Fine'),
        _a('وسط', 'Medium'),
      ]),
      _q('الهيل', 'Cardamom', [
        _a('بدون', 'None'),
        _a('وسط', 'Some'),
        _a('كثير', 'Lots'),
      ]),
      _q('الملح', 'Salt', [_a('مملّح', 'Salted'), _a('بدون ملح', 'Unsalted')]),
    ],
    itemName: _t('قهوة عربية مع هيل', 'Arabic coffee with cardamom'),
    unit: _t('كيلو', 'kilo'),
    description: _t('تحميص اليوم', 'Roasted today'),
    categories: [
      _t('قهوة', 'Coffee'),
      _t('مكسرات', 'Nuts'),
      _t('بزر', 'Seeds'),
      _t('شوكولاتة', 'Chocolate'),
    ],
    customerNote: _t(
      'مثال: اطحنها ناعمة للقهوة التركي',
      'e.g. grind it fine for Turkish coffee',
    ),
    weight: true,
    startsByWeight: true,
  ),
  StoreOptionExamples(
    id: 'coffee',
    intro: _intro(
      'المشروب',
      'drink',
      'أي حجم؟',
      'Which size?',
      'كم سكر؟',
      'How much sugar?',
    ),
    presets: [
      _sizes([
        _a('صغير', 'Small'),
        _a('وسط', 'Medium', 2),
        _a('كبير', 'Large', 4),
      ]),
      _q('السكر', 'Sugar', [
        _a('سادة', 'None'),
        _a('وسط', 'Medium'),
        _a('حلو', 'Sweet'),
      ]),
      _q('الحليب', 'Milk', [
        _a('عادي', 'Regular'),
        _a('شوفان', 'Oat', 3),
        _a('لوز', 'Almond', 3),
      ]),
      _q('إضافات', 'Extras', [
        _a('شوت إسبريسو', 'Espresso shot', 3),
        _a('كراميل', 'Caramel', 2),
      ], max: 2),
    ],
    itemName: _t('كابتشينو', 'Cappuccino'),
    unit: _t('كوب', 'cup'),
    description: _t('إسبريسو وحليب مرغّى', 'Espresso and frothed milk'),
    categories: [
      _t('قهوة ساخنة', 'Hot coffee'),
      _t('قهوة باردة', 'Iced coffee'),
      _t('حلويات', 'Sweets'),
    ],
    customerNote: _t('مثال: سكر خفيف كثير', 'e.g. very little sugar'),
  ),
  StoreOptionExamples(
    id: 'juice',
    intro: _intro(
      'المشروب',
      'drink',
      'أي حجم؟',
      'Which size?',
      'كم سكر؟',
      'How much sugar?',
    ),
    presets: [
      _sizes([
        _a('صغير', 'Small'),
        _a('وسط', 'Medium', 3),
        _a('كبير', 'Large', 5),
      ]),
      _q('السكر', 'Sugar', [
        _a('بدون', 'None'),
        _a('وسط', 'Medium'),
        _a('زيادة', 'Extra'),
      ]),
      _q('إضافات', 'Extras', [
        _a('مكسرات', 'Nuts', 3),
        _a('حليب', 'Milk', 2),
        _a('عسل', 'Honey', 2),
      ], max: 3),
    ],
    itemName: _t('عصير برتقال طبيعي', 'Fresh orange juice'),
    unit: _t('كاسة', 'glass'),
    description: _t('برتقال معصور طازة', 'Freshly squeezed'),
    categories: [
      _t('عصائر طبيعية', 'Fresh juice'),
      _t('كوكتيل', 'Cocktails'),
      _t('مشروبات غازية', 'Soft drinks'),
    ],
    customerNote: _t('مثال: بدون ثلج', 'e.g. no ice'),
  ),
  StoreOptionExamples(
    id: 'dairy',
    intro: _intro(
      'الصنف',
      'item',
      'كم الملح؟',
      'How salty?',
      'أي حجم؟',
      'Which size?',
    ),
    presets: [
      _q('الملح', 'Salt', [_a('قليل', 'Low'), _a('عادي', 'Regular')]),
      _sizes([_a('علبة صغيرة', 'Small tub'), _a('علبة كبيرة', 'Large tub', 8)]),
    ],
    itemName: _t('لبنة بلدية', 'Local labneh'),
    unit: _t('علبة', 'tub'),
    description: _t('من حليب بقر طازة', 'From fresh cow milk'),
    categories: [
      _t('ألبان', 'Dairy'),
      _t('أجبان', 'Cheese'),
      _t('لبنة', 'Labneh'),
      _t('زبدة وسمنة', 'Butter and ghee'),
    ],
    customerNote: _t('مثال: الجبنة قليلة الملح', 'e.g. low-salt cheese'),
    weight: true,
  ),
  StoreOptionExamples(
    id: 'fish',
    intro: _intro(
      'الصنف',
      'item',
      'بدك إياه منظّف؟',
      'Cleaned?',
      'للقلي ولا للشوي؟',
      'For frying or grilling?',
    ),
    presets: [
      _q('التنظيف', 'Cleaning', [
        _a('منظّف', 'Cleaned'),
        _a('بدون تنظيف', 'Not cleaned'),
      ]),
      _q('التحضير', 'Preparation', [
        _a('للقلي', 'For frying'),
        _a('للشوي', 'For grilling'),
        _a('فيليه', 'Fillet', 5),
      ]),
    ],
    itemName: _t('سمك بوري', 'Mullet'),
    unit: _t('كيلو', 'kilo'),
    description: _t('طازة من البحر', 'Fresh from the sea'),
    categories: [
      _t('سمك طازة', 'Fresh fish'),
      _t('مجمّد', 'Frozen'),
      _t('قريدس', 'Shrimp'),
    ],
    customerNote: _t('مثال: قطّعه شرائح للقلي', 'e.g. slices for frying'),
    weight: true,
    startsByWeight: true,
  ),
  StoreOptionExamples(
    id: 'water_gas',
    intro: _intro(
      'المنتج',
      'product',
      'تعبئة ولا جرة جديدة؟',
      'Refill or new bottle?',
      'أي حجم؟',
      'Which size?',
    ),
    presets: [
      _q('النوع', 'Kind', [
        _a('تعبئة (بدّل جرتك)', 'Refill (swap yours)'),
        _a('جرة جديدة مع الغاز', 'New bottle with gas', 150),
      ]),
      _sizes([
        _a('جالون 18 لتر', '18 l gallon'),
        _a('كرتونة قناني صغار', 'Box of small bottles', 5),
      ]),
    ],
    itemName: _t('جرة غاز 12 كغ', 'Gas bottle 12 kg'),
    unit: _t('جرة', 'bottle'),
    description: _t('توصيل لباب البيت', 'To your door'),
    categories: [_t('غاز', 'Gas'), _t('مياه شرب', 'Drinking water')],
    customerNote: _t(
      'مثال: الطابق الثالث، ما في مصعد',
      'e.g. third floor, no lift',
    ),
  ),
  StoreOptionExamples(
    id: 'spices',
    intro: _intro(
      'الصنف',
      'item',
      'حب ولا مطحون؟',
      'Whole or ground?',
      'ناعم ولا خشن؟',
      'Fine or coarse?',
    ),
    presets: [
      _q('الطحن', 'Grind', [_a('حب', 'Whole'), _a('مطحون', 'Ground')]),
      _q('النعومة', 'Fineness', [_a('ناعم', 'Fine'), _a('خشن', 'Coarse')]),
    ],
    itemName: _t('بهار كبسة', 'Kabsa spice'),
    unit: _t('كيلو', 'kilo'),
    description: _t('خلطة البيت', 'House blend'),
    categories: [
      _t('بهارات', 'Spices'),
      _t('أعشاب', 'Herbs'),
      _t('زعتر وسماق', 'Thyme and sumac'),
    ],
    customerNote: _t('مثال: اطحنه ناعم', 'e.g. grind it fine'),
    weight: true,
    startsByWeight: true,
  ),
  StoreOptionExamples(
    id: 'clothes',
    intro: (
      ar: 'سؤال يسأله التطبيق للزبون لما يطلب القطعة، مثل «أي مقاس؟» أو «أي لون؟». إذا القطعة مقاس واحد ولون واحد، ما تحتاجها.',
      en: 'A question the app asks the customer when they order the piece, like "Which size?" or "Which colour?". Not needed for one size and one colour.',
    ),
    presets: [
      _sizes([
        _a('S', 'S'),
        _a('M', 'M'),
        _a('L', 'L'),
        _a('XL', 'XL', 5),
      ], fit: true),
      _colours([_a('أسود', 'Black'), _a('أبيض', 'White'), _a('كحلي', 'Navy')]),
      _q('مقاس الحذاء', 'Shoe size', [
        _a('40', '40'),
        _a('41', '41'),
        _a('42', '42'),
        _a('43', '43'),
      ]),
    ],
    itemName: _t('بلوزة قطن', 'Cotton top'),
    unit: _t('قطعة', 'piece'),
    description: _t('قطن 100%، مريحة للصيف', '100% cotton, for summer'),
    categories: [
      _t('رجالي', 'Men'),
      _t('نسائي', 'Women'),
      _t('أطفال', 'Children'),
      _t('أحذية', 'Shoes'),
    ],
    customerNote: _t(
      'مثال: إذا المقاس مش موجود، احكيلي',
      'e.g. tell me if the size is missing',
    ),
  ),
  StoreOptionExamples(
    id: 'electronics',
    intro: _intro(
      'القطعة',
      'piece',
      'أي لون؟',
      'Which colour?',
      'أي سعة؟',
      'Which storage?',
    ),
    presets: [
      _colours([_a('أسود', 'Black'), _a('أبيض', 'White'), _a('أزرق', 'Blue')]),
      _q('السعة', 'Storage', [
        _a('128 جيجا', '128 GB'),
        _a('256 جيجا', '256 GB', 150),
      ]),
      _q('الكفالة', 'Warranty', [
        _a('بدون', 'None'),
        _a('سنة', 'One year', 40),
      ]),
    ],
    itemName: _t('شاحن سريع 25 واط', 'Fast charger 25 W'),
    unit: _t('قطعة', 'piece'),
    description: _t('مع كابل Type-C', 'With a Type-C cable'),
    categories: [
      _t('جوالات', 'Phones'),
      _t('شواحن وكوابل', 'Chargers and cables'),
      _t('سماعات', 'Headphones'),
      _t('إكسسوارات', 'Accessories'),
    ],
    customerNote: _t(
      'مثال: بدي الشاحن لجوال آيفون',
      'e.g. the charger is for an iPhone',
    ),
  ),
  StoreOptionExamples(
    id: 'household',
    intro: _intro(
      'المنتج',
      'product',
      'أي حجم؟',
      'Which size?',
      'أي ريحة؟',
      'Which scent?',
    ),
    presets: [
      _sizes([_a('1 لتر', '1 litre'), _a('3 لتر', '3 litres', 8)]),
      _q('الريحة', 'Scent', [
        _a('ليمون', 'Lemon'),
        _a('لافندر', 'Lavender'),
        _a('تفاح', 'Apple'),
      ]),
      _colours([_a('أبيض', 'White'), _a('رمادي', 'Grey'), _a('أزرق', 'Blue')]),
    ],
    itemName: _t('سائل جلي 1 لتر', 'Dish soap 1 litre'),
    unit: _t('عبوة', 'bottle'),
    description: _t('بريحة الليمون', 'Lemon scent'),
    categories: [
      _t('منظفات', 'Cleaning'),
      _t('أدوات مطبخ', 'Kitchen'),
      _t('بلاستيكيات', 'Plastics'),
    ],
    customerNote: _t(
      'مثال: إذا خلص، بدّله بنوع ثاني',
      'e.g. if it ran out, another brand',
    ),
  ),
  StoreOptionExamples(
    id: 'perfume',
    intro: _intro(
      'المنتج',
      'product',
      'أي حجم؟',
      'Which size?',
      'بدك تغليف هدية؟',
      'Gift wrap?',
    ),
    presets: [
      _sizes([
        _a('30 مل', '30 ml'),
        _a('50 مل', '50 ml', 40),
        _a('100 مل', '100 ml', 80),
      ]),
      _giftWrap,
    ],
    itemName: _t('عطر عود 100 مل', 'Oud perfume 100 ml'),
    unit: _t('زجاجة', 'bottle'),
    description: _t('ريحة ثابتة طول اليوم', 'Lasts all day'),
    categories: [
      _t('رجالي', 'Men'),
      _t('نسائي', 'Women'),
      _t('مكياج', 'Make-up'),
      _t('عناية بالبشرة', 'Skin care'),
      _t('بخور', 'Incense'),
    ],
    customerNote: _t('مثال: تغليف هدية مع كرت', 'e.g. gift wrap with a card'),
  ),
  StoreOptionExamples(
    id: 'kids',
    intro: _intro(
      'المنتج',
      'product',
      'أي مقاس؟',
      'Which size?',
      'لأي عمر؟',
      'For what age?',
    ),
    presets: [
      _sizes([
        _a('3', '3'),
        _a('4', '4'),
        _a('5', '5'),
        _a('6', '6'),
      ], fit: true),
      _q('العمر', 'Age', [
        _a('0–2 سنة', '0–2 years'),
        _a('3–5 سنين', '3–5 years'),
        _a('6 سنين وأكثر', '6 years and up'),
      ]),
      _giftWrap,
    ],
    itemName: _t('حفاضات مقاس 4', 'Diapers size 4'),
    unit: _t('علبة', 'pack'),
    description: _t('60 حبة', '60 pieces'),
    categories: [
      _t('حفاضات', 'Diapers'),
      _t('ألعاب', 'Toys'),
      _t('ملابس أطفال', 'Kids clothes'),
      _t('رضاعات', 'Bottles'),
    ],
    customerNote: _t('مثال: لولد عمره 3 سنين', 'e.g. for a 3-year-old boy'),
  ),
  StoreOptionExamples(
    id: 'gifts',
    intro: _intro(
      'الهدية',
      'gift',
      'أي لون؟',
      'Which colour?',
      'بدك بطاقة إهداء؟',
      'A gift card?',
    ),
    presets: [
      _colours([_a('أحمر', 'Red'), _a('ذهبي', 'Gold'), _a('فضي', 'Silver')]),
      _q('التغليف', 'Wrapping', [
        _a('عادي', 'Plain'),
        _a('تغليف فاخر', 'Fancy wrap', 10),
      ]),
      _card,
    ],
    itemName: _t('بوكس هدية', 'Gift box'),
    unit: _t('قطعة', 'piece'),
    description: _t('شوكولاتة وورد', 'Chocolate and flowers'),
    categories: [
      _t('بوكسات', 'Boxes'),
      _t('إكسسوارات', 'Accessories'),
      _t('بطاقات', 'Cards'),
    ],
    customerNote: _cardNote,
  ),
  StoreOptionExamples(
    id: 'stationery',
    intro: _intro(
      'المنتج',
      'product',
      'مسطّر ولا مربعات؟',
      'Lined or squared?',
      'أي لون؟',
      'Which colour?',
    ),
    presets: [
      _q('النوع', 'Kind', [
        _a('مسطّر', 'Lined'),
        _a('مربعات', 'Squared'),
        _a('سادة', 'Plain'),
      ]),
      _sizes([_a('A5', 'A5'), _a('A4', 'A4', 2)]),
      _colours([_a('أزرق', 'Blue'), _a('أحمر', 'Red'), _a('أسود', 'Black')]),
    ],
    itemName: _t('دفتر 100 ورقة', 'Notebook 100 sheets'),
    unit: _t('قطعة', 'piece'),
    description: _t('غلاف كرتون مقوّى', 'Hard cover'),
    categories: [
      _t('دفاتر', 'Notebooks'),
      _t('أقلام', 'Pens'),
      _t('أدوات مدرسية', 'School things'),
      _t('كتب', 'Books'),
    ],
    customerNote: _t('مثال: للصف الخامس', 'e.g. for fifth grade'),
  ),
  StoreOptionExamples(
    id: 'jewelry',
    intro: _intro(
      'القطعة',
      'piece',
      'فضي ولا ذهبي؟',
      'Silver or gold?',
      'أي مقاس؟',
      'Which size?',
    ),
    presets: [
      _colours([_a('فضي', 'Silver'), _a('ذهبي', 'Gold'), _a('أسود', 'Black')]),
      _sizes([
        _a('صغير', 'Small'),
        _a('وسط', 'Medium'),
        _a('كبير', 'Large'),
      ], fit: true),
      _giftWrap,
    ],
    itemName: _t('ساعة يد رجالية', "Men's wristwatch"),
    unit: _t('قطعة', 'piece'),
    description: _t('ضد الماء، كفالة سنة', 'Waterproof, one-year warranty'),
    categories: [
      _t('ساعات', 'Watches'),
      _t('خواتم', 'Rings'),
      _t('أساور', 'Bracelets'),
      _t('سلاسل', 'Necklaces'),
    ],
    customerNote: _t('مثال: مقاس الخاتم 18', 'e.g. ring size 18'),
  ),
  StoreOptionExamples(
    id: 'optics',
    intro: _intro(
      'النظارة',
      'glasses',
      'أي لون؟',
      'Which colour?',
      'بدك عدسات طبية؟',
      'Prescription lenses?',
    ),
    presets: [
      _colours([_a('أسود', 'Black'), _a('بني', 'Brown'), _a('ذهبي', 'Gold')]),
      _q('العدسات', 'Lenses', [
        _a('بدون', 'None'),
        _a('عدسات طبية', 'Prescription', 100),
      ]),
    ],
    itemName: _t('نظارة شمسية', 'Sunglasses'),
    unit: _t('قطعة', 'piece'),
    description: _t('حماية UV400', 'UV400 protection'),
    categories: [
      _t('نظارات شمسية', 'Sunglasses'),
      _t('نظارات طبية', 'Prescription glasses'),
      _t('عدسات لاصقة', 'Contact lenses'),
    ],
    customerNote: _t(
      'إذا طبية، اكتب القياس أو صوّر الوصفة بالمحادثة',
      'For prescription lenses, write the numbers or send a photo in the chat',
    ),
  ),
  StoreOptionExamples(
    id: 'flowers',
    intro: _intro(
      'الباقة',
      'bouquet',
      'أي حجم؟',
      'Which size?',
      'بدك بطاقة إهداء؟',
      'A gift card?',
    ),
    presets: [
      _sizes([
        _a('صغيرة', 'Small'),
        _a('وسط', 'Medium', 20),
        _a('كبيرة', 'Large', 40),
      ]),
      _colours([_a('أحمر', 'Red'), _a('أبيض', 'White'), _a('وردي', 'Pink')]),
      _card,
    ],
    itemName: _t('باقة ورد جوري', 'Bouquet of roses'),
    unit: _t('باقة', 'bouquet'),
    description: _t('12 وردة', '12 roses'),
    categories: [
      _t('باقات', 'Bouquets'),
      _t('نباتات داخلية', 'House plants'),
      _t('أصص', 'Pots'),
    ],
    customerNote: _cardNote,
  ),
  StoreOptionExamples(
    id: 'furniture',
    intro: _intro(
      'القطعة',
      'piece',
      'أي لون؟',
      'Which colour?',
      'بدك تركيب؟',
      'Assembly?',
    ),
    presets: [
      _colours([_a('رمادي', 'Grey'), _a('بيج', 'Beige'), _a('كحلي', 'Navy')]),
      _sizes([
        _a('صغير', 'Small'),
        _a('وسط', 'Medium', 100),
        _a('كبير', 'Large', 200),
      ], fit: true),
      _q('التركيب', 'Assembly', [
        _a('بدون', 'None'),
        _a('مع تركيب', 'With assembly', 50),
      ]),
    ],
    itemName: _t('كنباية 3 مقاعد', 'Three-seat sofa'),
    unit: _t('قطعة', 'piece'),
    description: _t('قماش مخمل، خشب زان', 'Velvet, beech wood'),
    categories: [
      _t('كنب', 'Sofas'),
      _t('غرف نوم', 'Bedrooms'),
      _t('سجاد', 'Rugs'),
      _t('ستائر', 'Curtains'),
    ],
    customerNote: _t(
      'مثال: الطابق الثاني، في مصعد',
      'e.g. second floor, with a lift',
    ),
  ),
  StoreOptionExamples(
    id: 'building',
    intro: _intro(
      'القطعة',
      'piece',
      'أي مقاس؟',
      'Which size?',
      'حبة ولا علبة؟',
      'One or a box?',
    ),
    presets: [
      _sizes([
        _a('صغير', 'Small'),
        _a('وسط', 'Medium'),
        _a('كبير', 'Large'),
      ], fit: true),
      _q('العبوة', 'Pack', [_a('حبة', 'One'), _a('علبة', 'Box', 15)]),
    ],
    itemName: _t('مفك براغي', 'Screwdriver'),
    unit: _t('قطعة', 'piece'),
    description: _t('رأس صليبة ومسطّح', 'Cross and flat heads'),
    categories: [
      _t('عدة يدوية', 'Hand tools'),
      _t('كهرباء', 'Electrical'),
      _t('سباكة', 'Plumbing'),
      _t('دهانات', 'Paints'),
    ],
    customerNote: _t('مثال: بدي مقاس 10 ملم', 'e.g. I need 10 mm'),
  ),
  StoreOptionExamples(
    id: 'sports',
    intro: _intro(
      'القطعة',
      'piece',
      'أي مقاس؟',
      'Which size?',
      'أي لون؟',
      'Which colour?',
    ),
    presets: [
      _sizes([
        _a('40', '40'),
        _a('41', '41'),
        _a('42', '42'),
        _a('43', '43'),
      ], fit: true),
      _colours([_a('أسود', 'Black'), _a('أبيض', 'White'), _a('رمادي', 'Grey')]),
    ],
    itemName: _t('حذاء ركض', 'Running shoes'),
    unit: _t('زوج', 'pair'),
    description: _t('خفيف ومريح للمشي', 'Light, good for walking'),
    categories: [
      _t('أحذية', 'Shoes'),
      _t('ملابس رياضية', 'Sportswear'),
      _t('معدات', 'Equipment'),
    ],
    customerNote: _t(
      'مثال: إذا المقاس مش موجود، احكيلي',
      'e.g. tell me if the size is missing',
    ),
  ),
  StoreOptionExamples(
    id: 'pets',
    intro: _intro(
      'المنتج',
      'product',
      'أي حجم كيس؟',
      'Which bag size?',
      'أي نكهة؟',
      'Which flavour?',
    ),
    presets: [
      _q(
        'حجم الكيس',
        'Bag size',
        [_a('1 كغ', '1 kg'), _a('3 كغ', '3 kg', 40), _a('10 كغ', '10 kg', 120)],
        buttonAr: 'أحجام',
        buttonEn: 'Sizes',
      ),
      _q('النكهة', 'Flavour', [
        _a('دجاج', 'Chicken'),
        _a('سمك', 'Fish'),
        _a('لحمة', 'Beef'),
      ]),
    ],
    itemName: _t('أكل قطط 2 كغ', 'Cat food 2 kg'),
    unit: _t('كيس', 'bag'),
    description: _t('للقطط الكبيرة', 'For adult cats'),
    categories: [
      _t('قطط', 'Cats'),
      _t('كلاب', 'Dogs'),
      _t('عصافير', 'Birds'),
      _t('أسماك زينة', 'Aquarium fish'),
    ],
    customerNote: _t('مثال: لقطة عمرها سنتين', 'e.g. for a two-year-old cat'),
  ),
  StoreOptionExamples(
    id: 'car_parts',
    intro: _intro(
      'القطعة',
      'part',
      'أصلي ولا تجاري؟',
      'Original or aftermarket?',
      'أي جهة؟',
      'Which side?',
    ),
    presets: [
      _q('النوع', 'Kind', [
        _a('تجاري', 'Aftermarket'),
        _a('أصلي', 'Original', 60),
      ]),
      _q('الجهة', 'Side', [_a('قدّام', 'Front'), _a('ورا', 'Back')]),
    ],
    itemName: _t('فحمات فرامل', 'Brake pads'),
    unit: _t('طقم', 'set'),
    description: _t('بتركب على أغلب السيارات الكورية', 'Fits most Korean cars'),
    categories: [
      _t('فرامل', 'Brakes'),
      _t('زيوت وفلاتر', 'Oils and filters'),
      _t('إطارات', 'Tyres'),
      _t('كهرباء سيارات', 'Car electrics'),
    ],
    customerNote: _t(
      'اكتب نوع سيارتك وسنة الصنع',
      "Write your car's make and year",
    ),
  ),
];

/// «عام»: a section no word fits and staff did not set: no ready
/// questions, plain examples, pieces only.
final _general = StoreOptionExamples(
  id: 'general',
  intro: (
    ar: 'سؤال يسأله التطبيق للزبون لما يطلب الصنف، مثل «أي حجم؟» أو «أي لون؟». إذا الصنف إله سعر واحد، ما تحتاجها.',
    en: 'A question the app asks the customer when they order the item, like "Which size?" or "Which colour?". Not needed for an item with one price.',
  ),
  presets: const [],
  itemName: _t('اسم المنتج', 'Product name'),
  unit: _t('حبة، علبة، قطعة', 'piece, box, pack'),
  description: _t('شو بيميّزه', 'What makes it good'),
  customerNote: _t('مثال: اتصل فيّ قبل ما توصل', 'e.g. call me first'),
);

final _byId = {for (final kind in _kinds) kind.id: kind, 'general': _general};

/// The kind ids the server knows (sectionKinds.js), «عام» last.
List<String> get storeSectionKindIds => [
  for (final kind in _kinds) kind.id,
  'general',
];

/// A name made comparable: lower case, أ/إ/آ → ا, ة → ه, ى → ي.
String _folded(String value) => value
    .trim()
    .toLowerCase()
    .replaceAll(RegExp('[أإآ]'), 'ا')
    .replaceAll('ة', 'ه')
    .replaceAll('ى', 'ي');

/// Words in a section's name and the kind they bring, checked in order:
/// the server's list (src/services/sectionKinds.js), word for word.
const _words = <(String, List<String>)>[
  (
    'restaurant',
    ['مطاعم', 'مطعم', 'مشاوي', 'شاورما', 'وجبات', 'restaurant', 'grill'],
  ),
  (
    'grocery',
    ['سوبرماركت', 'سوبر ماركت', 'بقاله', 'ميني ماركت', 'super', 'grocer'],
  ),
  ('produce', ['خضار', 'خضروات', 'فواكه', 'vegetable', 'fruit']),
  (
    'bakery',
    ['مخابز', 'مخبز', 'معجنات', 'فطاير', 'بيتزا', 'baker', 'pastr', 'pizza'],
  ),
  ('sweets', ['حلويات', 'حلو', 'كنافه', 'sweet', 'dessert', 'cake']),
  ('pharmacy', ['صيدل', 'pharma']),
  (
    'meat',
    [
      'لحوم',
      'لحمه',
      'ملحمه',
      'ملاحم',
      'دواجن',
      'دجاج',
      'meat',
      'butcher',
      'poultry',
    ],
  ),
  ('roastery', ['محامص', 'محمص', 'مكسرات', 'roast', 'nut']),
  ('coffee', ['قهوه', 'كافيه', 'كافي', 'coffee', 'cafe']),
  ('juice', ['عصائر', 'عصاير', 'عصير', 'مشروبات', 'juice', 'drink']),
  ('dairy', ['البان', 'اجبان', 'جبن', 'dairy', 'cheese']),
  ('fish', ['اسماك', 'سمك', 'fish', 'seafood']),
  ('water_gas', ['مياه', 'غاز', 'water', 'gas']),
  ('spices', ['بهارات', 'عطاره', 'عطار', 'spice', 'herb']),
  ('clothes', ['ملابس', 'احذيه', 'أحذية', 'cloth', 'shoe', 'fashion']),
  (
    'electronics',
    ['الكترونيات', 'جوالات', 'موبايل', 'electronic', 'mobile', 'phone'],
  ),
  ('household', ['منزليه', 'منظفات', 'household', 'clean']),
  (
    'perfume',
    ['عطور', 'عطر', 'تجميل', 'مكياج', 'perfume', 'beauty', 'cosmetic'],
  ),
  ('kids', ['اطفال', 'العاب', 'kid', 'baby', 'toy']),
  ('gifts', ['هدايا', 'اكسسوار', 'gift', 'accessor']),
  ('stationery', ['مكتبات', 'مكتبه', 'قرطاسيه', 'stationer', 'book']),
  ('jewelry', ['ساعات', 'مجوهرات', 'ذهب', 'watch', 'jewel']),
  ('optics', ['بصريات', 'نظارات', 'optic', 'glasses']),
  ('flowers', ['ورود', 'زهور', 'نباتات', 'مشتل', 'flower', 'plant']),
  ('furniture', ['اثاث', 'مفروشات', 'furniture']),
  ('building', ['بناء', 'عده', 'عدد', 'ادوات صحيه', 'hardware', 'tool']),
  ('sports', ['رياضه', 'لياقه', 'sport', 'fitness']),
  ('pets', ['حيوانات', 'اليفه', 'pet']),
  ('car_parts', ['سيارات', 'قطع غيار', 'car', 'auto']),
];

/// The kind a section's [name] suggests, or 'general'.
String storeSectionKindOf(String name) {
  final text = _folded(name);
  if (text.isEmpty) return 'general';
  for (final (id, words) in _words) {
    if (words.any((word) => text.contains(_folded(word)))) return id;
  }
  return 'general';
}

/// The form for a store: [kind] as the server sent it (staff may have
/// picked it in the dashboard), else guessed from [sectionName]; «عام»
/// when nothing fits.
StoreOptionExamples storeOptionExamplesFor(
  String sectionName, {
  String kind = '',
}) => _byId[kind] ?? _byId[storeSectionKindOf(sectionName)] ?? _general;

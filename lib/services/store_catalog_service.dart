import 'dart:typed_data';

import 'package:dio/dio.dart';

import 'api_config.dart';
import 'error_text.dart';
import 'mobile_api_client.dart';
import 'store_service.dart';

/// An item's state in «قائمتي» (owner 2026-12-15): customers order it,
/// see it faded as «نفد» (until the store brings it back itself), or do
/// not see it at all.
enum StoreItemStatus { available, soldOut, hidden }

StoreItemStatus storeItemStatusOf(Object? value) => switch (value) {
  'sold_out' => StoreItemStatus.soldOut,
  'hidden' => StoreItemStatus.hidden,
  _ => StoreItemStatus.available,
};

String storeItemStatusName(StoreItemStatus status) => switch (status) {
  StoreItemStatus.available => 'available',
  StoreItemStatus.soldOut => 'sold_out',
  StoreItemStatus.hidden => 'hidden',
};

/// A picture the team reviews (an item's, the store's logo or cover): the
/// approved one customers see, the new one waiting, and why the last one
/// was not accepted. Addresses are full ones, ready to show.
class StoreReviewedImage {
  final String url;
  final String pendingUrl;
  final String rejectReason;

  const StoreReviewedImage({
    this.url = '',
    this.pendingUrl = '',
    this.rejectReason = '',
  });

  bool get isEmpty => url.isEmpty && pendingUrl.isEmpty;

  /// What the store sees: the new picture while it waits, else the approved.
  String get shown => pendingUrl.isNotEmpty ? pendingUrl : url;

  factory StoreReviewedImage.fromJson(Object? json) {
    if (json is! Map) return const StoreReviewedImage();
    String address(String key) {
      final raw = json[key]?.toString() ?? '';
      return raw.isEmpty ? '' : ApiConfig.resolveMediaUrl(raw);
    }

    return StoreReviewedImage(
      url: address('url'),
      pendingUrl: address('pendingUrl'),
      rejectReason: json['rejectReason']?.toString() ?? '',
    );
  }
}

/// One choice of an option group ("كبير", +5 ₪).
class StoreItemOption {
  final String id;
  final String name;
  final double price;

  const StoreItemOption({this.id = '', required this.name, this.price = 0});

  factory StoreItemOption.fromJson(Map json) => StoreItemOption(
    id: json['id']?.toString() ?? '',
    name: json['name']?.toString() ?? '',
    price: (json['price'] as num?)?.toDouble() ?? 0,
  );

  Map<String, dynamic> toJson() => {'name': name, 'price': price};
}

/// A group of choices ("الحجم": choose 1; "إضافات": up to 3).
class StoreOptionGroup {
  final String id;
  final String name;

  /// How many the customer must choose (0: optional) and may choose.
  final int min;
  final int max;
  final List<StoreItemOption> options;

  const StoreOptionGroup({
    this.id = '',
    required this.name,
    this.min = 0,
    this.max = 1,
    this.options = const [],
  });

  bool get required => min > 0;

  factory StoreOptionGroup.fromJson(Map json) => StoreOptionGroup(
    id: json['id']?.toString() ?? '',
    name: json['name']?.toString() ?? '',
    min: (json['min'] as num?)?.toInt() ?? 0,
    max: (json['max'] as num?)?.toInt() ?? 1,
    options: (json['options'] is List ? json['options'] as List : const [])
        .whereType<Map>()
        .map(StoreItemOption.fromJson)
        .toList(),
  );

  Map<String, dynamic> toJson() => {
    'name': name,
    'min': min,
    'max': max,
    'options': [for (final option in options) option.toJson()],
  };
}

/// An item's running offer («خصومات وعروض المتاجر», the owner
/// 2026-12-17): customers pay [price] instead of [listPrice] until
/// [endsAt]; then the item is at its own price again by itself.
class StoreItemDeal {
  final double price;
  final double listPrice;

  /// The discount in whole percent (35 → 28 is 20).
  final int percent;
  final DateTime endsAt;

  const StoreItemDeal({
    required this.price,
    required this.listPrice,
    required this.percent,
    required this.endsAt,
  });

  /// The offer the server sent, or null (none, or not readable).
  static StoreItemDeal? fromJson(Object? json) {
    if (json is! Map) return null;
    final price = (json['price'] as num?)?.toDouble();
    final listPrice = (json['listPrice'] as num?)?.toDouble();
    final endsAt = DateTime.tryParse(json['endsAt']?.toString() ?? '');
    if (price == null || listPrice == null || endsAt == null) return null;
    if (price >= listPrice) return null;
    return StoreItemDeal(
      price: price,
      listPrice: listPrice,
      percent:
          (json['percent'] as num?)?.round() ??
          ((listPrice - price) / listPrice * 100).round(),
      endsAt: endsAt.toLocal(),
    );
  }

  /// Whole days left, 1 on its last day.
  int daysLeft([DateTime? now]) {
    final minutes = endsAt.difference(now ?? DateTime.now()).inMinutes;
    return minutes <= 0 ? 0 : (minutes / (24 * 60)).ceil();
  }
}

/// An item of the store's list, as the store sees it.
class StoreCatalogItem {
  final String id;
  final String categoryId;
  final String name;
  final String description;
  final double price;

  /// How it is sold ("حبة", "كيلو"); may be empty.
  final String unit;

  /// Sold by the kilo (the owner, 2026-12-18): [price] is for one kilo and
  /// the customer orders kilos in quarters, the price worked out.
  final bool byWeight;
  final StoreItemStatus status;
  final List<StoreOptionGroup> optionGroups;
  final StoreReviewedImage image;

  /// Its 2nd and 3rd pictures (the owner, 2026-12-20: up to 3); [image]
  /// is the main one.
  final List<StoreReviewedImage> moreImages;

  /// Its pictures in order, the main one first (none empty).
  List<StoreReviewedImage> get pictures => [
    if (!image.isEmpty) image,
    ...moreImages.where((picture) => !picture.isEmpty),
  ];

  /// The team hid it (against the rules), and why.
  final bool adminHidden;
  final String adminHiddenReason;

  /// Its running offer, or null. A customer's [price] is already the
  /// offer price; [StoreItemDeal.listPrice] is the one struck through.
  final StoreItemDeal? deal;

  const StoreCatalogItem({
    required this.id,
    required this.categoryId,
    required this.name,
    this.description = '',
    required this.price,
    this.unit = '',
    this.byWeight = false,
    this.status = StoreItemStatus.available,
    this.optionGroups = const [],
    this.image = const StoreReviewedImage(),
    this.moreImages = const [],
    this.adminHidden = false,
    this.adminHiddenReason = '',
    this.deal,
  });

  /// An item as a customer sees it: available or «نفد», the approved
  /// picture only.
  factory StoreCatalogItem.fromCustomerJson(Map json) {
    // Up to 3 approved pictures, the main one first; older servers send
    // the one.
    final single = json['imageUrl']?.toString() ?? '';
    final urls = [
      for (final url
          in json['imageUrls'] is List ? json['imageUrls'] as List : [single])
        if (url != null && url.toString().isNotEmpty)
          ApiConfig.resolveMediaUrl(url.toString()),
    ];
    return StoreCatalogItem(
      id: json['id']?.toString() ?? '',
      categoryId: '',
      name: json['name']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      price: (json['price'] as num?)?.toDouble() ?? 0,
      unit: json['unit']?.toString() ?? '',
      byWeight: json['sellBy'] == 'weight',
      status: json['available'] == true
          ? StoreItemStatus.available
          : StoreItemStatus.soldOut,
      optionGroups:
          (json['optionGroups'] is List
                  ? json['optionGroups'] as List
                  : const [])
              .whereType<Map>()
              .map(StoreOptionGroup.fromJson)
              .toList(),
      image: StoreReviewedImage(url: urls.isEmpty ? '' : urls.first),
      moreImages: [
        for (final url in urls.skip(1)) StoreReviewedImage(url: url),
      ],
      deal: StoreItemDeal.fromJson(json['deal']),
    );
  }

  /// The lowest price it can be ordered at: its price with the cheapest
  /// choice of each group the customer must choose from.
  double get fromPrice {
    var price = this.price;
    for (final group in optionGroups.where((group) => group.required)) {
      final prices = group.options.map((option) => option.price).toList()
        ..sort();
      for (final extra in prices.take(group.min)) {
        price += extra;
      }
    }
    return price;
  }

  /// Whether a choice changes its price ("من 4 ₪").
  bool get hasPricedOptions =>
      optionGroups.any((group) => group.options.any((o) => o.price > 0));

  factory StoreCatalogItem.fromJson(Map json) => StoreCatalogItem(
    id: json['id']?.toString() ?? '',
    categoryId: json['categoryId']?.toString() ?? '',
    name: json['name']?.toString() ?? '',
    description: json['description']?.toString() ?? '',
    price: (json['price'] as num?)?.toDouble() ?? 0,
    unit: json['unit']?.toString() ?? '',
    byWeight: json['sellBy'] == 'weight',
    status: storeItemStatusOf(json['status']),
    optionGroups:
        (json['optionGroups'] is List ? json['optionGroups'] as List : const [])
            .whereType<Map>()
            .map(StoreOptionGroup.fromJson)
            .toList(),
    image: StoreReviewedImage.fromJson(json['image']),
    moreImages: [
      for (final picture
          in json['moreImages'] is List ? json['moreImages'] as List : const [])
        StoreReviewedImage.fromJson(picture),
    ],
    adminHidden: json['adminHidden'] == true,
    adminHiddenReason: json['adminHiddenReason']?.toString() ?? '',
    deal: StoreItemDeal.fromJson(json['deal']),
  );
}

/// An item on offer and its store, on «خصومات وعروض المتاجر».
class StoreDealRow {
  final StoreCatalogItem item;
  final ShopStore store;

  const StoreDealRow({required this.item, required this.store});
}

/// A section that has offers, and how many (the chips at the top).
class StoreDealSection {
  final String id;
  final String name;
  final int count;

  const StoreDealSection({
    required this.id,
    required this.name,
    required this.count,
  });
}

/// «خصومات وعروض المتاجر» in the customer's governorate: biggest discount
/// first; [count] and [maxPercent] for the home row.
class StoreDeals {
  final List<StoreDealRow> deals;
  final List<StoreDealSection> sections;
  final int maxPercent;

  const StoreDeals({
    this.deals = const [],
    this.sections = const [],
    this.maxPercent = 0,
  });

  int get count => deals.length;

  factory StoreDeals.fromJson(Object? data) {
    if (data is! Map) return const StoreDeals();
    final rows = <StoreDealRow>[];
    for (final row
        in (data['deals'] is List ? data['deals'] as List : const [])
            .whereType<Map>()) {
      final item = row['item'];
      final store = row['store'];
      if (item is! Map || store is! Map) continue;
      final parsed = StoreCatalogItem.fromCustomerJson(item);
      if (parsed.deal == null) continue;
      rows.add(
        StoreDealRow(
          item: parsed,
          store: ShopStore.fromJson(Map<String, dynamic>.from(store)),
        ),
      );
    }
    return StoreDeals(
      deals: rows,
      sections: [
        for (final section
            in (data['sections'] is List ? data['sections'] as List : const [])
                .whereType<Map>())
          StoreDealSection(
            id: section['id']?.toString() ?? '',
            name: section['name']?.toString() ?? '',
            count: (section['count'] as num?)?.toInt() ?? 0,
          ),
      ],
      maxPercent: (data['maxPercent'] as num?)?.round() ?? 0,
    );
  }
}

/// A section of the store's list ("معجنات") and its items in order.
class StoreCatalogCategory {
  final String id;
  final String name;
  final List<StoreCatalogItem> items;

  const StoreCatalogCategory({
    required this.id,
    required this.name,
    this.items = const [],
  });

  factory StoreCatalogCategory.fromJson(Map json) => StoreCatalogCategory(
    id: json['id']?.toString() ?? '',
    name: json['name']?.toString() ?? '',
    items: (json['items'] is List ? json['items'] as List : const [])
        .whereType<Map>()
        .map(StoreCatalogItem.fromJson)
        .toList(),
  );
}

/// «قائمتي»: the store's sections, its logo and cover.
/// The store's own page as customers see it, and whether they can find it
/// at all (its section may be off).
class StoreMirror {
  final ShopStore store;
  final List<StoreCatalogCategory> menu;
  final bool shownToCustomers;

  const StoreMirror({
    required this.store,
    required this.menu,
    this.shownToCustomers = true,
  });
}

class StoreCatalog {
  final List<StoreCatalogCategory> categories;
  final StoreReviewedImage logo;
  final StoreReviewedImage cover;

  /// The store's section and the kind of add-item form it gives
  /// ('meat', 'perfume'…), as the server sent them; '' from older ones.
  final String sectionName;
  final String sectionKind;

  const StoreCatalog({
    this.categories = const [],
    this.logo = const StoreReviewedImage(),
    this.cover = const StoreReviewedImage(),
    this.sectionName = '',
    this.sectionKind = '',
  });

  Iterable<StoreCatalogItem> get items =>
      categories.expand((category) => category.items);

  factory StoreCatalog.fromJson(Object? json) {
    if (json is! Map) return const StoreCatalog();
    return StoreCatalog(
      categories:
          (json['categories'] is List ? json['categories'] as List : const [])
              .whereType<Map>()
              .map(StoreCatalogCategory.fromJson)
              .toList(),
      logo: StoreReviewedImage.fromJson(json['logo']),
      cover: StoreReviewedImage.fromJson(json['cover']),
      sectionName: json['section'] is Map
          ? (json['section'] as Map)['name']?.toString() ?? ''
          : '',
      sectionKind: json['section'] is Map
          ? (json['section'] as Map)['kind']?.toString() ?? ''
          : '',
    );
  }
}

/// What the store writes for a new or changed item.
class StoreItemDraft {
  final String categoryId;
  final String name;
  final String description;
  final double price;
  final String unit;

  /// By the kilo: [price] is for one kilo (the server sets the unit).
  final bool byWeight;
  final List<StoreOptionGroup> optionGroups;

  const StoreItemDraft({
    required this.categoryId,
    required this.name,
    this.description = '',
    required this.price,
    this.unit = '',
    this.byWeight = false,
    this.optionGroups = const [],
  });

  Map<String, dynamic> toJson() => {
    'categoryId': categoryId,
    'name': name,
    'description': description,
    'price': price,
    'unit': unit,
    'sellBy': byWeight ? 'weight' : 'piece',
    'optionGroups': [for (final group in optionGroups) group.toJson()],
  };
}

/// A picture chosen on the phone: its bytes and file name.
typedef StorePickedImage = ({Uint8List bytes, String name});

/// The store's list of items (owner 2026-12-15): its sections and items,
/// their states and pictures, its logo and cover
/// (src/routes/storeCatalog.js).
class StoreCatalogService {
  StoreCatalogService({Dio? dio}) : _client = dio;

  Dio? _client;

  /// The server's limits (src/services/storeCatalog.js).
  static const maxCategoryNameLength = 40;
  static const maxItemNameLength = 60;
  static const maxItemDescriptionLength = 300;
  static const maxUnitLength = 20;
  static const maxOptionNameLength = 40;
  static const maxPrice = 10000;
  static const maxOptionPrice = 1000;

  /// Pictures an item can have (the owner, 2026-12-20).
  static const maxItemPictures = 3;
  static const maxOptionGroups = 10;
  static const maxOptions = 20;

  /// An offer lasts 1 to 30 days (src/services/storeDeals.js).
  static const maxDealDays = 30;

  Dio get _dio => _client ??= MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 30),
  );

  Options _bearer(String token, {Duration? sendTimeout}) => Options(
    headers: {'Authorization': 'Bearer $token'},
    sendTimeout: sendTimeout,
  );

  Future<T> _call<T>(Future<T> Function() request) async {
    try {
      return await request();
    } on DioException catch (e) {
      final data = e.response?.data;
      if (data is Map && data['error'] is String) {
        throw StoreRequestException(
          data['error'] as String,
          code: data['code']?.toString(),
        );
      }
      throw StoreRequestException(ErrorText.of(e));
    }
  }

  StoreCatalogItem _item(Response res) {
    final data = res.data;
    final item = data is Map ? data['item'] : null;
    if (item is! Map) throw const StoreRequestException('تعذر قراءة الصنف');
    return StoreCatalogItem.fromJson(item);
  }

  FormData _picture(StorePickedImage picture) => FormData.fromMap({
    'image': MultipartFile.fromBytes(
      picture.bytes,
      filename: picture.name,
      contentType: DioMediaType('image', switch (picture.name
          .toLowerCase()
          .split('.')
          .last) {
        'png' => 'png',
        'webp' => 'webp',
        _ => 'jpeg',
      }),
    ),
  });

  static const _catalog = '/stores/me/catalog';

  /// A store's list as customers see it (sections with items, «نفد»
  /// items included, hidden ones never).
  Future<List<StoreCatalogCategory>> menu(String token, String storeId) =>
      _call(() async {
        final res = await _dio.get(
          '/stores/${Uri.encodeComponent(storeId)}/catalog',
          options: _bearer(token),
        );
        return _menuOf(res.data);
      });

  /// «شوف متجرك زي الزبون» (the owner, 2026-12-22): the signed-in store's
  /// page and list exactly as customers read them.
  Future<StoreMirror> mirror(String token) => _call(() async {
    final res = await _dio.get('/stores/me/mirror', options: _bearer(token));
    final data = res.data is Map ? res.data as Map : const {};
    final store = data['store'];
    if (store is! Map) throw StoreRequestException(ErrorText.text('not_found'));
    return StoreMirror(
      store: ShopStore.fromJson(Map<String, dynamic>.from(store)),
      menu: _menuOf(data),
      shownToCustomers: data['shownToCustomers'] != false,
    );
  });

  /// A list as customers read it.
  static List<StoreCatalogCategory> _menuOf(Object? data) {
    final list = data is Map ? data['categories'] : null;
    return [
      for (final category in (list is List ? list : const []).whereType<Map>())
        StoreCatalogCategory(
          id: category['id']?.toString() ?? '',
          name: category['name']?.toString() ?? '',
          items:
              (category['items'] is List ? category['items'] as List : const [])
                  .whereType<Map>()
                  .map(StoreCatalogItem.fromCustomerJson)
                  .toList(),
        ),
    ];
  }

  Future<StoreCatalog> catalog(String token) => _call(() async {
    final res = await _dio.get(_catalog, options: _bearer(token));
    return StoreCatalog.fromJson(res.data);
  });

  /// «نفد أو مخفي» ([unavailable]), or every item, found by [query].
  Future<List<StoreCatalogItem>> findItems(
    String token, {
    bool unavailable = false,
    String query = '',
  }) => _call(() async {
    final res = await _dio.get(
      '$_catalog/items',
      queryParameters: {
        if (unavailable) 'status': 'unavailable',
        if (query.trim().isNotEmpty) 'q': query.trim(),
      },
      options: _bearer(token),
    );
    final data = res.data;
    final list = data is Map ? data['items'] : null;
    return (list is List ? list : const [])
        .whereType<Map>()
        .map(StoreCatalogItem.fromJson)
        .toList();
  });

  Future<void> addCategory(String token, String name) => _call(() async {
    await _dio.post(
      '$_catalog/categories',
      data: {'name': name},
      options: _bearer(token),
    );
  });

  Future<void> renameCategory(String token, String id, String name) =>
      _call(() async {
        await _dio.put(
          '$_catalog/categories/${Uri.encodeComponent(id)}',
          data: {'name': name},
          options: _bearer(token),
        );
      });

  /// Only an empty section (CATEGORY_NOT_EMPTY otherwise).
  Future<void> deleteCategory(String token, String id) => _call(() async {
    await _dio.delete(
      '$_catalog/categories/${Uri.encodeComponent(id)}',
      options: _bearer(token),
    );
  });

  Future<StoreCatalogItem> addItem(String token, StoreItemDraft draft) =>
      _call(() async {
        final res = await _dio.post(
          '$_catalog/items',
          data: draft.toJson(),
          options: _bearer(token),
        );
        return _item(res);
      });

  Future<StoreCatalogItem> editItem(
    String token,
    String id,
    StoreItemDraft draft,
  ) => _call(() async {
    final res = await _dio.put(
      '$_catalog/items/${Uri.encodeComponent(id)}',
      data: draft.toJson(),
      options: _bearer(token),
    );
    return _item(res);
  });

  Future<StoreCatalogItem> setStatus(
    String token,
    String id,
    StoreItemStatus status,
  ) => _call(() async {
    final res = await _dio.put(
      '$_catalog/items/${Uri.encodeComponent(id)}/status',
      data: {'status': storeItemStatusName(status)},
      options: _bearer(token),
    );
    return _item(res);
  });

  /// «ضع في العروض»: [price] below the item's, for [days] from now.
  Future<StoreCatalogItem> setDeal(
    String token,
    String id, {
    required double price,
    required int days,
  }) => _call(() async {
    final res = await _dio.put(
      '$_catalog/items/${Uri.encodeComponent(id)}/deal',
      data: {'price': price, 'days': days},
      options: _bearer(token),
    );
    return _item(res);
  });

  /// Ends the item's offer now.
  Future<StoreCatalogItem> stopDeal(String token, String id) => _call(() async {
    final res = await _dio.delete(
      '$_catalog/items/${Uri.encodeComponent(id)}/deal',
      options: _bearer(token),
    );
    return _item(res);
  });

  /// «خصومات وعروض المتاجر» for a customer in [governorate].
  Future<StoreDeals> deals(String token, {String governorate = ''}) =>
      _call(() async {
        final res = await _dio.get(
          '/stores/deals',
          queryParameters: {
            if (governorate.isNotEmpty) 'governorate': governorate,
          },
          options: _bearer(token),
        );
        return StoreDeals.fromJson(res.data);
      });

  Future<void> deleteItem(String token, String id) => _call(() async {
    await _dio.delete(
      '$_catalog/items/${Uri.encodeComponent(id)}',
      options: _bearer(token),
    );
  });

  /// A new picture for the item: it waits for the team's review. [slot]:
  /// 0 the main one, 1 or 2 the others (a new one goes after them).
  Future<StoreCatalogItem> setItemImage(
    String token,
    String id,
    StorePickedImage picture, {
    int slot = 0,
  }) => _call(() async {
    final res = await _dio.put(
      '$_catalog/items/${Uri.encodeComponent(id)}/image',
      queryParameters: {if (slot > 0) 'slot': slot},
      data: _picture(picture),
      options: _bearer(token, sendTimeout: const Duration(seconds: 30)),
    );
    return _item(res);
  });

  /// Removes a picture; when the main one goes, the next is the main.
  Future<StoreCatalogItem> removeItemImage(
    String token,
    String id, {
    int slot = 0,
  }) => _call(() async {
    final res = await _dio.delete(
      '$_catalog/items/${Uri.encodeComponent(id)}/image',
      queryParameters: {if (slot > 0) 'slot': slot},
      options: _bearer(token),
    );
    return _item(res);
  });

  /// «خليها الرئيسية»: the picture at [slot] swaps with the main one.
  Future<StoreCatalogItem> makeMainItemImage(
    String token,
    String id,
    int slot,
  ) => _call(() async {
    final res = await _dio.put(
      '$_catalog/items/${Uri.encodeComponent(id)}/image/main',
      data: {'slot': slot},
      options: _bearer(token),
    );
    return _item(res);
  });

  /// The store's logo or cover ([kind]: 'logo' or 'cover'); it waits for
  /// the team's review.
  Future<StoreReviewedImage> setBrandImage(
    String token,
    String kind,
    StorePickedImage picture,
  ) => _call(() async {
    final res = await _dio.put(
      '/stores/me/$kind',
      data: _picture(picture),
      options: _bearer(token, sendTimeout: const Duration(seconds: 30)),
    );
    final data = res.data;
    return StoreReviewedImage.fromJson(data is Map ? data['image'] : null);
  });

  Future<void> removeBrandImage(String token, String kind) => _call(() async {
    await _dio.delete('/stores/me/$kind', options: _bearer(token));
  });
}

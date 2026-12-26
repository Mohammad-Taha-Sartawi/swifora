import 'package:dio/dio.dart';

import '../models/store_billing.dart';
import '../models/store_hours.dart';
import 'api_config.dart';
import 'error_text.dart';
import 'mobile_api_client.dart';
import 'signup_push.dart';
import 'store_catalog_service.dart'
    show StoreCatalogItem, StoreDealRow, StoreReviewedImage;

export '../models/store_billing.dart';
export '../models/store_hours.dart';

/// A section of the تسوّق page (restaurants, supermarkets...), managed in
/// the dashboard.
class StoreSection {
  final String id;
  final String name;
  final String imageUrl;

  /// How many stores customers can find in it, in every governorate.
  final int storesCount;

  const StoreSection({
    required this.id,
    required this.name,
    this.imageUrl = '',
    this.storesCount = 0,
  });

  factory StoreSection.fromJson(Map<String, dynamic> json) => StoreSection(
    id: json['id']?.toString() ?? '',
    name: json['name']?.toString() ?? '',
    imageUrl: json['imageUrl']?.toString() ?? '',
    storesCount: switch (json['storesCount']) {
      final num count when count > 0 => count.toInt(),
      _ => 0,
    },
  );
}

/// The signed-in store's own details (`GET /api/stores/me`).
class StoreProfile {
  final String id;
  final String name;
  final String sectionName;
  final String description;
  final String phone;
  final String governorate;
  final String area;
  final double? lat;
  final double? lng;
  final String ownerName;

  /// Open for orders (the store's own switch).
  final bool open;

  /// Its customers' rating.
  final StoreRatingSummary rating;

  /// What it owes the platform and where collection stands (no lines).
  final StoreBilling billing;

  /// Its ID (its account's), and whether the team verified it.
  final String publicId;
  final bool verified;

  /// Its working hours (null until it sets them), and whether they open
  /// and close it by themselves.
  final StoreHours? hours;
  final bool autoOpen;

  /// Its profile photo and cover, on its own home like a Facebook page
  /// (the owner, 2026-12-16): the new one while the team reviews it, else
  /// the approved one.
  final StoreReviewedImage logo;
  final StoreReviewedImage cover;

  /// Why «اطلب سائق» is stopped for this store by the team (the owner,
  /// 2026-12-24); null when it is not.
  final String? directOrdersBlockReason;

  const StoreProfile({
    required this.id,
    required this.name,
    required this.sectionName,
    required this.description,
    required this.phone,
    required this.governorate,
    required this.area,
    required this.lat,
    required this.lng,
    required this.ownerName,
    this.open = false,
    this.rating = const StoreRatingSummary(),
    this.billing = const StoreBilling(),
    this.publicId = '',
    this.verified = false,
    this.hours,
    this.autoOpen = false,
    this.logo = const StoreReviewedImage(),
    this.cover = const StoreReviewedImage(),
    this.directOrdersBlockReason,
  });

  factory StoreProfile.fromJson(Map<String, dynamic> json) {
    final location = json['location'];
    double? coordinate(String key) =>
        location is Map ? (location[key] as num?)?.toDouble() : null;
    return StoreProfile(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      sectionName: json['sectionName']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      phone: json['phone']?.toString() ?? '',
      governorate: json['governorate']?.toString() ?? '',
      area: json['area']?.toString() ?? '',
      lat: coordinate('lat'),
      lng: coordinate('lng'),
      ownerName: json['ownerName']?.toString() ?? '',
      open: json['open'] == true,
      rating: StoreRatingSummary.fromJson(json['rating']),
      billing: StoreBilling.fromJson(json['billing']),
      publicId: json['publicId']?.toString() ?? '',
      verified: json['verified'] == true,
      hours: StoreHours.fromJson(json['hours']),
      autoOpen: json['autoOpen'] == true,
      logo: StoreReviewedImage.fromJson(json['logo']),
      cover: StoreReviewedImage.fromJson(json['cover']),
      directOrdersBlockReason: switch (json['directOrdersBlocked']) {
        final Map blocked => blocked['reason']?.toString() ?? '',
        _ => null,
      },
    );
  }
}

/// A store as a customer sees it in تسوّق (no phone, no owner).
/// A store's rating as customers see it: the average stars and how many
/// rated it.
class StoreRatingSummary {
  final double average;
  final int count;

  const StoreRatingSummary({this.average = 0, this.count = 0});

  factory StoreRatingSummary.fromJson(Object? json) => json is Map
      ? StoreRatingSummary(
          average: (json['average'] as num?)?.toDouble() ?? 0,
          count: (json['count'] as num?)?.toInt() ?? 0,
        )
      : const StoreRatingSummary();
}

/// One customer's rating, as the store sees it (the customer's first name).
class StoreRatingEntry {
  final String id;
  final int rating;
  final String comment;
  final String customerName;
  final DateTime? createdAt;

  const StoreRatingEntry({
    required this.id,
    required this.rating,
    this.comment = '',
    this.customerName = '',
    this.createdAt,
  });

  factory StoreRatingEntry.fromJson(Map<String, dynamic> json) =>
      StoreRatingEntry(
        id: json['id']?.toString() ?? '',
        rating: (json['rating'] as num?)?.toInt() ?? 0,
        comment: json['comment']?.toString() ?? '',
        customerName: json['customerName']?.toString() ?? '',
        createdAt: json['createdAt'] is String
            ? DateTime.tryParse(json['createdAt'] as String)?.toLocal()
            : null,
      );
}

/// The store's own ratings: average, count, how many of each star, and the
/// latest ones with comments.
class StoreRatings {
  final double average;
  final int count;
  final Map<int, int> stars;
  final List<StoreRatingEntry> ratings;

  const StoreRatings({
    this.average = 0,
    this.count = 0,
    this.stars = const {},
    this.ratings = const [],
  });

  factory StoreRatings.fromJson(Map<String, dynamic> json) {
    final stars = json['stars'];
    final list = json['ratings'];
    return StoreRatings(
      average: (json['average'] as num?)?.toDouble() ?? 0,
      count: (json['count'] as num?)?.toInt() ?? 0,
      stars: {
        for (final n in const [1, 2, 3, 4, 5])
          n: stars is Map ? (stars['$n'] as num?)?.toInt() ?? 0 : 0,
      },
      ratings: list is List
          ? list
                .whereType<Map>()
                .map(
                  (item) => StoreRatingEntry.fromJson(
                    Map<String, dynamic>.from(item),
                  ),
                )
                .toList()
          : const [],
    );
  }
}

/// The usual sizes of a page's pictures, as on Facebook (the owner,
/// 2026-12-16): the profile photo square, 720×720, shown round; the cover
/// 1640×624. Another size is cut from the middle to fill its place.
const int storeLogoSize = 720;
const int storeCoverWidth = 1640;
const int storeCoverHeight = 624;
const double storeCoverAspectRatio = storeCoverWidth / storeCoverHeight;

class ShopStore {
  final String id;
  final String name;
  final String sectionName;
  final String description;
  final String governorate;
  final String area;
  final double? lat;
  final double? lng;
  final bool open;

  /// Its customers' rating (stars under its name).
  final StoreRatingSummary rating;

  /// Its ID, and the blue badge when the team verified it.
  final String publicId;
  final bool verified;

  /// The customer's order from this store that is not finished yet (with
  /// the store, or with the driver): a new one waits until it is delivered.
  final String? openOrderId;

  /// Its working hours, on its page (null when not set, and in the lists).
  final StoreHours? hours;

  /// While it is closed, when its hours say it opens next («يفتح غداً
  /// 9:00 AM»), worked out by the server in Palestine time; display only.
  final StoreNextOpening? nextOpening;

  /// An official store (owner 2026-12-15): it has a list of items to order
  /// from; and its logo and cover once the team approved them (full
  /// addresses, or empty).
  final bool hasCatalog;
  final String logoUrl;
  final String coverUrl;

  /// Whether the customer put it in «متاجري المفضلة» (its page only).
  final bool favorite;

  /// How many customers keep it in their favourites, by the ♡ like
  /// followers (the owner, 2026-12-20; its page only); null from an older
  /// server.
  final int? favoriteCount;

  /// How long it usually takes to prepare an order, in minutes («التحضير
  /// عادة 15–25 د», its page only); null with too few orders.
  final (int, int)? prepTypical;

  /// «استلام من المحل»: the customer may collect an order here instead of
  /// a delivery (false from an older server, and while the store's app
  /// cannot finish such an order).
  final bool pickup;

  /// The insurance on top of this customer's goods here (0: none, the store
  /// or the customer is left out of it; its page only); null from an older
  /// server.
  final double? insuranceFee;

  const ShopStore({
    required this.id,
    required this.name,
    this.sectionName = '',
    this.description = '',
    this.governorate = '',
    this.area = '',
    this.lat,
    this.lng,
    this.open = false,
    this.rating = const StoreRatingSummary(),
    this.publicId = '',
    this.verified = false,
    this.openOrderId,
    this.hours,
    this.nextOpening,
    this.hasCatalog = false,
    this.logoUrl = '',
    this.coverUrl = '',
    this.favorite = false,
    this.favoriteCount,
    this.prepTypical,
    this.pickup = false,
    this.insuranceFee,
  });

  /// [value] as the customer's ♡; the count follows it (one more or one
  /// less) unless [count], the server's own, is given.
  ShopStore withFavorite(bool value, {int? count}) => ShopStore(
    id: id,
    name: name,
    sectionName: sectionName,
    description: description,
    governorate: governorate,
    area: area,
    lat: lat,
    lng: lng,
    open: open,
    rating: rating,
    publicId: publicId,
    verified: verified,
    openOrderId: openOrderId,
    hours: hours,
    nextOpening: nextOpening,
    hasCatalog: hasCatalog,
    logoUrl: logoUrl,
    coverUrl: coverUrl,
    favorite: value,
    favoriteCount:
        count ??
        switch (favoriteCount) {
          null => null,
          final n when value == favorite => n,
          final n => value ? n + 1 : (n > 0 ? n - 1 : 0),
        },
    prepTypical: prepTypical,
    pickup: pickup,
    insuranceFee: insuranceFee,
  );

  factory ShopStore.fromJson(Map<String, dynamic> json) {
    final location = json['location'];
    double? coordinate(String key) =>
        location is Map ? (location[key] as num?)?.toDouble() : null;
    return ShopStore(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      sectionName: json['sectionName']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      governorate: json['governorate']?.toString() ?? '',
      area: json['area']?.toString() ?? '',
      lat: coordinate('lat'),
      lng: coordinate('lng'),
      open: json['open'] == true,
      rating: StoreRatingSummary.fromJson(json['rating']),
      publicId: json['publicId']?.toString() ?? '',
      verified: json['verified'] == true,
      openOrderId: json['openOrderId'] is String
          ? json['openOrderId'] as String
          : null,
      hours: StoreHours.fromJson(json['hours']),
      nextOpening: StoreNextOpening.fromJson(json['nextOpening']),
      hasCatalog: json['hasCatalog'] == true,
      logoUrl: ApiConfig.resolveMediaUrl(json['logoUrl']?.toString() ?? ''),
      coverUrl: ApiConfig.resolveMediaUrl(json['coverUrl']?.toString() ?? ''),
      favorite: json['favorite'] == true,
      favoriteCount: (json['favoriteCount'] as num?)?.toInt(),
      prepTypical: _prepTypicalOf(json['prepTypical']),
      pickup: json['pickup'] == true,
      insuranceFee: (json['insuranceFee'] as num?)?.toDouble(),
    );
  }
}

/// The followers' count by a store's ♡: 128, «1.2 ألف» (1.2K), «2 مليون»
/// (2M); cut down to one decimal, never rounded up past the real count.
String storeFollowersText(int count, bool arabic) {
  String short(int value, int unit) {
    final tenths = value * 10 ~/ unit;
    return tenths % 10 == 0
        ? '${tenths ~/ 10}'
        : '${tenths ~/ 10}.${tenths % 10}';
  }

  if (count < 1000) return '${count < 0 ? 0 : count}';
  if (count < 1000000) {
    final value = short(count, 1000);
    return arabic ? '$value ألف' : '${value}K';
  }
  final value = short(count, 1000000);
  return arabic ? '$value مليون' : '${value}M';
}

(int, int)? _prepTypicalOf(Object? value) {
  if (value is! Map) return null;
  final from = (value['from'] as num?)?.toInt();
  final to = (value['to'] as num?)?.toInt();
  return from != null && to != null && from > 0 && to >= from
      ? (from, to)
      : null;
}

/// One page of a section's stores.
class ShopStorePage {
  final List<ShopStore> stores;
  final int page;
  final int pages;
  final int total;

  /// The search's first page: the items named like it, each with its
  /// store (the owner, 2026-12-18: «شاورما» shows every store selling it).
  final List<StoreDealRow> items;

  const ShopStorePage({
    required this.stores,
    this.page = 1,
    this.pages = 1,
    this.total = 0,
    this.items = const [],
  });

  bool get hasMore => page < pages;
}

/// What a store sends when it signs up (a store has no picture).
class StoreRegistration {
  final String ownerName;
  final String email;
  final String password;
  final String storeName;

  /// Its section, or empty when none fits (or none exists yet): then
  /// [sectionNote] says what it sells and the team picks the section on
  /// approval (the owner, 2026-12-17).
  final String sectionId;
  final String sectionNote;
  final String description;
  final String phone;
  final String governorate;
  final String area;
  final double lat;
  final double lng;

  /// The commission plan picked: per_order or subscription.
  final String commissionPlan;

  /// A rep's code, or empty (services/rep_code.dart).
  final String repCode;

  const StoreRegistration({
    required this.ownerName,
    required this.email,
    required this.password,
    required this.storeName,
    this.sectionId = '',
    this.sectionNote = '',
    required this.description,
    required this.phone,
    required this.governorate,
    required this.area,
    required this.lat,
    required this.lng,
    this.commissionPlan = '',
    this.repCode = '',
  });
}

/// A refusal from the server, with its words and code (INVALID_PHONE...).
/// «اطلب تغيير بيانات المتجر» (the owner, 2026-12-17): a store cannot
/// change its name, place or number itself; it writes what it wants
/// changed and the team does it ([status] 'done') or refuses it
/// ('rejected', with [rejectReason]). One waits ('pending') at a time.
class StoreChangeRequest {
  final String id;
  final String message;
  final String status;
  final String rejectReason;
  final DateTime? createdAt;
  final DateTime? decidedAt;

  /// The most a request may say (the server's limit).
  static const maxLength = 500;

  /// The least it may say.
  static const minLength = 5;

  const StoreChangeRequest({
    required this.id,
    required this.message,
    required this.status,
    this.rejectReason = '',
    this.createdAt,
    this.decidedAt,
  });

  bool get pending => status == 'pending';
  bool get done => status == 'done';
  bool get rejected => status == 'rejected';

  /// The request in [json], or null when there is none.
  static StoreChangeRequest? fromJson(dynamic json) {
    if (json is! Map) return null;
    final id = json['id']?.toString() ?? '';
    if (id.isEmpty) return null;
    return StoreChangeRequest(
      id: id,
      message: json['message']?.toString() ?? '',
      status: json['status']?.toString() ?? '',
      rejectReason: json['rejectReason']?.toString() ?? '',
      createdAt: DateTime.tryParse(json['createdAt']?.toString() ?? ''),
      decidedAt: DateTime.tryParse(json['decidedAt']?.toString() ?? ''),
    );
  }
}

class StoreRequestException implements Exception {
  final String message;
  final String? code;

  /// Wrong payment codes left before typing them pauses.
  final int? attemptsLeft;

  /// The open order a new one waits for (code STORE_ORDER_OPEN).
  final String? storeOrderId;

  /// The item of a cart the store no longer has, or whose choices
  /// changed (codes ITEM_UNAVAILABLE, INVALID_OPTIONS).
  final String? itemId;

  /// From when the store may press «الزبون ما إجا» on a pickup order (code
  /// PICKUP_NO_SHOW_TOO_EARLY).
  final DateTime? allowedAt;

  /// The server's time when it refused, when the answer says it: a wait
  /// like the one above is counted on the server's clock, not the phone's.
  final DateTime? serverNow;

  /// The governorate the refusal names (that of a rep's code), or ''.
  final String governorate;

  const StoreRequestException(
    this.message, {
    this.code,
    this.attemptsLeft,
    this.storeOrderId,
    this.itemId,
    this.allowedAt,
    this.serverNow,
    this.governorate = '',
  });

  @override
  String toString() => message;
}

/// The stores (تسوّق): whether the feature is on, its sections, a store's
/// sign-up (reviewed in the dashboard) and the signed-in store's details.
class StoreService {
  StoreService({Dio? dio}) : _client = dio;

  Dio? _client;

  /// The server's limits (src/services/storeFields.js).
  static const maxStoreNameLength = 60;
  static const maxDescriptionLength = 300;

  Dio get _dio => _client ??= MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 30),
  );

  /// Whether the stores are switched on; false when it cannot be known
  /// (offline, an older server): nothing about stores is shown then.
  Future<bool> isEnabled() async {
    try {
      final res = await _dio.get('/stores/status');
      final data = res.data;
      return data is Map && data['enabled'] == true;
    } catch (_) {
      return false;
    }
  }

  /// The sections a store chooses from (empty while the feature is off).
  Future<List<StoreSection>> sections() async {
    try {
      final res = await _dio.get('/stores/sections');
      final data = res.data;
      final list = data is Map ? data['sections'] : null;
      if (list is! List) return const [];
      return list
          .whereType<Map>()
          .map((item) => StoreSection.fromJson(Map<String, dynamic>.from(item)))
          .toList();
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// Whether the last sign-up from [register] was sent a confirmation email
  /// whose link the owner must open.
  bool lastSignUpConfirmsEmail = false;

  /// Sends the sign-up; the server's message ("under review") on success.
  Future<String> register(StoreRegistration store) async {
    lastSignUpConfirmsEmail = false;
    // The request waits for the team: this phone is told the answer.
    final push = await SignupPush.read();
    final form = FormData.fromMap({
      'ownerName': store.ownerName,
      'email': store.email,
      'password': store.password,
      'storeName': store.storeName,
      if (store.sectionId.isNotEmpty) 'sectionId': store.sectionId,
      if (store.sectionId.isEmpty) 'sectionNote': store.sectionNote,
      'description': store.description,
      'phone': store.phone,
      'governorate': store.governorate,
      'area': store.area,
      'lat': store.lat.toStringAsFixed(6),
      'lng': store.lng.toStringAsFixed(6),
      'privacyPolicy': 'true',
      if (store.commissionPlan.isNotEmpty)
        'commissionPlan': store.commissionPlan,
      if (store.repCode.isNotEmpty) 'repCode': store.repCode,
      for (final entry in push.entries) entry.key: entry.value.toString(),
    });
    try {
      final res = await _dio.post('/stores/register', data: form);
      final data = res.data;
      lastSignUpConfirmsEmail = data is Map && data['emailVerification'] is Map;
      return data is Map ? data['message']?.toString() ?? '' : '';
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  Future<StoreProfile> me(String token) async {
    try {
      final res = await _dio.get(
        '/stores/me',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = res.data;
      final store = data is Map ? data['store'] : null;
      if (store is! Map) {
        throw StoreRequestException(ErrorText.text('not_found'));
      }
      return StoreProfile.fromJson(Map<String, dynamic>.from(store));
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// The signed-in store's ratings (its customers' stars and comments).
  Future<StoreRatings> myRatings(String token) async {
    try {
      final res = await _dio.get('/stores/me/ratings', options: _bearer(token));
      final data = res.data;
      return data is Map
          ? StoreRatings.fromJson(Map<String, dynamic>.from(data))
          : const StoreRatings();
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// The stores of [sectionId]: those of [governorate], or with a [search]
  /// those named like it in every governorate. Open stores come first.
  Future<ShopStorePage> browse({
    required String token,
    required String sectionId,
    String governorate = '',
    String search = '',
    int page = 1,
  }) async {
    try {
      final res = await _dio.get(
        '/stores/list',
        queryParameters: {
          'sectionId': sectionId,
          if (governorate.isNotEmpty) 'governorate': governorate,
          if (search.trim().isNotEmpty) 'q': search.trim(),
          'page': page,
        },
        options: _bearer(token),
      );
      final data = res.data is Map
          ? Map<String, dynamic>.from(res.data as Map)
          : const <String, dynamic>{};
      final list = data['stores'];
      return ShopStorePage(
        stores: list is List
            ? list
                  .whereType<Map>()
                  .map(
                    (item) =>
                        ShopStore.fromJson(Map<String, dynamic>.from(item)),
                  )
                  .toList()
            : const [],
        page: (data['page'] as num?)?.toInt() ?? page,
        pages: (data['pages'] as num?)?.toInt() ?? 1,
        total: (data['total'] as num?)?.toInt() ?? 0,
      );
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// The search at the top of تسوّق: the stores named like [search]
  /// ([minSearchLength] letters at least) in every section and governorate,
  /// open ones first, each with its section's name.
  ///
  /// The first page also has the items named like it, in stock and open
  /// first, then the customer's [governorate] (sent when known).
  Future<ShopStorePage> search({
    required String token,
    required String search,
    int page = 1,
    String governorate = '',
  }) async {
    try {
      final res = await _dio.get(
        '/stores/search',
        queryParameters: {
          'q': search.trim(),
          'page': page,
          if (governorate.trim().isNotEmpty) 'governorate': governorate.trim(),
        },
        options: _bearer(token),
      );
      final data = res.data is Map
          ? Map<String, dynamic>.from(res.data as Map)
          : const <String, dynamic>{};
      final list = data['stores'];
      final items = <StoreDealRow>[];
      final rawItems = data['items'];
      if (rawItems is List) {
        for (final row in rawItems.whereType<Map>()) {
          final item = row['item'];
          final store = row['store'];
          if (item is! Map || store is! Map) continue;
          items.add(
            StoreDealRow(
              item: StoreCatalogItem.fromCustomerJson(
                Map<String, dynamic>.from(item),
              ),
              store: ShopStore.fromJson(Map<String, dynamic>.from(store)),
            ),
          );
        }
      }
      return ShopStorePage(
        items: items,
        stores: list is List
            ? list
                  .whereType<Map>()
                  .map(
                    (item) =>
                        ShopStore.fromJson(Map<String, dynamic>.from(item)),
                  )
                  .toList()
            : const [],
        page: (data['page'] as num?)?.toInt() ?? page,
        pages: (data['pages'] as num?)?.toInt() ?? 1,
        total: (data['total'] as num?)?.toInt() ?? 0,
      );
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// The fewest letters [search] looks for (as the server: storeNameSearch.js).
  static const minSearchLength = 2;

  /// One store, as a customer opens it.
  Future<ShopStore> store(String token, String id) async {
    try {
      final res = await _dio.get(
        '/stores/${Uri.encodeComponent(id)}',
        options: _bearer(token),
      );
      final data = res.data;
      final store = data is Map ? data['store'] : null;
      if (store is! Map) {
        throw StoreRequestException(ErrorText.text('not_found'));
      }
      return ShopStore.fromJson(Map<String, dynamic>.from(store));
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// «متاجري المفضلة» (the owner, 2026-12-18): newest first.
  Future<List<ShopStore>> favorites(String token) async {
    try {
      final res = await _dio.get('/stores/favorites', options: _bearer(token));
      final data = res.data is Map ? res.data as Map : const {};
      final list = data['stores'];
      return list is List
          ? list
                .whereType<Map>()
                .map(
                  (item) => ShopStore.fromJson(Map<String, dynamic>.from(item)),
                )
                .toList()
          : const [];
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// ♡ on a store's page: adds it to the favourites or takes it out; whether
  /// it is a favourite now.
  Future<bool> setFavorite(String token, String id, bool favorite) async {
    try {
      final path = '/stores/${Uri.encodeComponent(id)}/favorite';
      final res = favorite
          ? await _dio.put(path, options: _bearer(token))
          : await _dio.delete(path, options: _bearer(token));
      final data = res.data is Map ? res.data as Map : const {};
      return data['favorite'] == true;
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// A customer tapped a store's ad (the owner, 2026-12-21): the store joins
  /// their favourites first (best effort), then its page loads, so its ♡
  /// already shows it.
  Future<ShopStore> followFromAd(String token, String id) async {
    try {
      await setFavorite(token, id, true);
    } catch (_) {
      // The page still opens; its heart shows what was saved.
    }
    return store(token, id);
  }

  /// The signed-in store saves its working hours (null clears them) and
  /// whether they open and close it by themselves; what the server kept,
  /// and whether the store is open now.
  Future<StoreHoursSaved> saveHours(
    String token,
    StoreHours? hours, {
    required bool auto,
  }) async {
    try {
      final res = await _dio.put(
        '/stores/me/hours',
        data: {'hours': hours?.toJson(), 'auto': auto},
        options: _bearer(token),
      );
      final data = res.data is Map ? res.data as Map : const {};
      return StoreHoursSaved(
        StoreHours.fromJson(data['hours']),
        auto: data['auto'] == true,
        on: data['open'] == true,
      );
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// The signed-in store's latest «اطلب تغيير بيانات المتجر» (waiting, or
  /// the team's last answer), or null when it never asked.
  Future<StoreChangeRequest?> changeRequest(String token) async {
    try {
      final res = await _dio.get(
        '/stores/me/change-request',
        options: _bearer(token),
      );
      final data = res.data is Map ? res.data as Map : const {};
      return StoreChangeRequest.fromJson(data['request']);
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// Sends what the store wants changed; the waiting request.
  Future<StoreChangeRequest> askForChange(String token, String message) async {
    try {
      final res = await _dio.post(
        '/stores/me/change-request',
        data: {'message': message},
        options: _bearer(token),
      );
      final data = res.data is Map ? res.data as Map : const {};
      final request = StoreChangeRequest.fromJson(data['request']);
      if (request == null) {
        throw StoreRequestException(ErrorText.text('generic'));
      }
      return request;
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// The signed-in store opens or closes itself; the state the server kept.
  Future<bool> setOpen(String token, bool open) async {
    try {
      final res = await _dio.put(
        '/stores/me/open',
        data: {'open': open},
        options: _bearer(token),
      );
      final data = res.data;
      return data is Map && data['open'] == true;
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// The store's account with the platform: plan, what it owes, the
  /// cycle and deadlines, the latest lines and invoices.
  Future<StoreBilling> billing(String token) async {
    try {
      final res = await _dio.get('/stores/me/billing', options: _bearer(token));
      final data = res.data;
      return StoreBilling.fromJson(data is Map ? data['billing'] : null);
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// The store types the 8-digit payment code the team gave it.
  Future<StoreCodeResult> confirmBillingCode(String token, String code) async {
    try {
      final res = await _dio.post(
        '/stores/me/billing/confirm-code',
        data: {'code': code},
        options: _bearer(token),
      );
      final data = res.data;
      return StoreCodeResult.fromJson(
        data is Map ? Map<String, dynamic>.from(data) : const {},
      );
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  /// One of the store's invoices.
  Future<StoreInvoice> billingInvoice(String token, String id) async {
    try {
      final res = await _dio.get(
        '/stores/me/billing/invoices/${Uri.encodeComponent(id)}',
        options: _bearer(token),
      );
      final data = res.data;
      final invoice = data is Map ? data['invoice'] : null;
      if (invoice is! Map) {
        throw StoreRequestException(ErrorText.text('invoice_not_found'));
      }
      return StoreInvoice.fromJson(Map<String, dynamic>.from(invoice));
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  Options _bearer(String token) =>
      Options(headers: {'Authorization': 'Bearer $token'});

  StoreRequestException _refusal(DioException e) {
    final data = e.response?.data;
    if (data is Map && data['error'] is String) {
      return StoreRequestException(
        data['error'] as String,
        code: data['code']?.toString(),
        attemptsLeft: (data['attemptsLeft'] as num?)?.toInt(),
        governorate: '${data['governorate'] ?? ''}',
      );
    }
    return StoreRequestException(ErrorText.of(e));
  }
}

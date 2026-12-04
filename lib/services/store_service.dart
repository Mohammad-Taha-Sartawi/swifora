import 'dart:typed_data';

import 'package:dio/dio.dart';

import 'api_config.dart';
import 'error_text.dart';
import 'mobile_api_client.dart';

/// A section of the تسوّق page (restaurants, supermarkets...), managed in
/// the dashboard.
class StoreSection {
  final String id;
  final String name;
  final String imageUrl;

  const StoreSection({
    required this.id,
    required this.name,
    this.imageUrl = '',
  });

  factory StoreSection.fromJson(Map<String, dynamic> json) => StoreSection(
    id: json['id']?.toString() ?? '',
    name: json['name']?.toString() ?? '',
    imageUrl: json['imageUrl']?.toString() ?? '',
  );
}

/// The signed-in store's own details (`GET /api/stores/me`).
class StoreProfile {
  final String id;
  final String name;
  final String sectionName;
  final String logoUrl;
  final String description;
  final String phone;
  final String governorate;
  final String area;
  final double? lat;
  final double? lng;
  final String ownerName;

  const StoreProfile({
    required this.id,
    required this.name,
    required this.sectionName,
    required this.logoUrl,
    required this.description,
    required this.phone,
    required this.governorate,
    required this.area,
    required this.lat,
    required this.lng,
    required this.ownerName,
  });

  factory StoreProfile.fromJson(Map<String, dynamic> json) {
    final location = json['location'];
    double? coordinate(String key) =>
        location is Map ? (location[key] as num?)?.toDouble() : null;
    return StoreProfile(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      sectionName: json['sectionName']?.toString() ?? '',
      logoUrl: json['logoUrl']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      phone: json['phone']?.toString() ?? '',
      governorate: json['governorate']?.toString() ?? '',
      area: json['area']?.toString() ?? '',
      lat: coordinate('lat'),
      lng: coordinate('lng'),
      ownerName: json['ownerName']?.toString() ?? '',
    );
  }
}

/// What a store sends when it signs up; the logo is a JPEG, PNG or WebP.
class StoreRegistration {
  final String ownerName;
  final String email;
  final String password;
  final String storeName;
  final String sectionId;
  final Uint8List logoBytes;
  final String logoName;
  final String description;
  final String phone;
  final String governorate;
  final String area;
  final double lat;
  final double lng;

  const StoreRegistration({
    required this.ownerName,
    required this.email,
    required this.password,
    required this.storeName,
    required this.sectionId,
    required this.logoBytes,
    required this.logoName,
    required this.description,
    required this.phone,
    required this.governorate,
    required this.area,
    required this.lat,
    required this.lng,
  });
}

/// A refusal from the server, with its words and code (INVALID_PHONE...).
class StoreRequestException implements Exception {
  final String message;
  final String? code;

  const StoreRequestException(this.message, {this.code});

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

  /// Sends the sign-up; the server's message ("under review") on success.
  Future<String> register(StoreRegistration store) async {
    final lower = store.logoName.toLowerCase();
    final subtype = lower.endsWith('.png')
        ? 'png'
        : lower.endsWith('.webp')
        ? 'webp'
        : 'jpeg';
    final form = FormData.fromMap({
      'ownerName': store.ownerName,
      'email': store.email,
      'password': store.password,
      'storeName': store.storeName,
      'sectionId': store.sectionId,
      'description': store.description,
      'phone': store.phone,
      'governorate': store.governorate,
      'area': store.area,
      'lat': store.lat.toStringAsFixed(6),
      'lng': store.lng.toStringAsFixed(6),
      'privacyPolicy': 'true',
      'logo': MultipartFile.fromBytes(
        store.logoBytes,
        filename: store.logoName,
        contentType: DioMediaType('image', subtype),
      ),
    });
    try {
      final res = await _dio.post('/stores/register', data: form);
      final data = res.data;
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
        throw const StoreRequestException('Store not found');
      }
      return StoreProfile.fromJson(Map<String, dynamic>.from(store));
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  StoreRequestException _refusal(DioException e) {
    final data = e.response?.data;
    if (data is Map && data['error'] is String) {
      return StoreRequestException(
        data['error'] as String,
        code: data['code']?.toString(),
      );
    }
    return StoreRequestException(ErrorText.of(e));
  }
}

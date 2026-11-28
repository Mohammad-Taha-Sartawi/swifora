import 'package:dio/dio.dart';
import 'api_config.dart';
import 'mobile_api_client.dart';

/// Drivers of the customer's governorate who are in other governorates.
class AwayDriversSummary {
  const AwayDriversSummary({
    this.homeGovernorate = '',
    this.homeNameEn = '',
    this.total = 0,
    this.awayTotal = 0,
    this.away = const [],
  });

  /// The customer's governorate (canonical Arabic key).
  final String homeGovernorate;
  final String homeNameEn;

  /// The customer's governorate in the app's language.
  String homeDisplayName(bool arabic) =>
      arabic || homeNameEn.isEmpty ? homeGovernorate : homeNameEn;

  /// Drivers registered in [homeGovernorate].
  final int total;

  /// How many of them are in other governorates right now.
  final int awayTotal;
  final List<AwayGovernorate> away;

  factory AwayDriversSummary.fromJson(Map<String, dynamic> json) {
    final away = json['away'];
    return AwayDriversSummary(
      homeGovernorate: (json['homeGovernorate'] ?? '').toString(),
      homeNameEn: (json['homeNameEn'] ?? '').toString(),
      total: (json['total'] as num?)?.toInt() ?? 0,
      awayTotal: (json['awayTotal'] as num?)?.toInt() ?? 0,
      away: away is List
          ? away
                .whereType<Map>()
                .map(
                  (g) => AwayGovernorate.fromJson(Map<String, dynamic>.from(g)),
                )
                .where((g) => g.governorate.isNotEmpty && g.count > 0)
                .toList()
          : const [],
    );
  }
}

class AwayGovernorate {
  const AwayGovernorate({
    required this.governorate,
    required this.nameEn,
    required this.count,
  });

  /// Canonical Arabic key, sent back as the order's pickup governorate.
  final String governorate;
  final String nameEn;
  final int count;

  factory AwayGovernorate.fromJson(Map<String, dynamic> json) =>
      AwayGovernorate(
        governorate: (json['governorate'] ?? '').toString(),
        nameEn: (json['nameEn'] ?? '').toString(),
        count: (json['count'] as num?)?.toInt() ?? 0,
      );

  /// The governorate's name in the app's language.
  String displayName(bool arabic) =>
      arabic || nameEn.isEmpty ? governorate : nameEn;
}

/// Account-level mobile preferences managed from the app.
class UserService {
  Dio? _client;

  Dio get _dio => _client ??= MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    headers: {'Content-Type': 'application/json'},
    connectTimeout: const Duration(seconds: 8),
    receiveTimeout: const Duration(seconds: 8),
  );

  /// Turns "receive orders while in other governorates" on or off. Turning
  /// it on records the driver's consent to the GPS use ([batteryConsent]).
  Future<bool> setCrossGovernorate(
    String token,
    bool enabled, {
    bool batteryConsent = false,
  }) async {
    try {
      final response = await _dio.put(
        '/users/cross-governorate',
        data: {'enabled': enabled, 'batteryConsent': batteryConsent},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return response.data is Map && response.data['enabled'] == true;
    } on DioException catch (e) {
      throw Exception(
        e.response?.data?['error'] ?? 'Failed to update the setting',
      );
    }
  }

  /// Drivers registered in the customer's governorate, and how many of them
  /// are in other governorates right now.
  Future<AwayDriversSummary> getAwayDrivers(String token) async {
    final response = await _dio.get(
      '/users/away-drivers',
      options: Options(headers: {'Authorization': 'Bearer $token'}),
    );
    final data = response.data;
    return AwayDriversSummary.fromJson(
      data is Map ? Map<String, dynamic>.from(data) : const {},
    );
  }

  Future<bool> setGovernorateLevel(String token, bool enabled) async {
    try {
      final response = await _dio.put(
        '/users/governorate-level',
        data: {'enabled': enabled},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return response.data is Map && response.data['enabled'] == true;
    } on DioException catch (e) {
      throw Exception(
        e.response?.data?['error'] ?? 'Failed to update governorate setting',
      );
    }
  }
}

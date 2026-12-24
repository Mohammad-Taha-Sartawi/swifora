import 'package:dio/dio.dart';
import '../models/ad_model.dart';
import 'api_config.dart';
import 'mobile_api_client.dart';

class AdService {
  late final Dio _dio;

  AdService() {
    _dio = MobileApiClient.create(
      baseUrl: ApiConfig.apiUrl,
      connectTimeout: const Duration(seconds: 20),
      receiveTimeout: const Duration(seconds: 20),
    );
  }

  /// The ads and how long each stays: `{ads, seconds}`, or from an older
  /// server only the list.
  Future<AdFeed> getAds(String token) async {
    final response = await _dio.get(
      '/ads',
      queryParameters: {'display': '1'},
      options: Options(headers: {'Authorization': 'Bearer $token'}),
    );

    return AdFeed.fromJson(response.data);
  }

  /// Reports banner views/taps: `[{adId, type: 'impression' | 'tap'}]`,
  /// at most 20 per call (`POST /api/ads/events`).
  Future<void> sendEvents(
    String token,
    List<Map<String, String>> events,
  ) async {
    await _dio.post(
      '/ads/events',
      data: {'events': events},
      options: Options(headers: {'Authorization': 'Bearer $token'}),
    );
  }
}

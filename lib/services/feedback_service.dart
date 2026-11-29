import 'package:dio/dio.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';

/// Suggestions, improvement ideas and feedback about the app, read by the
/// admins in the dashboard.
class FeedbackService {
  FeedbackService({Dio? dio}) : _client = dio;

  Dio? _client;

  /// The kinds the server accepts.
  static const categories = ['suggestion', 'improvement', 'feedback'];
  static const minLength = 5;
  static const maxLength = 2000;

  Dio get _dio => _client ??= MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    headers: {'Content-Type': 'application/json'},
    connectTimeout: const Duration(seconds: 10),
    receiveTimeout: const Duration(seconds: 10),
  );

  Future<void> send(String token, String category, String message) async {
    try {
      await _dio.post(
        '/feedback',
        data: {'category': category, 'message': message.trim()},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
    } on DioException catch (e) {
      final data = e.response?.data;
      throw Exception(
        (data is Map ? data['error'] : null)?.toString() ??
            'Failed to send the feedback',
      );
    }
  }
}

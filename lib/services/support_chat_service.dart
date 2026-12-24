import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'api_config.dart';
import 'mobile_api_client.dart';
import 'picture_upload.dart';

/// A picture the server refused; [message] is its own text, or empty when
/// there is none (no connection, timeout).
class SupportPictureException implements Exception {
  const SupportPictureException(this.message);
  final String message;
}

class ChatService {
  late final Dio _dio;

  ChatService(String token) {
    _dio = MobileApiClient.create(
      baseUrl: ApiConfig.apiUrl,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $token',
      },
      connectTimeout: const Duration(seconds: 8),
      receiveTimeout: const Duration(seconds: 8),
    );
  }

  Future<List<Map<String, dynamic>>> getHistory() async {
    final res = await _dio.get('/chat/history');
    return List<Map<String, dynamic>>.from(res.data);
  }

  Future<Map<String, dynamic>> sendMessage(String text) async {
    final res = await _dio.post('/chat/send', data: {'text': text});
    return res.data;
  }

  /// Sends a picture, with [text] under it when there is any. [onProgress]:
  /// how much of it left the phone, 0 to 1.
  Future<Map<String, dynamic>> sendPicture({
    required Uint8List bytes,
    required String name,
    String text = '',
    void Function(double progress)? onProgress,
  }) async {
    try {
      final res = await _dio.post(
        '/chat/send',
        data: FormData.fromMap({
          if (text.isNotEmpty) 'text': text,
          'image': picturePart(bytes, name),
        }),
        options: Options(
          contentType: Headers.multipartFormDataContentType,
          sendTimeout: const Duration(seconds: 60),
          receiveTimeout: const Duration(seconds: 30),
        ),
        onSendProgress: (sent, total) {
          if (total > 0) onProgress?.call(sent / total);
        },
      );
      return Map<String, dynamic>.from(res.data as Map);
    } on DioException catch (e) {
      final data = e.response?.data;
      final message = data is Map ? data['error'] : null;
      throw SupportPictureException(message is String ? message : '');
    }
  }

  /// The bytes of a picture from this account's support chat or its reports
  /// (sent with the session: not a public link).
  Future<Uint8List> image(String imageId) async {
    final res = await _dio.get<List<int>>(
      '/chat/images/$imageId',
      options: Options(
        responseType: ResponseType.bytes,
        receiveTimeout: const Duration(seconds: 20),
      ),
    );
    return Uint8List.fromList(res.data ?? const []);
  }

  Future<int> getUnreadCount() async {
    final res = await _dio.get('/chat/unread-count');
    return (res.data is Map ? res.data['count'] as num? : null)?.toInt() ?? 0;
  }

  Future<void> markAdminRead() async {
    await _dio.put('/chat/read');
  }
}

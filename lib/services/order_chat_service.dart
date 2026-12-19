import 'dart:typed_data';

import 'package:dio/dio.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';

/// Which order's chat is on screen, so a push about it is not shown on top.
abstract final class OrderChatPresence {
  static String? openOrderId;
}

/// The chat between a customer and the driver of their order
/// (`/api/order-chat`): text and pictures while the order is accepted or in
/// delivery, read-only afterwards.
///
/// [OrderChatService.store] is the chat between a customer and the store
/// about a store order (`/api/store-order-chat`): the same answers, open
/// until the store presses "جاهز للتسليم".
class OrderChatService {
  OrderChatService(String token) : this._(token, '/order-chat');

  OrderChatService.store(String token) : this._(token, '/store-order-chat');

  OrderChatService._(String token, this._base)
    : _dio = MobileApiClient.create(
        baseUrl: ApiConfig.apiUrl,
        headers: {'Authorization': 'Bearer $token'},
        connectTimeout: const Duration(seconds: 8),
        receiveTimeout: const Duration(seconds: 20),
      );

  final Dio _dio;
  final String _base;

  static Exception _error(DioException e) {
    final data = e.response?.data;
    final message = data is Map ? data['message'] ?? data['error'] : null;
    return Exception(message?.toString() ?? 'Network error');
  }

  /// `{open, role, status, messages}` for [orderId]; reading it marks the
  /// other side's messages as read.
  Future<Map<String, dynamic>> getChat(String orderId) async {
    try {
      final res = await _dio.get('$_base/$orderId');
      return Map<String, dynamic>.from(res.data as Map);
    } on DioException catch (e) {
      throw _error(e);
    }
  }

  /// Sends [text] and/or a picture ([imageBytes] named [imageName]).
  Future<Map<String, dynamic>> send(
    String orderId, {
    String text = '',
    Uint8List? imageBytes,
    String imageName = 'picture.jpg',
  }) async {
    final form = FormData.fromMap({
      'text': text,
      if (imageBytes != null)
        'image': MultipartFile.fromBytes(
          imageBytes,
          filename: imageName,
          contentType: DioMediaType(
            'image',
            imageName.toLowerCase().endsWith('.png') ? 'png' : 'jpeg',
          ),
        ),
    });
    try {
      final res = await _dio.post(
        '$_base/$orderId/messages',
        data: form,
        options: Options(sendTimeout: const Duration(seconds: 30)),
      );
      return Map<String, dynamic>.from(res.data as Map);
    } on DioException catch (e) {
      throw _error(e);
    }
  }

  /// `{orderId: (total, unread)}` for the user's orders with a chat.
  Future<Map<String, ({int total, int unread})>> summary() async {
    final res = await _dio.get('$_base/summary');
    final data = res.data;
    if (data is! Map) return const {};
    return {
      for (final entry in data.entries)
        if (entry.value is Map)
          entry.key.toString(): (
            total: (entry.value['total'] as num?)?.toInt() ?? 0,
            unread: (entry.value['unread'] as num?)?.toInt() ?? 0,
          ),
    };
  }

  /// The bytes of a picture from the chat (sent with the session, so it is
  /// not a public link).
  Future<Uint8List> image(String orderId, String imageId) async {
    final res = await _dio.get<List<int>>(
      '$_base/$orderId/images/$imageId',
      options: Options(responseType: ResponseType.bytes),
    );
    return Uint8List.fromList(res.data ?? const []);
  }
}

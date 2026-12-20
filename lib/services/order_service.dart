import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'api_config.dart';
import 'insurance_service.dart';
import 'mobile_api_client.dart';
import 'order_route.dart';

class OrderService {
  late final Dio _dio;

  OrderService() {
    _dio = MobileApiClient.create(
      baseUrl: ApiConfig.apiUrl,
      connectTimeout: const Duration(seconds: 30),
      receiveTimeout: const Duration(seconds: 30),
    );
  }

  Future<Map<String, dynamic>> createOrder(
    String token,
    String type,
    String description,
    String phone, {
    String? area,
    String? governorate,
    String? location,
    String? pickupGovernorate,
    String? requestId,
    Map<String, double>? dropoff,
    double? insuranceDebtPayment,
    Map<String, Object?> form = const {},
  }) async {
    try {
      final response = await _dio.post(
        '/orders',
        data: {
          'type': type,
          'description': description,
          'phone': phone,
          'area': ?area,
          // Only for a customer choosing a place for the first time.
          'governorate': ?governorate,
          'location': ?location,
          // An order from another governorate (its drivers are there now).
          'pickupGovernorate': ?pickupGovernorate,
          // A retry of the same order is not a second one.
          'requestId': ?requestId,
          // The exact delivery place, when the customer set it.
          'dropoff': ?dropoff,
          // A part of an insurance debt, paid with this order.
          'insuranceDebtPayment': ?insuranceDebtPayment,
          // The new form's answers for this type (services/order_form.dart).
          ...form,
        },
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return response.data;
    } on DioException catch (e) {
      // An insurance debt: the customer agrees to a part, then it is sent again.
      final debt = InsuranceDebtRequired.of(e.response?.data);
      if (debt != null) throw debt;
      final message = e.response?.data?['error'] ?? 'Failed to create order';
      throw Exception(message);
    }
  }

  Future<List<Map<String, dynamic>>> getMyOrders(String token) async {
    try {
      final response = await _dio.get(
        '/orders',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return List<Map<String, dynamic>>.from(response.data);
    } on DioException catch (e) {
      throw Exception(e.response?.data?['error'] ?? 'Failed to load orders');
    }
  }

  /// The photo of the driver who took [orderId], for its customer once they
  /// accepted the driver (the server decides; it is never cached). Null when
  /// there is none or it may not be shown.
  Future<Uint8List?> getDriverPhoto(String token, String orderId) async {
    try {
      final response = await _dio.get<List<int>>(
        '/orders/$orderId/driver-photo',
        options: Options(
          headers: {'Authorization': 'Bearer $token'},
          responseType: ResponseType.bytes,
        ),
      );
      final bytes = response.data;
      if (bytes == null || bytes.isEmpty) return null;
      return Uint8List.fromList(bytes);
    } on DioException {
      return null;
    }
  }

  /// The driver's way on the streets and the time of arrival (the
  /// customer's, or the store's until the pick-up), or null when there is
  /// none yet (no position, no place) or it could not be read.
  Future<OrderRoute?> getRoute(String token, String orderId) async {
    try {
      final response = await _dio.get(
        '/orders/${Uri.encodeComponent(orderId)}/route',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data;
      return data is Map ? OrderRoute.fromJson(data['route']) : null;
    } catch (_) {
      return null;
    }
  }

  Future<Map<String, dynamic>> getOrder(String token, String orderId) async {
    try {
      final response = await _dio.get(
        '/orders/$orderId',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return Map<String, dynamic>.from(response.data);
    } on DioException catch (e) {
      throw Exception(e.response?.data?['error'] ?? 'Failed to load order');
    }
  }

  /// «عدّل الطلب» (the owner, 2026-12-20): what the order asks for, until
  /// the first price offer. [form] is the new form's answers (none for an
  /// older order, its description alone). Returns the order as it is now.
  Future<Map<String, dynamic>> editOrderContent(
    String token,
    String orderId, {
    required String description,
    Map<String, Object?> form = const {},
  }) async {
    try {
      final response = await _dio.put(
        '/orders/$orderId/content',
        data: {'description': description, ...form},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return Map<String, dynamic>.from(response.data);
    } on DioException catch (e) {
      throw Exception(e.response?.data?['error'] ?? 'Failed to edit order');
    }
  }

  /// The customer answers the driver's new price: [accept] takes it,
  /// otherwise the accepted price stays. Returns the order as it is now.
  Future<Map<String, dynamic>> answerPriceChange(
    String token,
    String orderId, {
    required bool accept,
    double? seenPrice,
  }) async {
    try {
      final response = await _dio.put(
        '/orders/$orderId/price-change/${accept ? 'accept' : 'refuse'}',
        data: {if (accept) 'price': ?seenPrice},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return Map<String, dynamic>.from(response.data);
    } on DioException catch (e) {
      final data = e.response?.data;
      throw Exception(
        data is Map
            ? (data['error'] ?? 'Failed to update')
            : 'Failed to update',
      );
    }
  }

  Future<Map<String, dynamic>> confirmDelivery(
    String token,
    String orderId,
  ) async {
    try {
      final response = await _dio.put(
        '/orders/$orderId/confirm-delivery',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return Map<String, dynamic>.from(response.data);
    } on DioException catch (e) {
      throw Exception(
        e.response?.data?['error'] ?? 'Failed to confirm delivery',
      );
    }
  }

  /// Answers "did the order arrive?" after the driver said they cannot
  /// deliver it. Returns the server's message to show.
  Future<String> answerDeliveryReturn(
    String token,
    String orderId, {
    required bool received,
  }) async {
    try {
      final response = await _dio.put(
        '/orders/$orderId/delivery-return',
        data: {'received': received},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data;
      return data is Map ? (data['message'] ?? '').toString() : '';
    } on DioException catch (e) {
      final data = e.response?.data;
      throw Exception(
        (data is Map ? data['message'] ?? data['error'] : null)?.toString() ??
            'Failed to send',
      );
    }
  }

  Future<Map<String, dynamic>> rejectDelivery(
    String token,
    String orderId, {
    String reason = '',
  }) async {
    try {
      final response = await _dio.put(
        '/orders/$orderId/reject-delivery',
        data: {'reason': reason},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return Map<String, dynamic>.from(response.data);
    } on DioException catch (e) {
      throw Exception(
        e.response?.data?['error'] ?? 'Failed to reject delivery',
      );
    }
  }

  Future<Map<String, dynamic>> rateOrder(
    String token,
    String orderId, {
    required int rating,
    String comment = '',
  }) async {
    try {
      final response = await _dio.post(
        '/orders/$orderId/rating',
        data: {'rating': rating, 'comment': comment},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return Map<String, dynamic>.from(response.data);
    } on DioException catch (e) {
      throw Exception(e.response?.data?['error'] ?? 'Failed to submit rating');
    }
  }

  Future<int> getAvailableDriversCount(String token) async {
    try {
      final response = await _dio.get(
        '/users/available-providers',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data;

      return data is Map ? (data['count'] as num?)?.toInt() ?? 0 : 0;
    } on DioException catch (e) {
      throw Exception(
        e.response?.data?['error'] ?? 'Failed to load available drivers',
      );
    }
  }
}

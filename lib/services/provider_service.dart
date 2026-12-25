import 'package:dio/dio.dart';
import '../models/driver_earnings.dart';
import '../models/driver_invoice.dart';
import '../models/provider_stats.dart';
import '../models/store_hours.dart';
import 'api_config.dart';
import 'mobile_api_client.dart';

class ProviderService {
  late final Dio _dio;

  ProviderService() {
    _dio = MobileApiClient.create(
      baseUrl: ApiConfig.apiUrl,
      headers: {'Content-Type': 'application/json'},
      connectTimeout: const Duration(seconds: 8),
      receiveTimeout: const Duration(seconds: 8),
    );
  }

  /// The area when detected, and multiOrder: this app takes up to 3 orders
  /// of one store (the owner, 2026-12-20), so a busy driver still sees that
  /// store's new orders while none is picked up.
  Map<String, dynamic> _withMultiOrder() => {
    if (ApiConfig.detectedArea != null) 'area': ApiConfig.detectedArea,
    'multiOrder': '1',
  };

  Future<ProviderStats> getStats(String token) async {
    try {
      final response = await _dio.get(
        '/provider/stats',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
        // This app has «وثائقي» with the vehicle and its papers in one form:
        // the owner sees who can send his.
        queryParameters: {..._withMultiOrder(), 'papersPage': '2'},
      );
      return ProviderStats.fromJson(response.data);
    } on DioException catch (e) {
      final msg =
          e.response?.data?['error']?.toString() ?? 'Failed to load stats';
      throw Exception(msg);
    }
  }

  Future<List<Map<String, dynamic>>> getPendingOrders(String token) async {
    try {
      final response = await _dio.get(
        '/provider/pending-orders',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
        queryParameters: _withMultiOrder(),
      );
      return List<Map<String, dynamic>>.from(response.data);
    } on DioException catch (e) {
      final msg =
          e.response?.data?['error']?.toString() ??
          'Failed to load pending orders';
      throw Exception(msg);
    }
  }

  Future<List<Map<String, dynamic>>> getMyOrders(String token) async {
    try {
      final response = await _dio.get(
        '/provider/orders',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return List<Map<String, dynamic>>.from(response.data);
    } on DioException catch (e) {
      throw Exception(e.response?.data?['error'] ?? 'Failed to load orders');
    }
  }

  Future<List<Map<String, dynamic>>> getOfferedOrders(String token) async {
    try {
      final response = await _dio.get(
        '/provider/offered-orders',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return List<Map<String, dynamic>>.from(response.data);
    } on DioException catch (e) {
      throw Exception(
        e.response?.data?['error'] ?? 'Failed to load offered orders',
      );
    }
  }

  Future<void> rejectOrder(String token, String orderId) async {
    try {
      await _dio.post(
        '/provider/orders/$orderId/reject',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
    } on DioException catch (e) {
      throw Exception(e.response?.data?['error'] ?? 'Failed to reject order');
    }
  }

  /// Takes back this driver's price offer on [orderId]; the order returns
  /// to the open orders, where a new offer can be sent.
  Future<void> withdrawOffer(String token, String orderId) async {
    try {
      await _dio.post(
        '/provider/orders/$orderId/withdraw-offer',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
    } on DioException catch (e) {
      final data = e.response?.data;
      if (data is Map && data['code'] == 'OFFER_NOT_AVAILABLE') {
        throw const OfferNoLongerOpen();
      }
      throw Exception(
        data is Map
            ? (data['error'] ?? 'Failed to withdraw offer')
            : 'Failed to withdraw offer',
      );
    }
  }

  Future<List<Map<String, dynamic>>> getRejectedOrders(String token) async {
    try {
      final response = await _dio.get(
        '/provider/rejected-orders',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return List<Map<String, dynamic>>.from(response.data);
    } on DioException catch (e) {
      throw Exception(
        e.response?.data?['error'] ?? 'Failed to load rejected orders',
      );
    }
  }

  /// The driver's 1-5 rating of the customer on a completed order.
  Future<void> rateCustomer(String token, String orderId, int rating) async {
    try {
      await _dio.post(
        '/orders/$orderId/customer-rating',
        data: {'rating': rating},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
    } on DioException catch (e) {
      final data = e.response?.data;
      throw Exception(
        (data is Map ? data['error'] : null) ?? 'Failed to submit rating',
      );
    }
  }

  /// Confirms a commission payment with the 8-digit code the sales team
  /// gave the driver (generated for this driver from the dashboard).
  Future<PaymentCodeResult> confirmPaymentCode(
    String token,
    String code,
  ) async {
    try {
      final response = await _dio.post(
        '/provider/commission/confirm-code',
        data: {'code': code},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data is Map
          ? Map<String, dynamic>.from(response.data as Map)
          : <String, dynamic>{};
      return PaymentCodeResult(
        success: true,
        amount: (data['amount'] as num?)?.toDouble() ?? 0,
        remaining: (data['remaining'] as num?)?.toDouble() ?? 0,
        unfrozen: data['unfrozen'] == true,
        partial: data['partial'] == true,
        payBy: DateTime.tryParse(data['payBy']?.toString() ?? ''),
        invoiceId: data['invoice'] is Map
            ? (data['invoice'] as Map)['id']?.toString()
            : null,
      );
    } on DioException catch (e) {
      final data = e.response?.data;
      final body = data is Map ? Map<String, dynamic>.from(data) : const {};
      return PaymentCodeResult(
        success: false,
        errorCode:
            body['code']?.toString() ??
            (e.response == null ? 'NETWORK' : 'ERROR'),
        message: body['error']?.toString(),
        attemptsLeft: (body['attemptsLeft'] as num?)?.toInt(),
      );
    }
  }

  /// The driver's earnings history: the last 12 months, this month first.
  Future<List<EarningsMonth>> getEarningsHistory(String token) async {
    try {
      final response = await _dio.get(
        '/provider/earnings-history',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data;
      final months = data is Map ? data['months'] : null;
      // A reply without the list is a failure, never an empty history.
      if (months is! List) throw Exception('Failed to load earnings history');
      return months
          .whereType<Map>()
          .map(
            (item) => EarningsMonth.fromJson(Map<String, dynamic>.from(item)),
          )
          .toList();
    } on DioException catch (e) {
      throw Exception(
        e.response?.data is Map
            ? (e.response?.data['error'] ?? 'Failed to load earnings history')
            : 'Failed to load earnings history',
      );
    }
  }

  /// One month's totals and its days ([monthKey] is `YYYY-MM`).
  Future<EarningsMonthDays> getEarningsMonth(
    String token,
    String monthKey,
  ) async {
    try {
      final response = await _dio.get(
        '/provider/earnings-history',
        queryParameters: {'month': monthKey},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data;
      if (data is! Map || data['days'] is! List) {
        throw Exception('Failed to load the month');
      }
      return EarningsMonthDays.fromJson(Map<String, dynamic>.from(data));
    } on DioException catch (e) {
      throw Exception(
        e.response?.data is Map
            ? (e.response?.data['error'] ?? 'Failed to load the month')
            : 'Failed to load the month',
      );
    }
  }

  /// The driver's sales invoices (one per commission payment), newest first.
  Future<List<DriverInvoiceSummary>> getInvoices(String token) async {
    try {
      final response = await _dio.get(
        '/provider/invoices',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data is Map ? response.data as Map : const {};
      final list = data['invoices'] is List ? data['invoices'] as List : [];
      return list
          .whereType<Map>()
          .map(
            (item) =>
                DriverInvoiceSummary.fromJson(Map<String, dynamic>.from(item)),
          )
          .toList();
    } on DioException catch (e) {
      throw Exception(
        e.response?.data is Map
            ? (e.response?.data['error'] ?? 'Failed to load invoices')
            : 'Failed to load invoices',
      );
    }
  }

  /// One of the driver's invoices, in full.
  Future<DriverInvoice> getInvoice(String token, String invoiceId) async {
    try {
      final response = await _dio.get(
        '/provider/invoices/${Uri.encodeComponent(invoiceId)}',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data is Map ? response.data as Map : const {};
      final invoice = data['invoice'];
      if (invoice is! Map) throw Exception('Invoice not found');
      return DriverInvoice.fromJson(Map<String, dynamic>.from(invoice));
    } on DioException catch (e) {
      throw Exception(
        e.response?.data is Map
            ? (e.response?.data['error'] ?? 'Failed to load invoice')
            : 'Failed to load invoice',
      );
    }
  }

  /// The driver's working hours (مواعيد دوامي) and whether they switch
  /// the availability by themselves (owner 2026-12-16).
  Future<StoreHoursSaved> workHours(String token) async {
    try {
      final res = await _dio.get(
        '/provider/work-hours',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return _workHoursOf(res.data);
    } on DioException catch (e) {
      throw Exception(_errorOf(e, 'Failed to load working hours'));
    }
  }

  /// Saves them; with auto on they apply at once (the availability now
  /// comes back in [StoreHoursSaved.on]).
  Future<StoreHoursSaved> saveWorkHours(
    String token,
    StoreHours? hours, {
    required bool auto,
  }) async {
    try {
      final res = await _dio.put(
        '/provider/work-hours',
        data: {'hours': hours?.toJson(), 'auto': auto},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      return _workHoursOf(res.data);
    } on DioException catch (e) {
      throw Exception(_errorOf(e, 'Failed to save working hours'));
    }
  }

  static StoreHoursSaved _workHoursOf(Object? data) {
    final json = data is Map ? data : const {};
    return StoreHoursSaved(
      StoreHours.fromJson(json['hours']),
      auto: json['auto'] == true,
      on: json['isAvailable'] == true,
    );
  }

  static String _errorOf(DioException e, String fallback) {
    final data = e.response?.data;
    return data is Map && data['error'] is String
        ? data['error'] as String
        : fallback;
  }

  Future<void> setAvailability(String token, bool available) async {
    try {
      await _dio.put(
        '/provider/availability',
        data: {'available': available},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
    } on DioException catch (e) {
      throw Exception(
        e.response?.data?['error'] ?? 'Failed to update availability',
      );
    }
  }

  /// The driver writes a new price on their offer still waiting for the
  /// customer ([offerId]): it replaces the old one.
  Future<void> changeOfferPrice(
    String token,
    String offerId,
    double price,
  ) async {
    try {
      await _dio.put(
        '/offers/$offerId/price',
        data: {'price': price},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
    } on DioException catch (e) {
      final data = e.response?.data;
      throw Exception(
        data is Map
            ? (data['error'] ?? 'Failed to update')
            : 'Failed to update',
      );
    }
  }

  /// After the customer accepted, until "بدء التوصيل": a new price that
  /// waits for the customer's yes, with what changed ([note]).
  Future<void> requestPriceChange(
    String token,
    String orderId,
    double price, {
    String note = '',
  }) async {
    try {
      await _dio.put(
        '/orders/$orderId/price-change',
        data: {'price': price, if (note.trim().isNotEmpty) 'note': note.trim()},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
    } on DioException catch (e) {
      final data = e.response?.data;
      throw Exception(
        data is Map
            ? (data['error'] ?? 'Failed to update')
            : 'Failed to update',
      );
    }
  }

  /// Starts the delivery. A store order needs the store's 4-digit
  /// hand-over [code], typed at pick-up.
  Future<void> markFulfilling(
    String token,
    String orderId, {
    String? code,
  }) async {
    try {
      await _dio.put(
        '/orders/$orderId/fulfilling',
        data: code == null ? null : {'code': code},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
    } on DioException catch (e) {
      throw Exception(e.response?.data?['error'] ?? 'Failed to update');
    }
  }

  /// Finishes the delivery. An order with a customer delivery code needs
  /// the [code] the customer gave (completed at once), or [withoutCode]
  /// (the customer is asked to confirm). Returns whether it is completed.
  Future<bool> markComplete(
    String token,
    String orderId, {
    String? code,
    bool withoutCode = false,
  }) async {
    try {
      final response = await _dio.put(
        '/orders/$orderId/complete',
        data: code != null
            ? {'code': code}
            : (withoutCode ? {'withoutCode': true} : null),
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data;
      return data is Map && data['status'] == 'completed';
    } on DioException catch (e) {
      throw Exception(e.response?.data?['error'] ?? 'Failed to complete');
    }
  }

  /// The driver cannot deliver [orderId] ([reason] is one of
  /// `cannotDeliverReasons`). Returns the server's message to show.
  Future<String> cannotDeliver(
    String token,
    String orderId,
    String reason, {
    String note = '',
  }) async {
    try {
      final response = await _dio.post(
        '/orders/$orderId/cannot-deliver',
        // 2: this app waits for a customer who does not answer and takes
        // a store order's goods back with a return code.
        data: {
          'reason': reason,
          'returnFlow': 2,
          // «سبب آخر»: what the driver wrote.
          if (note.isNotEmpty) 'reasonNote': note,
        },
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

  /// «استرجاع»: after the wait, a store order's goods go back; the store
  /// gets the return code. Returns the server's message.
  Future<String> startReturn(String token, String orderId) =>
      _returnCall(token, '/orders/$orderId/start-return', const {});

  /// The return code the store gave: the goods are back, the order closes.
  Future<String> confirmReturn(String token, String orderId, String code) =>
      _returnCall(token, '/orders/$orderId/confirm-return', {'code': code});

  Future<String> _returnCall(
    String token,
    String path,
    Map<String, dynamic> body,
  ) async {
    try {
      final response = await _dio.post(
        path,
        data: body,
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

  /// Whether the driver may still use "I cannot deliver", and how much of it
  /// (the numbers are the owner's; null from an older server).
  Future<CannotDeliverStatus> cannotDeliverStatus(String token) async {
    final response = await _dio.get(
      '/provider/cannot-deliver-status',
      options: Options(headers: {'Authorization': 'Bearer $token'}),
    );
    final data = response.data;
    int? number(String key) =>
        data is Map && data[key] is num ? (data[key] as num).toInt() : null;
    return (
      allowed: data is! Map || data['allowed'] != false,
      used: number('used'),
      limit: number('limit'),
      days: number('days'),
    );
  }
}

/// "I cannot deliver": [used] of [limit] times in the last [days] days.
typedef CannotDeliverStatus = ({
  bool allowed,
  int? used,
  int? limit,
  int? days,
});

/// The offer was already accepted, expired or withdrawn.
class OfferNoLongerOpen implements Exception {
  const OfferNoLongerOpen();
}

/// The answer to a payment code: settled, or why not ([errorCode] is the
/// server's code: CODE_FORMAT, CODE_INVALID, CODE_EXPIRED, CODE_USED,
/// CODE_LOCKED, RATE_LIMITED, or NETWORK when the server was not reached).
class PaymentCodeResult {
  final bool success;
  final double amount;
  final double remaining;
  final bool unfrozen;

  /// A partial payment: [remaining] is still due, by [payBy] when the
  /// account had been frozen (null otherwise).
  final bool partial;
  final DateTime? payBy;
  final String? errorCode;
  final String? message;
  final int? attemptsLeft;

  /// The sales invoice issued for this payment.
  final String? invoiceId;

  const PaymentCodeResult({
    required this.success,
    this.amount = 0,
    this.remaining = 0,
    this.unfrozen = false,
    this.partial = false,
    this.payBy,
    this.errorCode,
    this.message,
    this.attemptsLeft,
    this.invoiceId,
  });
}

import 'package:dio/dio.dart';
import 'api_config.dart';
import 'error_text.dart';
import 'mobile_api_client.dart';

/// "1" for 1.0, "2.50" for 2.5: shekel amounts of the order insurance.
String insuranceMoney(double value) => value == value.roundToDouble()
    ? value.toInt().toString()
    : value.toStringAsFixed(2);

double _amount(Object? value) => (value as num?)?.toDouble() ?? 0;

/// One line of a wallet (services/insurance.js entryView).
class InsuranceLine {
  final String kind;
  final String label;
  final double amount;
  final String state;
  final String note;
  final DateTime? at;

  const InsuranceLine({
    required this.kind,
    required this.label,
    required this.amount,
    required this.state,
    required this.note,
    this.at,
  });

  factory InsuranceLine.fromJson(Map<String, dynamic> json) => InsuranceLine(
    kind: json['kind']?.toString() ?? '',
    label: json['label']?.toString() ?? '',
    amount: _amount(json['amount']),
    state: json['state']?.toString() ?? 'settled',
    note: json['note']?.toString() ?? '',
    at: DateTime.tryParse(json['at']?.toString() ?? '')?.toLocal(),
  );
}

/// An order the customer did not take, behind what they owe.
class InsuranceDebt {
  final String orderId;
  final String description;
  final String reason;
  final double total;
  final double left;

  const InsuranceDebt({
    required this.orderId,
    required this.description,
    required this.reason,
    required this.total,
    required this.left,
  });

  factory InsuranceDebt.fromJson(Map<String, dynamic> json) => InsuranceDebt(
    orderId: json['orderId']?.toString() ?? '',
    description: json['description']?.toString() ?? '',
    reason: json['reason']?.toString() ?? '',
    total: _amount(json['total']),
    left: _amount(json['left']),
  );
}

/// The insurance wallet of the signed-in account (GET /api/insurance/me).
/// A customer: credit, debt, the shekels waiting for a delivery, and what the
/// next order must carry a part of. A driver or store: what they collected
/// for the platform, were paid back, and were charged for customers.
class InsuranceWallet {
  final bool enabled;
  final double fee;
  final double credit;
  final double debt;
  final double pending;
  final double toPay;
  final double minPayment;
  final double collected;
  final double compensation;
  final double charged;
  final List<InsuranceLine> lines;
  final List<InsuranceDebt> debts;

  const InsuranceWallet({
    this.enabled = false,
    this.fee = 0,
    this.credit = 0,
    this.debt = 0,
    this.pending = 0,
    this.toPay = 0,
    this.minPayment = 0,
    this.collected = 0,
    this.compensation = 0,
    this.charged = 0,
    this.lines = const [],
    this.debts = const [],
  });

  factory InsuranceWallet.fromJson(Map<String, dynamic> json) {
    final summary = json['summary'] is Map
        ? Map<String, dynamic>.from(json['summary'] as Map)
        : const <String, dynamic>{};
    List<Map<String, dynamic>> maps(Object? list) => list is List
        ? list.whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList()
        : const [];
    return InsuranceWallet(
      enabled: json['enabled'] == true,
      fee: _amount(json['fee']),
      credit: _amount(json['credit']),
      debt: _amount(json['debt']),
      pending: _amount(json['pending']),
      toPay: _amount(json['toPay']),
      minPayment: _amount(json['minPayment']),
      collected: _amount(summary['collected']),
      compensation: _amount(summary['compensation']),
      charged: _amount(summary['charged']),
      lines: maps(json['entries']).map(InsuranceLine.fromJson).toList(),
      debts: maps(json['debts']).map(InsuranceDebt.fromJson).toList(),
    );
  }
}

/// The server refused a new order: the customer owes an insurance debt and
/// must agree to pay a part of it with the order (409 INSURANCE_DEBT_UNPAID).
class InsuranceDebtRequired implements Exception {
  final String message;

  /// What is owed and why, as the debt dialog shows it.
  final InsuranceWallet wallet;

  const InsuranceDebtRequired(this.message, this.wallet);

  /// The refusal in a failed answer's body, or null.
  static InsuranceDebtRequired? of(Object? data) {
    if (data is! Map || data['code'] != 'INSURANCE_DEBT_UNPAID') return null;
    final reasons = data['reasons'] is List ? data['reasons'] as List : const [];
    return InsuranceDebtRequired(
      data['error']?.toString() ?? '',
      InsuranceWallet(
        enabled: true,
        debt: _amount(data['debt']),
        toPay: _amount(data['debt']),
        minPayment: _amount(data['minPayment']),
        debts: reasons
            .whereType<Map>()
            .map((m) => InsuranceDebt.fromJson(Map<String, dynamic>.from(m)))
            .toList(),
      ),
    );
  }

  @override
  String toString() => message;
}

class InsuranceService {
  InsuranceService({Dio? dio}) : _client = dio;

  Dio? _client;

  Dio get _dio => _client ??= MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 30),
  );

  Options _bearer(String token) =>
      Options(headers: {'Authorization': 'Bearer $token'});

  Future<InsuranceWallet> mine(String token) async {
    try {
      final res = await _dio.get('/insurance/me', options: _bearer(token));
      return InsuranceWallet.fromJson(Map<String, dynamic>.from(res.data as Map));
    } on DioException catch (e) {
      throw Exception(ErrorText.of(e));
    }
  }

  /// The driver: the store would not take back the goods of a refused order.
  Future<String> reportGoodsKept(String token, String orderId) async {
    try {
      final res = await _dio.post('/insurance/goods-kept/$orderId', options: _bearer(token));
      return (res.data is Map ? res.data['message'] : null)?.toString() ?? '';
    } on DioException catch (e) {
      throw Exception(ErrorText.of(e));
    }
  }
}

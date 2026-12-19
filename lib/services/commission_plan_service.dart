import 'package:dio/dio.dart';

import 'api_config.dart';
import 'maintenance_service.dart';

/// The two commission plans a driver or a store picks (the owner,
/// 2026-12-09): a fee per successful order with VAT added on top, or a
/// fixed monthly subscription (VAT 0). Their values are set in the
/// dashboard.
class CommissionPlans {
  static const perOrder = 'per_order';
  static const subscription = 'subscription';

  /// 'fixed' (shekels per order) or 'percent' (of the order's price).
  final String perOrderType;
  final double perOrderValue;
  final double subscriptionAmount;
  final double vatPercent;
  final int cycleDays;

  const CommissionPlans({
    this.perOrderType = 'fixed',
    this.perOrderValue = 1,
    this.subscriptionAmount = 149,
    this.vatPercent = 16,
    this.cycleDays = 30,
  });

  factory CommissionPlans.fromJson(Object? raw) {
    if (raw is! Map) return const CommissionPlans();
    final perOrder = raw['perOrder'] is Map ? raw['perOrder'] as Map : const {};
    double number(Object? value, double fallback) =>
        value is num ? value.toDouble() : fallback;
    return CommissionPlans(
      perOrderType: perOrder['type'] == 'percent' ? 'percent' : 'fixed',
      perOrderValue: number(perOrder['value'], 1),
      subscriptionAmount: number(raw['subscriptionAmount'], 149),
      vatPercent: number(raw['vatPercent'], 16),
      cycleDays: raw['cycleDays'] is num
          ? (raw['cycleDays'] as num).toInt()
          : 30,
    );
  }
}

/// A shekel amount as the plans show it: "1", "1.16", "149".
String planMoney(double value) {
  final rounded = (value * 100).round() / 100;
  return rounded == rounded.roundToDouble()
      ? rounded.toStringAsFixed(0)
      : rounded.toStringAsFixed(2);
}

/// The account's plan: the one in force, a move waiting for the end of
/// the cycle, what is owed now (the plan cannot change while it is above
/// 0) and both plans' values.
class CommissionPlanState {
  final String? plan;
  final String? pendingPlan;
  final DateTime? pendingFrom;
  final DateTime? cycleEndsAt;
  final double owed;
  final CommissionPlans settings;

  const CommissionPlanState({
    this.plan,
    this.pendingPlan,
    this.pendingFrom,
    this.cycleEndsAt,
    this.owed = 0,
    this.settings = const CommissionPlans(),
  });

  bool get canChange => owed <= 0;

  factory CommissionPlanState.fromJson(Object? raw) {
    if (raw is! Map) return const CommissionPlanState();
    String? plan(Object? value) =>
        value == CommissionPlans.perOrder ||
            value == CommissionPlans.subscription
        ? value as String
        : null;
    DateTime? date(Object? value) =>
        value == null ? null : DateTime.tryParse(value.toString())?.toLocal();
    return CommissionPlanState(
      plan: plan(raw['plan']),
      pendingPlan: plan(raw['pendingPlan']),
      pendingFrom: date(raw['pendingFrom']),
      cycleEndsAt: date(raw['cycleEndsAt']),
      owed: raw['owed'] is num ? (raw['owed'] as num).toDouble() : 0,
      settings: CommissionPlans.fromJson(raw['settings']),
    );
  }
}

/// A refused plan change: [code] COMMISSION_DUE (with [amount] owed),
/// NETWORK or another server code.
class CommissionPlanException implements Exception {
  final String code;
  final String message;
  final double amount;

  const CommissionPlanException(this.code, this.message, {this.amount = 0});

  bool get duesOwed => code == 'COMMISSION_DUE';

  @override
  String toString() => message;
}

/// The plan calls. Screens take one so tests can pass their own.
abstract interface class CommissionPlanApi {
  /// Both plans' values (public: for the sign-up screens).
  Future<CommissionPlans> plans();

  /// The signed-in driver's or store's plan.
  Future<CommissionPlanState> current(String token, {required bool store});

  /// Changes the plan; throws [CommissionPlanException].
  Future<CommissionPlanState> change(
    String token,
    String plan, {
    required bool store,
  });
}

class CommissionPlanService implements CommissionPlanApi {
  late final Dio _dio;

  CommissionPlanService({Dio? dio}) {
    _dio =
        dio ??
        Dio(
          BaseOptions(
            baseUrl: ApiConfig.apiUrl,
            headers: {'Content-Type': 'application/json'},
            connectTimeout: const Duration(seconds: 30),
            receiveTimeout: const Duration(seconds: 30),
          ),
        );
    if (dio == null) _dio.interceptors.add(MaintenanceInterceptor());
  }

  static String _path(bool store) =>
      store ? '/stores/me/billing/plan' : '/provider/commission-plan';

  @override
  Future<CommissionPlans> plans() async {
    try {
      final res = await _dio.get('/auth/commission-plans');
      return CommissionPlans.fromJson(res.data);
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  @override
  Future<CommissionPlanState> current(
    String token, {
    required bool store,
  }) async {
    try {
      final res = await _dio.get(_path(store), options: _bearer(token));
      return CommissionPlanState.fromJson(res.data);
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  @override
  Future<CommissionPlanState> change(
    String token,
    String plan, {
    required bool store,
  }) async {
    try {
      final res = await _dio.put(
        _path(store),
        data: {'plan': plan},
        options: _bearer(token),
      );
      return CommissionPlanState.fromJson(res.data);
    } on DioException catch (e) {
      throw _refusal(e);
    }
  }

  Options _bearer(String token) =>
      Options(headers: {'Authorization': 'Bearer $token'});

  CommissionPlanException _refusal(DioException e) {
    final data = e.response?.data;
    if (e.response == null || data is! Map) {
      return const CommissionPlanException('NETWORK', 'Network error');
    }
    return CommissionPlanException(
      data['code']?.toString() ?? 'ERROR',
      data['error']?.toString() ?? 'Something went wrong',
      amount: data['amount'] is num ? (data['amount'] as num).toDouble() : 0,
    );
  }
}

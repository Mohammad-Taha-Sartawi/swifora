import '../services/driver_papers_service.dart';
import '../services/money.dart';
import '../services/vehicle_papers.dart';
import 'driver_dues.dart';

class ProviderStats {
  final double dailyEarnings;
  final double monthlyEarnings;
  final int totalSuccessful;
  final int dailyOrderCount;
  final double dailyCommission;
  final double monthlyCommission;
  final double totalCommissionDue;

  /// [totalCommissionDue] line by line; null from an older server.
  final DriverDues? dues;
  final int pendingOrdersCount;
  final int offeredOrdersCount;
  final int ordersReportCount;
  final int activeOrdersCount;
  final double averageRating;
  final int ratingCount;
  final int ratingStars;
  final String? blockedUntil;
  final String? offerCooldownUntil;
  final bool isAvailable;

  /// Orders of one store under way, none picked up yet (up to 3, the owner
  /// 2026-12-20), or null.
  final StoreBatch? storeBatch;

  /// Periodic commission collection set for this driver from the dashboard.
  final CommissionBilling commissionBilling;

  /// The team's last day for papers this driver still misses, or null.
  final PapersDue? papersDue;

  /// Where his vehicle and its papers stand; null from an older server.
  final PapersState? papersState;

  /// The day (YYYY-MM-DD) his licence ran out, when new orders are stopped
  /// for it; '' otherwise.
  final String licenceOver;

  ProviderStats({
    required this.dailyEarnings,
    required this.monthlyEarnings,
    required this.totalSuccessful,
    required this.dailyOrderCount,
    required this.dailyCommission,
    required this.monthlyCommission,
    this.totalCommissionDue = 0,
    this.dues,
    required this.pendingOrdersCount,
    required this.offeredOrdersCount,
    this.ordersReportCount = 0,
    required this.activeOrdersCount,
    this.averageRating = 0,
    this.ratingCount = 0,
    this.ratingStars = 0,
    this.blockedUntil,
    this.offerCooldownUntil,
    this.isAvailable = true,
    this.storeBatch,
    this.commissionBilling = const CommissionBilling(),
    this.papersDue,
    this.papersState,
    this.licenceOver = '',
  });

  factory ProviderStats.fromJson(Map<String, dynamic> json) {
    return ProviderStats(
      dailyEarnings: (json['dailyEarnings'] ?? 0).toDouble(),
      monthlyEarnings: (json['monthlyEarnings'] ?? 0).toDouble(),
      totalSuccessful: (json['totalSuccessful'] ?? 0).toInt(),
      dailyOrderCount: (json['dailyOrderCount'] ?? 0).toInt(),
      dailyCommission: (json['dailyCommission'] ?? 0).toDouble(),
      monthlyCommission: (json['monthlyCommission'] ?? 0).toDouble(),
      totalCommissionDue: (json['totalCommissionDue'] ?? 0).toDouble(),
      dues: DriverDues.fromJson(json['dues']),
      pendingOrdersCount: (json['pendingOrdersCount'] ?? 0).toInt(),
      offeredOrdersCount: (json['offeredOrdersCount'] ?? 0).toInt(),
      ordersReportCount: (json['ordersReportCount'] ?? 0).toInt(),
      activeOrdersCount: (json['activeOrdersCount'] ?? 0).toInt(),
      averageRating: (json['averageRating'] ?? 0).toDouble(),
      ratingCount: (json['ratingCount'] ?? 0).toInt(),
      ratingStars: (json['ratingStars'] ?? 0).toInt(),
      blockedUntil: json['blockedUntil']?.toString(),
      offerCooldownUntil: json['offerCooldownUntil']?.toString(),
      isAvailable: json['isAvailable'] != false,
      storeBatch: StoreBatch.fromJson(json['storeBatch']),
      commissionBilling: CommissionBilling.fromJson(json['commissionBilling']),
      papersDue: PapersDue.fromJson(json['papersDue']),
      papersState: PapersState.of(json['papersState']),
      licenceOver: json['licenceOver']?.toString() ?? '',
    );
  }
}

/// The driver's orders of one store, none picked up yet: while [open] they
/// may take more of that store's orders, up to [max] in all.
class StoreBatch {
  final bool open;
  final String storeName;
  final int count;
  final int max;

  const StoreBatch({
    required this.open,
    required this.storeName,
    required this.count,
    required this.max,
  });

  /// The store's name as shown: «—» when the server sent none.
  String get displayName => storeName.isEmpty ? '—' : storeName;

  static StoreBatch? fromJson(Object? json) {
    if (json is! Map) return null;
    final count = (json['count'] as num?)?.toInt() ?? 0;
    if (count <= 0) return null;
    return StoreBatch(
      open: json['open'] == true,
      storeName: json['storeName']?.toString() ?? '',
      count: count,
      max: (json['max'] as num?)?.toInt() ?? 3,
    );
  }
}

/// Where the driver stands in the periodic commission collection.
enum CommissionBillingStage {
  /// Collection is not turned on for this driver.
  off,

  /// Counting down to the end of the current cycle.
  cycle,

  /// The cycle ended with commission due: pay before [CommissionBilling.graceEndsAt].
  grace,

  /// Not paid in time: no availability, offers or new orders until the
  /// payment is confirmed with a code.
  frozen,
}

class CommissionBilling {
  final bool enabled;
  final CommissionBillingStage stage;
  final int cycleDays;
  final int graceDays;
  final DateTime? cycleEndsAt;
  final DateTime? graceEndsAt;
  final DateTime? frozenAt;

  /// Set while the payment code box is locked after too many wrong codes.
  final DateTime? codeLockedUntil;

  /// What a payment of all that is due takes now, from a server that says
  /// it.
  final double? payable;

  const CommissionBilling({
    this.enabled = false,
    this.stage = CommissionBillingStage.off,
    this.cycleDays = 30,
    this.graceDays = 3,
    this.cycleEndsAt,
    this.graceEndsAt,
    this.frozenAt,
    this.codeLockedUntil,
    this.payable,
  });

  bool get isFrozen => stage == CommissionBillingStage.frozen;
  bool get isInGrace => stage == CommissionBillingStage.grace;

  /// The driver must act now: pay before the deadline, or pay to unfreeze.
  bool get needsAttention => isFrozen || isInGrace;

  /// The whole shekels to pay now of [due] (the owner, 2026-12-23).
  double payableOf(double due) => payableNow(due, payable);

  /// A payment is asked for: the grace days run with one shekel or more
  /// due, or the service is frozen until it is paid.
  bool asksToPay(double due) => isFrozen || (isInGrace && payableOf(due) >= 1);

  static DateTime? _date(Object? value) =>
      value == null ? null : DateTime.tryParse(value.toString())?.toLocal();

  static CommissionBillingStage _stage(Object? value) {
    switch (value) {
      case 'cycle':
        return CommissionBillingStage.cycle;
      case 'grace':
        return CommissionBillingStage.grace;
      case 'frozen':
        return CommissionBillingStage.frozen;
      default:
        return CommissionBillingStage.off;
    }
  }

  /// Older servers do not send it: collection is then off.
  factory CommissionBilling.fromJson(Object? raw) {
    if (raw is! Map) return const CommissionBilling();
    final json = Map<String, dynamic>.from(raw);
    return CommissionBilling(
      enabled: json['enabled'] == true,
      stage: _stage(json['stage']),
      cycleDays: (json['cycleDays'] as num?)?.toInt() ?? 30,
      graceDays: (json['graceDays'] as num?)?.toInt() ?? 3,
      cycleEndsAt: _date(json['cycleEndsAt']),
      graceEndsAt: _date(json['graceEndsAt']),
      frozenAt: _date(json['frozenAt']),
      codeLockedUntil: _date(json['codeLockedUntil']),
      payable: (json['payable'] as num?)?.toDouble(),
    );
  }
}

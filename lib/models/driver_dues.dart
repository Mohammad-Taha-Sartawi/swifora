/// What the driver owes the platform, line by line (the owner, 2026-12-23),
/// as the server sends it with the stats (services/driverDues.js). The lines
/// add up to the total. Null from an older server: only the total shows.
class DriverDues {
  final double commission;
  final int commissionOrders;
  final double vat;
  final double vatPercent;
  final double subscription;

  /// Collected in cash from the customers for the platform.
  final double insurance;
  final int insuranceOrders;

  /// Charged by the team for a customer.
  final double charged;

  /// Paid back to the driver, off what he owes.
  final double compensation;
  final double partialPaid;

  /// Left from before (above zero), or the driver's credit (below).
  final double other;
  final double credit;
  final DriverTerms terms;

  const DriverDues({
    this.commission = 0,
    this.commissionOrders = 0,
    this.vat = 0,
    this.vatPercent = 0,
    this.subscription = 0,
    this.insurance = 0,
    this.insuranceOrders = 0,
    this.charged = 0,
    this.compensation = 0,
    this.partialPaid = 0,
    this.other = 0,
    this.credit = 0,
    this.terms = const DriverTerms(),
  });

  static DriverDues? fromJson(Object? json) {
    if (json is! Map) return null;
    double money(String key) => (json[key] as num?)?.toDouble() ?? 0;
    int count(String key) => (json[key] as num?)?.toInt() ?? 0;
    return DriverDues(
      commission: money('commission'),
      commissionOrders: count('commissionOrders'),
      vat: money('vat'),
      vatPercent: money('vatPercent'),
      subscription: money('subscription'),
      insurance: money('insurance'),
      insuranceOrders: count('insuranceOrders'),
      charged: money('charged'),
      compensation: money('compensation'),
      partialPaid: money('partialPaid'),
      other: money('other'),
      credit: money('credit'),
      terms: DriverTerms.fromJson(json['terms']),
    );
  }
}

/// How the driver's next order is charged.
class DriverTerms {
  final bool subscription;

  /// Set during the driver's free month.
  final DateTime? freeUntil;
  final bool percent;
  final double commissionValue;
  final double vatPercent;
  final double subscriptionAmount;

  /// 0 while the order insurance is off.
  final double insuranceFee;

  const DriverTerms({
    this.subscription = false,
    this.freeUntil,
    this.percent = false,
    this.commissionValue = 1,
    this.vatPercent = 0,
    this.subscriptionAmount = 0,
    this.insuranceFee = 0,
  });

  static DriverTerms fromJson(Object? json) {
    if (json is! Map) return const DriverTerms();
    double number(String key) => (json[key] as num?)?.toDouble() ?? 0;
    return DriverTerms(
      subscription: json['plan'] == 'subscription',
      freeUntil: DateTime.tryParse(
        json['freeUntil']?.toString() ?? '',
      )?.toLocal(),
      percent: json['commissionType'] == 'percent',
      commissionValue: number('commissionValue'),
      vatPercent: number('vatPercent'),
      subscriptionAmount: number('subscriptionAmount'),
      insuranceFee: number('insuranceFee'),
    );
  }

  static double _round(double value) => (value * 100).round() / 100;

  /// The commission with its VAT on an order of [price], rounded as the
  /// server rounds it (services/commissionSettings.js).
  double commissionOn(double price) {
    if (subscription) return 0;
    final net = _round(
      percent ? price * commissionValue / 100 : commissionValue,
    );
    return _round(net + _round(net * vatPercent / 100));
  }
}

/// The driver's earnings history (GET /api/provider/earnings-history):
/// orders, the driver's earnings and the platform commission per month, and
/// per day of one month. Counted like the home screen's figures: Palestine
/// time, by when the customer accepted the offer.
library;

double _money(Object? value) =>
    value is num ? value.toDouble() : double.tryParse('$value') ?? 0;

int _count(Object? value) =>
    value is num ? value.toInt() : int.tryParse('$value') ?? 0;

/// One period's figures.
class EarningsFigures {
  /// Orders booked in the period (accepted, under way or completed).
  final int orders;
  final int completedOrders;

  /// What the driver earned (shekels).
  final double earnings;

  /// The platform commission booked (VAT included; shekels).
  final double commission;

  const EarningsFigures({
    this.orders = 0,
    this.completedOrders = 0,
    this.earnings = 0,
    this.commission = 0,
  });

  factory EarningsFigures.fromJson(Map<String, dynamic> json) =>
      EarningsFigures(
        orders: _count(json['orders']),
        completedOrders: _count(json['completedOrders']),
        earnings: _money(json['earnings']),
        commission: _money(json['commission']),
      );
}

/// One month in the list.
class EarningsMonth {
  /// `YYYY-MM`, as the server takes it back for the month's days.
  final String key;
  final int year;
  final int month;
  final EarningsFigures figures;

  const EarningsMonth({
    required this.key,
    required this.year,
    required this.month,
    this.figures = const EarningsFigures(),
  });

  factory EarningsMonth.fromJson(Map<String, dynamic> json) => EarningsMonth(
    key: json['key']?.toString() ?? '',
    year: _count(json['year']),
    month: _count(json['month']),
    figures: EarningsFigures.fromJson(json),
  );
}

/// One day of a month.
class EarningsDay {
  /// `YYYY-MM-DD`, the day in Palestine.
  final String date;
  final EarningsFigures figures;

  const EarningsDay({
    required this.date,
    this.figures = const EarningsFigures(),
  });

  factory EarningsDay.fromJson(Map<String, dynamic> json) => EarningsDay(
    date: json['date']?.toString() ?? '',
    figures: EarningsFigures.fromJson(json),
  );
}

/// A month's totals and its days that had orders (latest first).
class EarningsMonthDays {
  final String key;
  final EarningsFigures totals;
  final List<EarningsDay> days;

  const EarningsMonthDays({
    required this.key,
    this.totals = const EarningsFigures(),
    this.days = const [],
  });

  factory EarningsMonthDays.fromJson(Map<String, dynamic> json) {
    final totals = json['totals'];
    final days = json['days'];
    return EarningsMonthDays(
      key: json['key']?.toString() ?? '',
      totals: totals is Map
          ? EarningsFigures.fromJson(Map<String, dynamic>.from(totals))
          : const EarningsFigures(),
      days: days is List
          ? days
                .whereType<Map>()
                .map(
                  (day) => EarningsDay.fromJson(Map<String, dynamic>.from(day)),
                )
                .toList()
          : const [],
    );
  }
}

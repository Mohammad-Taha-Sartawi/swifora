// The driver's earnings history ("سجل الأرباح"): the last 12 months with
// orders, earnings and the platform commission; a month opens its days.
// Loading, empty, and error-with-retry states (never zeros on a failure).
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/driver_earnings.dart';
import 'package:swifora/screens/earnings_history_screen.dart';
import 'package:swifora/services/theme_service.dart';

Widget _app(Widget home, {Locale locale = const Locale('ar')}) => MaterialApp(
  theme: AppTheme.light,
  locale: locale,
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: home,
);

Map<String, dynamic> _monthJson(
  int year,
  int month, {
  int orders = 0,
  num earnings = 0,
  num commission = 0,
}) => {
  'key': '$year-${month.toString().padLeft(2, '0')}',
  'year': year,
  'month': month,
  'from': '2026-11-30T22:00:00.000Z',
  'to': '2026-12-31T22:00:00.000Z',
  'orders': orders,
  'completedOrders': orders,
  'earnings': earnings,
  'commission': commission,
  'commissionVat': 0,
  'commissionDue': 0,
};

/// December 2026 back to January 2026; December and October had orders.
List<EarningsMonth> _year() => [
  for (var month = 12; month >= 1; month--)
    EarningsMonth.fromJson(
      month == 12
          ? _monthJson(2026, 12, orders: 7, earnings: 315.5, commission: 31.55)
          : month == 10
          ? _monthJson(2026, 10, orders: 3, earnings: 90, commission: 9)
          : _monthJson(2026, month),
    ),
];

EarningsMonthDays _december() => EarningsMonthDays.fromJson({
  'key': '2026-12',
  'year': 2026,
  'month': 12,
  'totals': {
    'orders': 7,
    'completedOrders': 6,
    'earnings': 315.5,
    'commission': 31.55,
  },
  'days': [
    {'date': '2026-12-11', 'orders': 4, 'earnings': 200, 'commission': 20},
    {'date': '2026-12-01', 'orders': 3, 'earnings': 115.5, 'commission': 11.55},
  ],
});

void main() {
  group('model', () {
    test('reads months, days and totals; missing fields are zeros', () {
      final month = EarningsMonth.fromJson(
        _monthJson(2026, 12, orders: 7, earnings: 315.5, commission: 31.55),
      );
      expect(month.key, '2026-12');
      expect(month.figures.orders, 7);
      expect(month.figures.earnings, 315.5);
      expect(month.figures.commission, 31.55);

      final days = _december();
      expect(days.totals.completedOrders, 6);
      expect(days.days.map((d) => d.date), ['2026-12-11', '2026-12-01']);
      expect(days.days.first.figures.earnings, 200);

      final empty = EarningsMonthDays.fromJson({'key': '2026-11'});
      expect(empty.days, isEmpty);
      expect(empty.totals.orders, 0);
    });
  });

  testWidgets('shows loading, then the 12 months with their three figures', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 6000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);

    final pending = Completer<List<EarningsMonth>>();
    await tester.pumpWidget(
      _app(EarningsHistoryScreen(loadMonths: () => pending.future)),
    );
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    pending.complete(_year());
    await tester.pumpAndSettle();

    expect(find.text('سجل الأرباح'), findsOneWidget);
    expect(find.byKey(const Key('earningsMonth_2026-12')), findsOneWidget);
    expect(find.byKey(const Key('earningsMonth_2026-01')), findsOneWidget);
    expect(find.text('كانون الأول 2026'), findsOneWidget);
    expect(find.text('تشرين الأول 2026'), findsOneWidget);
    expect(find.text('هذا الشهر'), findsOneWidget);

    final december = find.byKey(const Key('earningsMonth_2026-12'));
    Finder inDecember(String text) =>
        find.descendant(of: december, matching: find.text(text));
    expect(inDecember('7'), findsOneWidget);
    expect(inDecember('315.50 ILS'), findsOneWidget);
    expect(inDecember('31.55 ILS'), findsOneWidget);
    expect(inDecember('الطلبات'), findsOneWidget);
    expect(inDecember('أرباحك'), findsOneWidget);
    expect(inDecember('عمولة المنصة'), findsOneWidget);

    final october = find.byKey(const Key('earningsMonth_2026-10'));
    expect(
      find.descendant(of: october, matching: find.text('90 ILS')),
      findsOneWidget,
    );
  });

  testWidgets('tapping a month opens its days with the month total', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 4000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);

    final opened = <String>[];
    await tester.pumpWidget(
      _app(
        EarningsHistoryScreen(
          loadMonths: () async => _year(),
          loadMonth: (key) async {
            opened.add(key);
            return _december();
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('earningsMonth_2026-12')));
    await tester.pumpAndSettle();

    expect(opened, ['2026-12']);
    expect(find.byType(EarningsMonthScreen), findsOneWidget);
    // The month's name is the title.
    expect(
      find.descendant(
        of: find.byType(AppBar),
        matching: find.text('كانون الأول 2026'),
      ),
      findsOneWidget,
    );

    final total = find.byKey(const Key('earningsMonthTotal'));
    expect(
      find.descendant(of: total, matching: find.text('مجموع الشهر')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: total, matching: find.text('315.50 ILS')),
      findsOneWidget,
    );

    final day = find.byKey(const Key('earningsDay_2026-12-11'));
    expect(
      find.descendant(of: day, matching: find.text('11/12/2026')),
      findsOneWidget,
    );
    expect(find.descendant(of: day, matching: find.text('4')), findsOneWidget);
    expect(
      find.descendant(of: day, matching: find.text('200 ILS')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: day, matching: find.text('20 ILS')),
      findsOneWidget,
    );
    final first = find.byKey(const Key('earningsDay_2026-12-01'));
    expect(
      find.descendant(of: first, matching: find.text('11.55 ILS')),
      findsOneWidget,
    );
  });

  testWidgets('a failed load shows an error, never zeros; retry loads', (
    tester,
  ) async {
    var calls = 0;
    await tester.pumpWidget(
      _app(
        EarningsHistoryScreen(
          loadMonths: () async {
            calls++;
            if (calls == 1) throw Exception('offline');
            return _year();
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('تعذّر تحميل سجل الأرباح.'), findsOneWidget);
    expect(find.text('0 ILS'), findsNothing);
    expect(find.text('لا توجد أرباح بعد'), findsNothing);
    expect(find.byKey(const Key('earningsMonth_2026-12')), findsNothing);

    await tester.tap(find.text('إعادة المحاولة'));
    await tester.pumpAndSettle();
    expect(calls, 2);
    expect(find.byKey(const Key('earningsMonth_2026-12')), findsOneWidget);
  });

  testWidgets('no orders in 12 months: an empty state, not a list of zeros', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        EarningsHistoryScreen(
          loadMonths: () async => [
            for (var month = 12; month >= 1; month--)
              EarningsMonth.fromJson(_monthJson(2026, month)),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('لا توجد أرباح بعد'), findsOneWidget);
    expect(find.byKey(const Key('earningsMonth_2026-12')), findsNothing);
  });

  testWidgets('a month: error with retry, and a month without orders', (
    tester,
  ) async {
    var calls = 0;
    await tester.pumpWidget(
      _app(
        EarningsMonthScreen(
          monthKey: '2026-11',
          year: 2026,
          month: 11,
          loadMonth: (key) async {
            calls++;
            if (calls == 1) throw Exception('offline');
            return EarningsMonthDays.fromJson({'key': key, 'days': []});
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('تعذّر تحميل أيام هذا الشهر.'), findsOneWidget);
    expect(find.byKey(const Key('earningsMonthTotal')), findsNothing);

    await tester.tap(find.text('إعادة المحاولة'));
    await tester.pumpAndSettle();
    expect(calls, 2);
    expect(find.text('لا توجد طلبات في هذا الشهر'), findsOneWidget);
  });

  testWidgets('English labels', (tester) async {
    tester.view.physicalSize = const Size(1080, 4000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      _app(
        EarningsHistoryScreen(
          loadMonths: () async => _year(),
          loadMonth: (_) async => _december(),
        ),
        locale: const Locale('en'),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Earnings history'), findsOneWidget);
    expect(find.text('December 2026'), findsOneWidget);
    expect(find.text('This month'), findsOneWidget);
    expect(find.text('Platform commission'), findsWidgets);

    await tester.tap(find.byKey(const Key('earningsMonth_2026-12')));
    await tester.pumpAndSettle();
    expect(find.text('Month total'), findsOneWidget);
  });

  testWidgets('fits a small phone in both languages', (tester) async {
    tester.view.physicalSize = const Size(640, 1136);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);

    for (final locale in const [Locale('ar'), Locale('en')]) {
      await tester.pumpWidget(
        _app(
          EarningsHistoryScreen(
            key: UniqueKey(),
            loadMonths: () async => _year(),
            loadMonth: (_) async => _december(),
          ),
          locale: locale,
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.tap(find.byKey(const Key('earningsMonth_2026-12')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    }
  });
}

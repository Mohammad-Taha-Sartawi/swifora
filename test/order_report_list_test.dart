// The orders report, design "ب" (the owner, 2026-12-08): filters with
// their counts (all, under way, delivered, not done), the orders by day,
// and one short card each with its time and prices, the rating and
// "order again".
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/my_orders_screen.dart';
import 'package:swifora/screens/order_report_screen.dart';

import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  final now = DateTime.now();
  String at(int daysAgo) =>
      now.subtract(Duration(days: daysAgo)).toUtc().toIso8601String();

  Map<String, dynamic> order(
    String id,
    String status, {
    int daysAgo = 0,
    Map<String, dynamic> extra = const {},
  }) => {
    '_id': id,
    'type': 'product',
    'description': 'Order $id',
    'area': 'Bethlehem',
    'status': status,
    'createdAt': at(daysAgo),
    ...extra,
  };

  Future<void> pumpReport(WidgetTester tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      harness.app(
        MyOrdersScreen(
          token: 'test-token',
          titleKey: 'orders_report',
          readOnlyReport: true,
          user: Ux03Harness.customer,
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Finder chip(String name) => find.byKey(Key('reportFilter:$name'));

  testWidgets('the filters count the orders and show only their own', (
    tester,
  ) async {
    harness.api.customerOrders = [
      order('a', 'offered'),
      order('b', 'completed'),
      order('c', 'completed', daysAgo: 1),
      order('d', 'cancelled', daysAgo: 1),
      order('e', 'expired', daysAgo: 3),
    ];
    await pumpReport(tester);
    expect(
      find.descendant(of: chip('all'), matching: find.text('All 5')),
      findsOne,
    );
    expect(
      find.descendant(of: chip('active'), matching: find.text('Under way 1')),
      findsOne,
    );
    expect(
      find.descendant(of: chip('done'), matching: find.text('Delivered 2')),
      findsOne,
    );
    expect(
      find.descendant(of: chip('notDone'), matching: find.text('Not done 2')),
      findsOne,
    );

    await tester.tap(chip('done'));
    await tester.pump();
    expect(find.byKey(const Key('reportOrder:b')), findsOne);
    expect(find.byKey(const Key('reportOrder:c')), findsOne);
    expect(find.byKey(const Key('reportOrder:a')), findsNothing);
    expect(find.byKey(const Key('reportOrder:d')), findsNothing);

    await tester.tap(chip('notDone'));
    await tester.pump();
    expect(find.byKey(const Key('reportOrder:d')), findsOne);
    expect(find.byKey(const Key('reportOrder:e')), findsOne);
    expect(find.byKey(const Key('reportOrder:b')), findsNothing);
  });

  testWidgets('the orders come under their day, newest first', (tester) async {
    harness.api.customerOrders = [
      order('old', 'completed', daysAgo: 1),
      order('new', 'completed'),
    ];
    await pumpReport(tester);
    final today = find.byKey(const Key('reportDay:Today'));
    final yesterday = find.byKey(const Key('reportDay:Yesterday'));
    expect(today, findsOne);
    expect(yesterday, findsOne);
    double top(Finder f) => tester.getTopLeft(f).dy;
    expect(top(today), lessThan(top(find.byKey(const Key('reportOrder:new')))));
    expect(
      top(find.byKey(const Key('reportOrder:new'))),
      lessThan(top(yesterday)),
    );
    expect(
      top(yesterday),
      lessThan(top(find.byKey(const Key('reportOrder:old')))),
    );
  });

  testWidgets('a store order: its store, what was asked, where, the prices', (
    tester,
  ) async {
    harness.api.customerOrders = [
      order(
        's',
        'completed',
        extra: {
          'storeOrderId': 'so1',
          'store': {'name': 'nimer'},
          'storeItems': 'Two falafel sandwiches',
          'goodsPrice': 35,
          'price': 10,
        },
      ),
    ];
    await pumpReport(tester);
    final card = find.byKey(const Key('reportOrder:s'));
    expect(
      find.descendant(of: card, matching: find.text('Order from nimer')),
      findsOne,
    );
    expect(
      find.descendant(
        of: card,
        matching: find.text('Two falafel sandwiches → Bethlehem'),
      ),
      findsOne,
    );
    expect(
      find.descendant(
        of: card,
        matching: find.textContaining('Goods 35.00 ₪ · Delivery 10.00 ₪'),
      ),
      findsOne,
    );
  });

  testWidgets('delivered: rate it once, then the rating; order it again', (
    tester,
  ) async {
    harness.api.customerOrders = [
      order('unrated', 'completed'),
      order(
        'rated',
        'completed',
        extra: {
          'myRating': {'rating': 4},
        },
      ),
      order('open', 'offered'),
    ];
    await pumpReport(tester);
    expect(find.byKey(const Key('rateOrder:unrated')), findsOne);
    expect(find.byKey(const Key('rateOrder:rated')), findsNothing);
    expect(
      tester.widget<Text>(find.byKey(const Key('reportRating:rated'))).data,
      '4',
    );
    expect(find.byKey(const Key('orderAgain:unrated')), findsOne);
    expect(find.byKey(const Key('orderAgain:open')), findsNothing);
    expect(find.byKey(const Key('rateOrder:open')), findsNothing);
  });

  testWidgets('a finished order opens its report', (tester) async {
    harness.api.customerOrders = [order('b', 'completed')];
    await pumpReport(tester);
    await tester.tap(find.byKey(const Key('myOrder:b')));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(find.byType(OrderReportScreen), findsOne);
  });

  testWidgets('a filter with nothing in it says so', (tester) async {
    harness.api.customerOrders = [order('b', 'completed')];
    await pumpReport(tester);
    await tester.tap(chip('notDone'));
    await tester.pump();
    expect(find.text('No orders here.'), findsOne);
  });
}

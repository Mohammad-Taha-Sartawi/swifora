// The driver's orders report, design "ب" like the customer's (the owner,
// 2026-12-08): filters with counts (all, delivered, offer not chosen,
// refused), the records by day, a short card that opens to the whole order.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/rejected_orders_screen.dart';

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

  Map<String, dynamic> record(
    String id,
    String type, {
    int daysAgo = 0,
    Map<String, dynamic> extra = const {},
  }) => {
    '_id': id,
    'type': 'product',
    'description': 'Order $id',
    'area': 'Bethlehem',
    'location': 'Near the square',
    'recordType': type,
    'reportAt': at(daysAgo),
    ...extra,
  };

  Future<void> pump(WidgetTester tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      harness.app(
        const RejectedOrdersScreen(token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Finder chip(String name) => find.byKey(Key('reportFilter:$name'));

  testWidgets('filters with counts, each showing its own records', (
    tester,
  ) async {
    harness.api.driverReport = [
      record('a', 'delivered', extra: {'price': 20}),
      record('b', 'offer_not_selected', extra: {'offeredPrice': 15}),
      record('c', 'rejected', daysAgo: 1),
      record('d', 'delivered', daysAgo: 1),
    ];
    await pump(tester);
    expect(
      find.descendant(of: chip('all'), matching: find.text('All 4')),
      findsOne,
    );
    expect(
      find.descendant(
        of: chip('delivered'),
        matching: find.text('Delivered 2'),
      ),
      findsOne,
    );
    expect(
      find.descendant(
        of: chip('notSelected'),
        matching: find.text('Offer not chosen 1'),
      ),
      findsOne,
    );
    expect(
      find.descendant(of: chip('rejected'), matching: find.text('Refused 1')),
      findsOne,
    );
    expect(find.byKey(const Key('reportDay:Today')), findsOne);
    expect(find.byKey(const Key('reportDay:Yesterday')), findsOne);

    await tester.tap(chip('rejected'));
    await tester.pump();
    expect(find.byKey(const Key('reportOrder:rejected:c')), findsOne);
    expect(find.byKey(const Key('reportOrder:delivered:a')), findsNothing);
  });

  testWidgets('a delivered order: its price, and rating the customer once', (
    tester,
  ) async {
    harness.api.driverReport = [
      record('a', 'delivered', extra: {'price': 20}),
      record('b', 'delivered', extra: {'price': 15, 'customerRating': 5}),
    ];
    await pump(tester);
    final card = find.byKey(const Key('reportOrder:delivered:a'));
    expect(
      find.descendant(
        of: card,
        matching: find.textContaining('Delivery 20.00 ₪'),
      ),
      findsOne,
    );
    expect(find.byKey(const Key('rateCustomer:a')), findsOne);
    expect(find.byKey(const Key('rateCustomer:b')), findsNothing);
    expect(
      tester
          .widget<Text>(find.byKey(const Key('reportRating:delivered:b')))
          .data,
      '5',
    );
  });

  testWidgets('a tap opens the whole order, another closes it', (tester) async {
    harness.api.driverReport = [
      record('c', 'rejected', extra: {'reason': 'offer_expired'}),
    ];
    await pump(tester);
    final more = find.byKey(const Key('reportMore:rejected:c'));
    expect(more, findsNothing);
    expect(find.text('Near the square'), findsNothing);

    await tester.tap(find.byKey(const Key('myOrder:rejected:c')));
    await tester.pump();
    expect(more, findsOne);
    expect(find.text('Near the square'), findsOne);

    await tester.tap(find.byKey(const Key('myOrder:rejected:c')));
    await tester.pump();
    expect(more, findsNothing);
  });
}

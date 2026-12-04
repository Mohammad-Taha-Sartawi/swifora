// "Order again": a finished order opens a new order filled in with the same
// details; the customer reviews it and sends it themselves.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/my_orders_screen.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, String status) => {
  '_id': id,
  'type': 'goods',
  'status': status,
  'description': 'Two boxes of books',
  'location': 'Al-Masyoun, next to the bakery',
  'phone': '0599123456',
  'createdAt': '2026-11-19T18:00:00.000Z',
  'estimatedTime': 20,
  'price': 20,
};

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> pumpReport(WidgetTester tester, {bool withUser = true}) async {
    await tester.pumpWidget(
      harness.app(
        MyOrdersScreen(
          token: 'test-token',
          titleKey: 'orders_report',
          readOnlyReport: true,
          user: withUser ? Ux03Harness.customer : null,
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
  }

  testWidgets('finished orders offer "order again", open ones do not', (
    tester,
  ) async {
    harness.api.customerOrders = [
      _order('done', 'completed'),
      _order('nobody', 'expired'),
      _order('open', 'pending'),
    ];
    await pumpReport(tester);

    expect(find.byKey(const Key('orderAgain:done')), findsOneWidget);
    expect(find.byKey(const Key('orderAgain:nobody')), findsOneWidget);
    expect(find.byKey(const Key('orderAgain:open')), findsNothing);
  });

  testWidgets('without the signed-in customer there is no button', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('done', 'completed')];
    await pumpReport(tester, withUser: false);
    expect(find.byKey(const Key('orderAgain:done')), findsNothing);
  });

  testWidgets('the new order starts with the same details and is sent only '
      'by the customer', (tester) async {
    harness.api.customerOrders = [_order('done', 'completed')];
    await pumpReport(tester);

    final again = find.byKey(const Key('orderAgain:done'));
    await tester.ensureVisible(again);
    await settle(tester);
    await tester.tap(again);
    await settle(tester);

    // The new order screen, with the note and the copied details.
    expect(find.byKey(const Key('orderAgainNote')), findsOneWidget);
    expect(find.text('Two boxes of books'), findsOneWidget);
    expect(find.text('Al-Masyoun, next to the bakery'), findsOneWidget);
    expect(find.text('0599123456'), findsOneWidget);
    expect(harness.api.createdOrders, isEmpty, reason: 'nothing sent yet');

    // The customer changes the address, then sends.
    await tester.enterText(
      find.text('Al-Masyoun, next to the bakery'),
      'Al-Tireh, building 4',
    );
    final send = find.byKey(const Key('submitOrderButton'));
    await tester.ensureVisible(send);
    await settle(tester);
    await tester.tap(send);
    await settle(tester);

    expect(harness.api.createdOrders, hasLength(1));
    final sent = harness.api.createdOrders.single;
    expect(sent['type'], 'goods');
    expect(sent['description'], 'Two boxes of books');
    expect(sent['location'], 'Al-Tireh, building 4');
    expect(sent['phone'], '0599123456');
  });

  // Review finding 16 (2026-12-04): sending again after a lost answer made a
  // second order. The same order now carries the same id, so the server
  // returns the one it made.
  testWidgets('sending the same order again sends the same request id', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('done', 'completed')];
    await pumpReport(tester);
    final again = find.byKey(const Key('orderAgain:done'));
    await tester.ensureVisible(again);
    await settle(tester);
    await tester.tap(again);
    await settle(tester);

    harness.api.createOrderFails = true;
    final send = find.byKey(const Key('submitOrderButton'));
    await tester.ensureVisible(send);
    await settle(tester);
    await tester.tap(send);
    await settle(tester);
    expect(harness.api.createdOrders, hasLength(1));

    // Changed, then sent again: a new order, a new id.
    await tester.enterText(
      find.text('Al-Masyoun, next to the bakery'),
      'Al-Tireh, building 4',
    );
    await tester.ensureVisible(send);
    await settle(tester);
    await tester.tap(send);
    await settle(tester);
    expect(harness.api.createdOrders, hasLength(2));

    // The same again: the same id.
    harness.api.createOrderFails = false;
    await tester.ensureVisible(send);
    await settle(tester);
    await tester.tap(send);
    await settle(tester);
    expect(harness.api.createdOrders, hasLength(3));

    final ids = harness.api.createdOrders
        .map((body) => body['requestId'] as String?)
        .toList();
    for (final id in ids) {
      expect(id, matches(RegExp(r'^[0-9a-f]{32}$')));
    }
    expect(ids[1], isNot(ids[0]), reason: 'a changed order is a new one');
    expect(ids[2], ids[1], reason: 'the same order again');
  });
}

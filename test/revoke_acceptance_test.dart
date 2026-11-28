// A customer can take back an accepted offer while the driver has not
// started the delivery: the button shows on accepted orders only, asks
// first, and the order is open again afterwards.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/my_orders_screen.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, String status) => {
  '_id': id,
  'type': 'product',
  'status': status,
  'description': 'Bread and milk',
  'createdAt': '2026-11-19T18:00:00.000Z',
  'acceptedAt': '2026-11-19T18:05:00.000Z',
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

  Future<void> pumpOrders(WidgetTester tester) async {
    await tester.pumpWidget(
      harness.app(
        const MyOrdersScreen(token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
  }

  final revokeA = find.byKey(const Key('revokeAcceptance:a-1'));

  testWidgets('only an accepted order offers it, and only after confirming', (
    tester,
  ) async {
    harness.api.customerOrders = [
      _order('a-1', 'accepted'),
      _order('f-1', 'fulfilling'),
    ];
    await pumpOrders(tester);

    expect(revokeA, findsOneWidget);
    expect(
      find.byKey(const Key('revokeAcceptance:f-1')),
      findsNothing,
      reason: 'the driver already started this delivery',
    );

    await tester.tap(revokeA);
    await settle(tester);
    expect(find.text('Cancel the accepted offer?'), findsOneWidget);
    await tester.tap(find.text('Cancel').last);
    await settle(tester);
    expect(harness.api.revokedAcceptances, isEmpty);

    await tester.tap(revokeA);
    await settle(tester);
    await tester.tap(find.text('Cancel the accepted offer').last);
    await settle(tester);

    expect(harness.api.revokedAcceptances, ['a-1']);
    expect(find.textContaining('open for new offers'), findsOneWidget);
    expect(revokeA, findsNothing, reason: 'the order is open again');
  });

  testWidgets('a delivery that has just started says so', (tester) async {
    harness.api.customerOrders = [_order('a-1', 'accepted')];
    harness.api.revokeConflict = true;
    await pumpOrders(tester);

    await tester.tap(revokeA);
    await settle(tester);
    await tester.tap(find.text('Cancel the accepted offer').last);
    await settle(tester);

    expect(harness.api.revokedAcceptances, isEmpty);
    expect(find.textContaining('already started the delivery'), findsOneWidget);
  });
}

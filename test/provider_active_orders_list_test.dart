// The driver's "Active orders" screen lists only orders under way. A server
// that still sends the driver's whole history (finished and cancelled
// orders too) must not leave a blank page instead of "No active orders".
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });

  tearDown(() => harness.dispose());

  Map<String, dynamic> order(String id, String status) => {
    '_id': id,
    'type': 'product',
    'description': 'Order $id',
    'status': status,
    'price': 20,
    'createdAt': DateTime.now().toIso8601String(),
  };

  testWidgets('only finished orders: "No active orders", not a blank page', (
    tester,
  ) async {
    harness.api.activeOrders = [
      order('1', 'completed'),
      order('2', 'cancelled'),
      order('3', 'completed'),
    ];
    await harness.pumpScreen(tester, Ux03Screen.providerActive);
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('No active orders'), findsOneWidget);
    expect(
      find.text('Orders customers accept from you will appear here.'),
      findsOneWidget,
    );
    expect(find.text('Order 1'), findsNothing);
  });

  testWidgets('a mixed list shows only the orders under way', (tester) async {
    harness.api.activeOrders = [
      order('1', 'completed'),
      order('2', 'accepted'),
      order('3', 'cancelled'),
      order('4', 'fulfilling'),
    ];
    await harness.pumpScreen(tester, Ux03Screen.providerActive);
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('No active orders'), findsNothing);
    expect(find.textContaining('Order 2'), findsOneWidget);
    // The larger 2026-12-15 type puts the second card below the test
    // window; the list builds lazily, so scroll to it.
    await tester.scrollUntilVisible(
      find.textContaining('Order 4'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.textContaining('Order 4'), findsOneWidget);
    expect(find.textContaining('Order 1'), findsNothing);
    expect(find.textContaining('Order 3'), findsNothing);
  });
}

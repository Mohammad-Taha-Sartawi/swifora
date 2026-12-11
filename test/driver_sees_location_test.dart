// A driver prices an order knowing where it goes: the delivery location the
// customer wrote is on the new-order card and, with the description and
// city/village, on top of the price screen. The customer is told under the
// location field that drivers see it before pricing.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/pending_orders_screen.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, {String location = ''}) => {
  '_id': id,
  'type': 'product',
  'status': 'pending',
  'description': 'Two loaves of bread',
  'area': 'Al-Bireh',
  'governorate': 'رام الله والبيرة',
  'location': location,
  'phone': '0590000***',
  'createdAt': '2026-11-19T18:00:00.000Z',
  'customerId': {'fullName': 'Customer', 'publicId': '1001'},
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

  Future<void> pumpPending(
    WidgetTester tester,
    List<Map<String, dynamic>> orders,
  ) async {
    // The screen also loads the list from the server.
    harness.api.pendingOrders = orders;
    await tester.pumpWidget(
      harness.app(
        PendingOrdersScreen(orders: orders, token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
  }

  testWidgets('the new-order card shows where to deliver', (tester) async {
    await pumpPending(tester, [
      _order('o-1', location: 'Al-Bireh, near the municipality'),
      _order('o-2'),
    ]);

    expect(find.byKey(const Key('pendingLocation:o-1')), findsOneWidget);
    expect(find.text('Al-Bireh, near the municipality'), findsOneWidget);
    expect(
      find.byKey(const Key('pendingLocation:o-2')),
      findsNothing,
      reason: 'nothing written, no empty row',
    );
  });

  testWidgets('the price screen shows the order being priced', (tester) async {
    await pumpPending(tester, [
      _order('o-1', location: 'Al-Bireh, near the municipality'),
    ]);

    final submit = find.text('Submit Offer').first;
    await tester.ensureVisible(submit);
    await settle(tester);
    await tester.tap(submit);
    await settle(tester);

    expect(find.byKey(const Key('offerOrderSummary')), findsOneWidget);
    expect(
      find.textContaining('Two loaves of bread', findRichText: true),
      findsWidgets,
    );
    // The summary reads as the order's card: the place in its way.
    final location = tester.widget<Text>(
      find.descendant(
        of: find.byKey(const Key('offerOrderSummary')),
        matching: find.byKey(const Key('pendingLocation:o-1')),
      ),
    );
    expect(location.data, 'Al-Bireh, near the municipality');
  });

  testWidgets('the customer is told drivers see the location', (tester) async {
    await harness.pumpScreen(tester, Ux03Screen.createOrder);
    await settle(tester);
    expect(
      find.text(
        'Drivers see this to price your order; give details like the house '
        'number to the driver after you accept.',
      ),
      findsOneWidget,
    );
  });
}

// A price offer is open for three minutes and its countdown reads m:ss. When
// the last offer runs out, the offers screen stays open: drivers may offer
// again, and the customer waits there for new offers.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/order_offers_screen.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _offer(String id, Duration left) => {
  '_id': id,
  'orderId': 'order-1',
  'providerId': {'_id': 'driver-$id', 'fullName': 'Driver $id'},
  'price': 20,
  'estimatedTime': 15,
  'status': 'pending',
  'createdAt': DateTime.now().toIso8601String(),
  'expiresAt': DateTime.now().add(left).toIso8601String(),
};

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
    harness.api.customerOrders = [
      {
        '_id': 'order-1',
        'type': 'product',
        'status': 'offered',
        'description': 'Bread',
        'createdAt': DateTime.now().toIso8601String(),
      },
    ];
  });
  tearDown(() => harness.dispose());

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> openOffers(WidgetTester tester) async {
    await tester.pumpWidget(
      harness.app(
        Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => const OrderOffersScreen(
                      token: 'test-token',
                      orderId: 'order-1',
                    ),
                  ),
                ),
                child: const Text('home'),
              ),
            ),
          ),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await tester.tap(find.text('home'));
    await settle(tester);
  }

  Future<void> leave(WidgetTester tester) async {
    tester.state<NavigatorState>(find.byType(Navigator)).pop();
    await settle(tester);
  }

  testWidgets('the countdown reads minutes and seconds', (tester) async {
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1', const Duration(minutes: 2, seconds: 30))],
    };
    await openOffers(tester);

    expect(
      find.textContaining(RegExp(r'Offer expires in 2:[0-2]\d$')),
      findsOneWidget,
    );
    await leave(tester);
  });

  testWidgets('the screen stays open when the last offer runs out', (
    tester,
  ) async {
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1', const Duration(seconds: 2))],
    };
    await openOffers(tester);
    expect(find.text('Driver of-1'), findsOneWidget);

    // The server drops the expired offer; the screen reloads on expiry.
    // Expiry is checked against the real clock, so let real time pass.
    harness.api.offersByOrder = {'order-1': []};
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 2200)),
    );
    for (var i = 0; i < 3; i++) {
      await tester.pump(const Duration(seconds: 1));
    }
    await settle(tester);

    expect(find.text('Driver of-1'), findsNothing);
    expect(find.text('home'), findsNothing, reason: 'not sent back home');
    expect(find.text('Waiting for driver offers'), findsOneWidget);
    expect(find.byType(OrderOffersScreen), findsOneWidget);
    await leave(tester);
  });
}

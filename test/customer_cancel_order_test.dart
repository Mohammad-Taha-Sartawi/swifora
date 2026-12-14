// The customer can cancel an order while offers are open and after accepting
// one until the driver starts, always with a reason picked from a short list.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/my_orders_screen.dart';
import 'package:swifora/screens/order_offers_screen.dart';
import 'package:swifora/services/socket_service.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, String status) => {
  '_id': id,
  'type': 'product',
  'status': status,
  'description': 'Bread and milk',
  'createdAt': '2026-11-19T18:00:00.000Z',
  if (status == 'accepted' || status == 'fulfilling')
    'acceptedAt': '2026-11-19T18:05:00.000Z',
  'estimatedTime': 20,
  'price': 20,
};

Map<String, dynamic> _offer(String id, String orderId) => {
  '_id': id,
  'orderId': orderId,
  'providerId': {'_id': 'driver-$id', 'fullName': 'Driver $id'},
  'price': 20,
  'estimatedTime': 15,
  'status': 'pending',
  'createdAt': DateTime.now().toIso8601String(),
  'expiresAt': DateTime.now().add(const Duration(minutes: 5)).toIso8601String(),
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

  Future<void> tapVisible(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await settle(tester);
    await tester.tap(finder);
    await settle(tester);
  }

  final confirm = find.byKey(const Key('confirmCancelOrder'));
  bool confirmEnabled(WidgetTester tester) =>
      tester.widget<ElevatedButton>(confirm).onPressed != null;

  testWidgets('an order with offers can be cancelled, with a reason', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('o-1', 'offered')];
    await pumpOrders(tester);

    final cancel = find.byKey(const Key('cancelOrder:o-1'));
    expect(cancel, findsOneWidget, reason: 'offers do not hide the button');

    await tapVisible(tester, cancel);
    expect(find.text('Reason for cancelling'), findsOneWidget);
    expect(confirmEnabled(tester), isFalse, reason: 'a reason comes first');

    // Keeping the order sends nothing.
    await tester.tap(find.text('Keep the order'));
    await settle(tester);
    expect(harness.api.cancelledOrders, isEmpty);

    await tapVisible(tester, cancel);
    await tester.tap(find.byKey(const Key('cancelReason:found_alternative')));
    await settle(tester);
    expect(confirmEnabled(tester), isTrue);
    await tester.tap(confirm);
    await settle(tester);

    expect(harness.api.cancelledOrders, [
      {'orderId': 'o-1', 'reason': 'found_alternative'},
    ]);
    expect(find.text('Order cancelled'), findsOneWidget);
    expect(cancel, findsNothing, reason: 'the order is cancelled now');
  });

  testWidgets('an accepted order can be cancelled outright, next to revoke', (
    tester,
  ) async {
    harness.api.customerOrders = [
      _order('a-1', 'accepted'),
      _order('f-1', 'fulfilling'),
    ];
    await pumpOrders(tester);

    expect(find.byKey(const Key('revokeAcceptance:a-1')), findsOneWidget);
    expect(
      find.byKey(const Key('cancelOrder:f-1')),
      findsNothing,
      reason: 'the driver already started this delivery',
    );

    await tapVisible(tester, find.byKey(const Key('cancelOrder:a-1')));
    expect(
      find.textContaining('the driver is told'),
      findsOneWidget,
      reason: 'the customer knows the driver hears of it',
    );
    await tester.tap(find.byKey(const Key('cancelReason:driver_late')));
    await settle(tester);
    await tester.tap(confirm);
    await settle(tester);

    expect(harness.api.cancelledOrders, [
      {'orderId': 'a-1', 'reason': 'driver_late'},
    ]);
    expect(harness.api.revokedAcceptances, isEmpty);
  });

  testWidgets('an accepted order from a store has no cancel button', (
    tester,
  ) async {
    // The server always refuses it (STORE_ORDER_NOT_CANCELLABLE).
    harness.api.customerOrders = [
      {..._order('s-1', 'accepted'), 'storeOrderId': 'so-1'},
    ];
    await pumpOrders(tester);

    expect(find.byKey(const Key('cancelOrder:s-1')), findsNothing);
  });

  testWidgets('a delivery that has just started says so', (tester) async {
    harness.api.customerOrders = [_order('a-1', 'accepted')];
    harness.api.cancelConflict = true;
    await pumpOrders(tester);

    await tapVisible(tester, find.byKey(const Key('cancelOrder:a-1')));
    await tester.tap(find.byKey(const Key('cancelReason:changed_mind')));
    await settle(tester);
    await tester.tap(confirm);
    await settle(tester);

    expect(harness.api.cancelledOrders, isEmpty);
    expect(find.textContaining('already started the delivery'), findsOneWidget);
  });

  testWidgets('the offers screen keeps the cancel button while offers are in', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('order-1', 'offered')];
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1', 'order-1'), _offer('of-2', 'order-1')],
    };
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
                child: const Text('open offers'),
              ),
            ),
          ),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await tester.tap(find.text('open offers'));
    await settle(tester);

    expect(find.text('Driver of-1'), findsOneWidget);
    final cancel = find.byKey(const Key('offersCancelOrder'));
    expect(cancel, findsOneWidget);

    await tapVisible(tester, cancel);
    await tester.tap(find.byKey(const Key('cancelReason:other')));
    await settle(tester);
    await tester.tap(confirm);
    await settle(tester);

    expect(harness.api.cancelledOrders, [
      {'orderId': 'order-1', 'reason': 'other'},
    ]);
    expect(find.text('open offers'), findsOneWidget, reason: 'back to orders');
  });

  testWidgets(
    'the team cancels the order: the offers screen says so and closes',
    (tester) async {
      harness.api.customerOrders = [_order('order-1', 'offered')];
      harness.api.offersByOrder = {
        'order-1': [_offer('of-1', 'order-1')],
      };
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
                  child: const Text('open offers'),
                ),
              ),
            ),
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.tap(find.text('open offers'));
      await settle(tester);
      expect(find.byType(OrderOffersScreen), findsOneWidget);

      // Another order's news changes nothing here.
      SocketService.instance.debugReceiveOrderStatus({
        'orderId': 'order-2',
        'status': 'cancelled',
      });
      await settle(tester);
      expect(find.byType(OrderOffersScreen), findsOneWidget);

      SocketService.instance.debugReceiveOrderStatus({
        'orderId': 'order-1',
        'status': 'cancelled',
      });
      await settle(tester);
      expect(find.byType(OrderOffersScreen), findsNothing);
      expect(find.text('open offers'), findsOneWidget);
    },
  );
}

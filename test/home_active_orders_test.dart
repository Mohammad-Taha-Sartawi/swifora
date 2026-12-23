// Both home screens show only the order lists that have something in them:
// the customer's "My orders" while an order is not finished, the "Driver
// price offers" row while at least one offer waits, "Orders in progress"
// while one is accepted; the driver's cards likewise. The account menu no
// longer repeats the language and theme options (they live in Settings).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });

  tearDown(() => harness.dispose());

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Map<String, dynamic> order(String id, String status) => {
    '_id': id,
    'type': 'product',
    'description': 'Order $id',
    'status': status,
    'createdAt': DateTime.now().toIso8601String(),
  };

  group('customer home', () {
    final offersRow = find.byKey(const Key('offersRow'));
    final inProgressRow = find.byKey(const Key('inProgressRow'));
    final waiting = find.byKey(const Key('waitingOrderCard'));

    testWidgets('nothing under way: no order card at all', (tester) async {
      harness.api.customerOrders = [
        order('1', 'completed'),
        order('2', 'cancelled'),
        order('3', 'expired'),
      ];
      await harness.pumpCustomerHome(tester);
      await settle(tester);
      expect(waiting, findsNothing);
      expect(offersRow, findsNothing);
      expect(inProgressRow, findsNothing);
    });

    testWidgets('an order still waiting for offers: its own card only', (
      tester,
    ) async {
      harness.api.customerOrders = [order('1', 'pending')];
      await harness.pumpCustomerHome(tester);
      await settle(tester);
      expect(waiting, findsOneWidget);
      expect(offersRow, findsNothing);
      expect(inProgressRow, findsNothing);
    });

    testWidgets(
      'an offer waiting: the offers card with the prices of all orders',
      (tester) async {
        harness.api.customerOrders = [
          {...order('1', 'offered'), 'offersCount': 1},
          {...order('2', 'offered'), 'offersCount': 1},
          order('3', 'pending'),
        ];
        await harness.pumpCustomerHome(tester);
        await settle(tester);
        expect(waiting, findsNothing);
        expect(offersRow, findsOneWidget);
        expect(
          find.descendant(of: offersRow, matching: find.text('2')),
          findsOneWidget,
        );
        expect(inProgressRow, findsNothing);
      },
    );

    testWidgets('an accepted order: the in-progress card only', (tester) async {
      harness.api.customerOrders = [
        order('1', 'accepted'),
        order('2', 'completed'),
      ];
      await harness.pumpCustomerHome(tester);
      await settle(tester);
      expect(waiting, findsNothing);
      expect(offersRow, findsNothing);
      expect(inProgressRow, findsOneWidget);
    });

    testWidgets('store orders alone: a card, and their line in the list', (
      tester,
    ) async {
      harness.api.customerStoreOrders = [
        {'id': 's1', 'status': 'preparing'},
      ];
      await harness.pumpCustomerHome(tester);
      await settle(tester);
      final storeRow = find.byKey(const Key('customerStoreOrdersRow'));
      final card = find.byKey(const Key('storeOrderCard'));
      expect(card, findsOneWidget);
      expect(storeRow, findsOneWidget);
      expect(find.text('My store orders'), findsOneWidget);
      expect(
        tester.getTopLeft(storeRow).dy,
        greaterThan(tester.getBottomLeft(card).dy),
      );
    });

    testWidgets('the store line comes after the in-progress card', (
      tester,
    ) async {
      harness.api.customerOrders = [order('1', 'accepted')];
      harness.api.customerStoreOrders = [
        {'id': 's1', 'status': 'pending'},
      ];
      await harness.pumpCustomerHome(tester);
      await settle(tester);
      final storeRow = find.byKey(const Key('customerStoreOrdersRow'));
      expect(inProgressRow, findsOneWidget);
      expect(storeRow, findsOneWidget);
      expect(
        tester.getTopLeft(storeRow).dy,
        greaterThan(tester.getBottomLeft(inProgressRow).dy),
      );
    });

    testWidgets('drivers nearby: the count on the first choice, no warning', (
      tester,
    ) async {
      harness.api.availableDrivers = 4;
      await harness.pumpCustomerHome(tester);
      await settle(tester);
      final tile = find.byKey(const Key('nearbyDriversTile'));
      expect(tile, findsOneWidget);
      expect(find.text('4 drivers nearby'), findsOneWidget);
    });

    testWidgets('no driver nearby: the warning instead of the tile', (
      tester,
    ) async {
      harness.api.availableDrivers = 0;
      await harness.pumpCustomerHome(tester);
      await settle(tester);
      expect(find.byKey(const Key('nearbyDriversTile')), findsNothing);
      expect(
        find.text('No drivers are currently available in your area'),
        findsOneWidget,
      );
    });
  });

  group('driver home', () {
    final newRequests = find.byKey(const Key('statPendingOrders'));
    final myOffers = find.byKey(const Key('statOfferedOrders'));
    final active = find.byKey(const Key('statActiveOrders'));

    void stats({int pending = 0, int offered = 0, int active = 0}) {
      harness.api.statsJson = {
        ...harness.api.statsJson,
        'pendingOrdersCount': pending,
        'offeredOrdersCount': offered,
        'activeOrdersCount': active,
      };
    }

    // Owner's decision (2026-12-08): the three always show, 0 included,
    // so the driver sees at a glance that nothing is waiting.
    testWidgets('nothing under way: the three cards show 0', (tester) async {
      stats();
      await harness.pumpProviderHome(tester);
      await settle(tester);
      for (final card in [newRequests, myOffers, active]) {
        expect(card, findsOneWidget);
        expect(
          find.descendant(of: card, matching: find.text('0')),
          findsOneWidget,
        );
      }
    });

    testWidgets('each card has its own count', (tester) async {
      stats(offered: 2);
      await harness.pumpProviderHome(tester);
      await settle(tester);
      expect(
        find.descendant(of: myOffers, matching: find.text('2')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: newRequests, matching: find.text('0')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: active, matching: find.text('0')),
        findsOneWidget,
      );
    });

    testWidgets('all three when all have orders', (tester) async {
      stats(pending: 3, offered: 1, active: 1);
      await harness.pumpProviderHome(tester);
      await settle(tester);
      expect(newRequests, findsOneWidget);
      expect(myOffers, findsOneWidget);
      expect(active, findsOneWidget);
    });

    testWidgets('a delivery under way: its route on the card', (tester) async {
      stats(active: 1);
      harness.api.activeOrders = [
        {
          '_id': 'a1',
          'type': 'product',
          'status': 'fulfilling',
          'description': 'Order a1',
          'area': 'Bethlehem',
          'store': {'name': 'nimer'},
          'createdAt': DateTime.now().toIso8601String(),
        },
      ];
      await harness.pumpProviderHome(tester);
      await settle(tester);
      final to = find.byKey(const Key('activeDeliveryRoute'));
      expect(
        find.descendant(of: to, matching: find.text('Bethlehem')),
        findsOneWidget,
      );
      // The store above it: where to go first.
      expect(
        tester.getTopLeft(find.text('nimer')).dy,
        lessThan(tester.getTopLeft(to).dy),
      );
    });
  });

  testWidgets('the account menu has no language or theme option', (
    tester,
  ) async {
    await harness.pumpCustomerHome(tester);
    await settle(tester);
    await tester.tap(find.text('Account'));
    await settle(tester);
    expect(find.byKey(const Key('accountSettings')), findsOneWidget);
    expect(find.text('Language'), findsNothing);
    expect(find.text('Theme'), findsNothing);
  });
}

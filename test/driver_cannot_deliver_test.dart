// A driver who cannot deliver an order says so with a reason: before the
// start it gives the order back, after it it reports a problem. Once the
// limit is used up the button is replaced by a note. The customer
// is then asked whether the order arrived; "it arrived" asks first.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/my_orders_screen.dart';
import 'package:swifora/screens/provider_active_orders_screen.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, String status) => {
  '_id': id,
  'type': 'product',
  'status': status,
  'description': 'Bread and milk',
  'location': 'Main street',
  'phone': '0590000011',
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

  Future<void> pump(WidgetTester tester, Widget screen) async {
    await tester.pumpWidget(
      harness.app(
        screen,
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

  group('driver', () {
    const screen = ProviderActiveOrdersScreen(token: 'test-token');

    testWidgets('gives back an accepted order with a reason', (tester) async {
      harness.api.activeOrders = [_order('a-1', 'accepted')];
      await pump(tester, screen);

      final button = find.byKey(const Key('cannotDeliver:a-1'));
      expect(find.text("I can't deliver"), findsOneWidget);
      await tapVisible(tester, button);
      expect(find.byKey(const Key('cannotDeliverDialog')), findsOneWidget);

      // A reason must be chosen first.
      final send = find.byKey(const Key('confirmCannotDeliver'));
      expect(tester.widget<ElevatedButton>(send).onPressed, isNull);
      await tester.tap(find.byKey(const Key('returnReason:vehicle_breakdown')));
      await settle(tester);
      await tester.tap(send);
      await settle(tester);

      expect(harness.api.cannotDeliverCalls, [
        {'orderId': 'a-1', 'reason': 'vehicle_breakdown'},
      ]);
      expect(find.text('The order went back to the customer.'), findsOneWidget);
      expect(button, findsNothing, reason: 'no longer the driver\'s order');
    });

    testWidgets('going back sends nothing', (tester) async {
      harness.api.activeOrders = [_order('a-1', 'accepted')];
      await pump(tester, screen);

      await tapVisible(tester, find.byKey(const Key('cannotDeliver:a-1')));
      await tester.tap(find.byKey(const Key('returnReason:other')));
      await settle(tester);
      await tester.tap(find.text('Back').last);
      await settle(tester);

      expect(harness.api.cannotDeliverCalls, isEmpty);
      expect(find.byKey(const Key('cannotDeliver:a-1')), findsOneWidget);
    });

    testWidgets('after the start it reports a delivery problem', (
      tester,
    ) async {
      harness.api.activeOrders = [_order('f-1', 'fulfilling')];
      await pump(tester, screen);

      expect(find.text('Delivery problem'), findsOneWidget);
      await tapVisible(tester, find.byKey(const Key('cannotDeliver:f-1')));
      await tester.tap(find.byKey(const Key('returnReason:item_unavailable')));
      await settle(tester);
      await tester.tap(find.byKey(const Key('confirmCannotDeliver')));
      await settle(tester);

      expect(
        harness.api.cannotDeliverCalls.single['reason'],
        'item_unavailable',
      );
      expect(find.text('Your report reached the team.'), findsOneWidget);
      expect(
        find.byKey(const Key('cannotDeliver:f-1')),
        findsOneWidget,
        reason: 'the order stays in delivery',
      );
    });

    testWidgets(
      'reports again under the return panel until the goods head back',
      (tester) async {
        tester.view.physicalSize = const Size(1080, 6000);
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        Map<String, dynamic> issue(bool returnStarted) => {
          'reason': 'customer_unreachable',
          'reportedAt': '2026-11-19T18:20:00.000Z',
          'waitUntil': null,
          'serverNow': '2026-11-19T18:40:00.000Z',
          'storeReturn': true,
          'returnStarted': returnStarted,
        };
        harness.api.activeOrders = [
          {..._order('w-1', 'fulfilling'), 'deliveryIssue': issue(false)},
          {..._order('s-1', 'fulfilling'), 'deliveryIssue': issue(true)},
        ];
        await pump(tester, screen);

        // The customer answered, then refused: a second report.
        expect(find.byKey(const Key('deliveryReturn:w-1')), findsOneWidget);
        await tapVisible(tester, find.byKey(const Key('cannotDeliver:w-1')));
        await tester.tap(
          find.byKey(const Key('returnReason:customer_refused')),
        );
        await settle(tester);
        await tester.tap(find.byKey(const Key('confirmCannotDeliver')));
        await settle(tester);
        expect(harness.api.cannotDeliverCalls.single, {
          'orderId': 'w-1',
          'reason': 'customer_refused',
        });

        // On the way back to the store: nothing more to report.
        expect(find.byKey(const Key('deliveryReturn:s-1')), findsOneWidget);
        expect(find.byKey(const Key('cannotDeliver:s-1')), findsNothing);
      },
    );

    testWidgets('not once the customer is asked to confirm the delivery', (
      tester,
    ) async {
      harness.api.activeOrders = [
        {
          ..._order('f-1', 'fulfilling'),
          'completionRequestedAt': '2026-11-19T18:30:00.000Z',
        },
      ];
      await pump(tester, screen);
      expect(find.byKey(const Key('cannotDeliver:f-1')), findsNothing);
    });

    testWidgets('the weekly limit used up: a note instead of the button', (
      tester,
    ) async {
      harness.api.cannotDeliverAllowed = false;
      harness.api.activeOrders = [_order('a-1', 'accepted')];
      await pump(tester, screen);

      expect(find.byKey(const Key('cannotDeliver:a-1')), findsNothing);
      expect(find.byKey(const Key('cannotDeliverLimit:a-1')), findsOneWidget);
      // The numbers are the server's, not the app's.
      expect(find.textContaining('Used 3 of 3 in the last 7 days'), findsOne);
    });

    testWidgets('the question says how many times are used', (tester) async {
      harness.api.activeOrders = [_order('a-1', 'accepted')];
      await pump(tester, screen);
      await tapVisible(tester, find.byKey(const Key('cannotDeliver:a-1')));
      expect(find.text('Used 0 of 3 in the last 7 days.'), findsOneWidget);
    });
  });

  group('customer', () {
    const screen = MyOrdersScreen(token: 'test-token');
    Map<String, dynamic> returned(String id) => {
      ..._order(id, 'pending'),
      'deliveryReturnQuestion': {
        'reason': 'customer_unreachable',
        'reasonText': 'الزبون لا يرد',
        'at': '2026-11-19T18:20:00.000Z',
      },
    };

    testWidgets('a problem after the start: told the team is following it', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1080, 6000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      harness.api.customerOrders = [
        {
          ..._order('f-1', 'fulfilling'),
          'deliveryIssue': {
            'reason': 'item_unavailable',
            'reasonText': 'الغرض غير متوفر',
            'at': '2026-11-19T18:20:00.000Z',
          },
        },
        {
          ..._order('f-2', 'fulfilling'),
          'deliveryIssue': {
            'reason': 'customer_unreachable',
            'reasonText': 'الزبون لا يرد',
            'at': '2026-11-19T18:20:00.000Z',
          },
        },
        _order('f-3', 'fulfilling'),
      ];
      await pump(tester, screen);

      expect(find.byKey(const Key('deliveryIssue:f-1')), findsOneWidget);
      expect(
        find.textContaining('The driver reported a problem'),
        findsOneWidget,
      );
      // Unreachable: what the customer can do about it.
      expect(find.byKey(const Key('deliveryIssue:f-2')), findsOneWidget);
      expect(find.textContaining('Answer your phone'), findsOneWidget);
      expect(find.byKey(const Key('deliveryIssue:f-3')), findsNothing);
      // Not a question: nothing to answer.
      expect(find.byKey(const Key('returnReceived:f-1')), findsNothing);
    });

    testWidgets('is asked only about a returned order', (tester) async {
      harness.api.customerOrders = [returned('r-1'), _order('p-1', 'pending')];
      await pump(tester, screen);

      expect(
        find.byKey(const Key('deliveryReturnQuestion:r-1')),
        findsOneWidget,
      );
      expect(
        find.textContaining('The customer does not answer'),
        findsOneWidget,
      );
      expect(find.byKey(const Key('deliveryReturnQuestion:p-1')), findsNothing);
    });

    testWidgets('"it didn\'t arrive" is sent at once', (tester) async {
      harness.api.customerOrders = [returned('r-1')];
      await pump(tester, screen);

      await tapVisible(tester, find.byKey(const Key('returnNotReceived:r-1')));

      expect(harness.api.deliveryReturnAnswers, [
        {'orderId': 'r-1', 'received': false},
      ]);
      expect(find.byKey(const Key('deliveryReturnQuestion:r-1')), findsNothing);
    });

    testWidgets('"it arrived" asks first', (tester) async {
      harness.api.customerOrders = [returned('r-1')];
      await pump(tester, screen);

      final received = find.byKey(const Key('returnReceived:r-1'));
      await tapVisible(tester, received);
      expect(find.text('Did the order really arrive?'), findsOneWidget);
      await tester.tap(find.text('Back').last);
      await settle(tester);
      expect(harness.api.deliveryReturnAnswers, isEmpty);

      await tapVisible(tester, received);
      await tester.tap(find.text('It arrived').last);
      await settle(tester);

      expect(harness.api.deliveryReturnAnswers, [
        {'orderId': 'r-1', 'received': true},
      ]);
      expect(find.byKey(const Key('deliveryReturnQuestion:r-1')), findsNothing);
    });
  });
}

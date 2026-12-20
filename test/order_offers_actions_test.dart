// The customer's offers screen: the cancel button only where cancelling is
// allowed, a failed accept that lets the customer go back to the offers, a
// successful action reported as such even when the list does not reload,
// and a list reload (a new offer, an expiry) that does not interfere with
// an accept or a cancel still on its way.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/offer/offer_bloc.dart';
import 'package:swifora/bloc/offer/offer_event.dart';
import 'package:swifora/screens/order_offers_screen.dart';
import 'package:swifora/widgets/order_card_parts.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String status) => {
  '_id': 'order-1',
  'type': 'product',
  'status': status,
  'description': 'Bread',
  'createdAt': DateTime.now().toIso8601String(),
};

Map<String, dynamic> _offer(String id, {String status = 'pending'}) => {
  '_id': id,
  'orderId': 'order-1',
  'providerId': {'_id': 'driver-$id', 'fullName': 'Driver $id'},
  'price': 20,
  'estimatedTime': 15,
  'status': status,
  'createdAt': DateTime.now().toIso8601String(),
  'expiresAt': DateTime.now().add(const Duration(minutes: 3)).toIso8601String(),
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
    if (find.byType(OrderOffersScreen).evaluate().isEmpty) return;
    tester.state<NavigatorState>(find.byType(Navigator)).pop();
    await settle(tester);
  }

  // "A new offer arrived": the screen reloads the list.
  void reloadList(WidgetTester tester) {
    tester
        .element(find.byType(OrderOffersScreen))
        .read<OfferBloc>()
        .add(const LoadOffersEvent(token: 'test-token', orderId: 'order-1'));
  }

  final acceptButtons = find.ancestor(
    of: find.text('Accept'),
    matching: find.byWidgetPredicate((w) => w is ButtonStyleButton),
  );
  int enabledAcceptButtons(WidgetTester tester) => tester
      .widgetList<ButtonStyleButton>(acceptButtons)
      .where((b) => b.onPressed != null)
      .length;

  Future<void> accept(WidgetTester tester) async {
    await tester.ensureVisible(acceptButtons.first);
    await tester.tap(acceptButtons.first);
    await settle(tester);
    await tester.tap(find.text('Accept offer'));
    await tester.pump();
  }

  Future<void> cancelWithReason(WidgetTester tester) async {
    final cancel = find.byKey(const Key('offersCancelOrder'));
    await tester.ensureVisible(cancel);
    await settle(tester);
    await tester.tap(cancel);
    await settle(tester);
    await tester.tap(find.byKey(const Key('cancelReason:other')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('confirmCancelOrder')));
    await tester.pump();
  }

  testWidgets('an order already in progress offers no cancel button', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('fulfilling')];
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1', status: 'accepted')],
    };
    await openOffers(tester);

    expect(find.text('Driver of-1'), findsOneWidget);
    expect(
      find.byKey(const Key('offersCancelOrder')),
      findsNothing,
      reason: 'the driver already started: the server refuses a cancel',
    );
    await leave(tester);
  });

  testWidgets('an accepted order still offers the cancel button', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('accepted')];
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1', status: 'accepted')],
    };
    await openOffers(tester);

    expect(find.byKey(const Key('offersCancelOrder')), findsOneWidget);
    await leave(tester);
  });

  testWidgets('a failed accept lets the customer go back to the offers', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('offered')];
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1'), _offer('of-2')],
    };
    harness.api.acceptConflictCode = 'OFFER_NOT_AVAILABLE';
    await openOffers(tester);

    await accept(tester);
    await settle(tester);
    final back = find.byKey(const Key('conflictBackToOffers'));
    expect(back, findsOneWidget);
    expect(find.text('Back to offers'), findsOneWidget);

    await tester.tap(back);
    await settle(tester);

    expect(back, findsNothing, reason: 'the dialog is closed');
    expect(find.text('Driver of-2'), findsOneWidget);
    expect(
      enabledAcceptButtons(tester),
      2,
      reason: 'another offer can be picked',
    );
    expect(harness.api.cancelledOrders, isEmpty, reason: 'nothing deleted');
    await leave(tester);
  });

  testWidgets('a cancel that went through is reported even if the list fails', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('offered')];
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1')],
    };
    await openOffers(tester);

    harness.api.offersLoadFailures = 1;
    await cancelWithReason(tester);
    await settle(tester);

    expect(harness.api.cancelledOrders, hasLength(1));
    expect(find.text('Order cancelled'), findsOneWidget);
    expect(find.text('home'), findsOneWidget, reason: 'back to where it came');
  });

  testWidgets(
    'an accept that went through is reported even if the list fails',
    (tester) async {
      harness.api.customerOrders = [_order('offered')];
      harness.api.offersByOrder = {
        'order-1': [_offer('of-1')],
      };
      await openOffers(tester);

      harness.api.offersLoadFailures = 1;
      await accept(tester);
      await settle(tester);

      expect(harness.api.acceptedOffers, ['of-1']);
      expect(find.text('Offer accepted'), findsOneWidget);
      // The list is fetched again and shows the accepted offer.
      await settle(tester);
      expect(find.text('Accepted'), findsOneWidget);
      expect(find.text('Retry'), findsNothing);
      await leave(tester);
    },
  );

  testWidgets('a list reload does not report a cancel still on its way', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('offered')];
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1')],
    };
    await openOffers(tester);

    harness.api.cancelDelay = const Duration(seconds: 2);
    await cancelWithReason(tester);
    reloadList(tester);
    await settle(tester);

    expect(find.text('Order cancelled'), findsNothing);
    expect(find.byType(OrderOffersScreen), findsOneWidget);

    await tester.pump(const Duration(seconds: 2));
    await settle(tester);
    expect(harness.api.cancelledOrders, hasLength(1));
    expect(find.text('Order cancelled'), findsOneWidget);
    expect(find.text('home'), findsOneWidget);
  });

  testWidgets('a list reload does not free the accept buttons mid-accept', (
    tester,
  ) async {
    harness.api.customerOrders = [_order('offered')];
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1'), _offer('of-2')],
    };
    await openOffers(tester);

    harness.api.acceptDelay = const Duration(seconds: 2);
    await accept(tester);
    reloadList(tester);
    await settle(tester);

    expect(enabledAcceptButtons(tester), 0, reason: 'the accept is on its way');

    await tester.pump(const Duration(seconds: 2));
    await settle(tester);
    expect(harness.api.acceptedOffers, ['of-1']);
    expect(find.text('Accepted'), findsOneWidget);
    await leave(tester);
  });

  // The owner, 2026-12-19: the customer checks what they wrote while
  // drivers price it, before any offer and once offers came.
  testWidgets('the order is shown in full while waiting for offers', (
    tester,
  ) async {
    harness.api.customerOrders = [
      {
        ..._order('pending'),
        'description':
            'A large pomegranate juice from Flamingo, to the grill shop',
        'area': 'Salfit',
      },
    ];
    harness.api.offersByOrder = {'order-1': []};
    await openOffers(tester);

    expect(find.byKey(const Key('offersOrderSummary')), findsOneWidget);
    expect(find.text('Your order'), findsOneWidget);
    expect(
      find.text('A large pomegranate juice from Flamingo, to the grill shop'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('offersCancelOrder')), findsOneWidget);
    await leave(tester);
  });

  testWidgets('the order stays at the top once offers arrive', (tester) async {
    harness.api.customerOrders = [_order('offered')];
    harness.api.offersByOrder = {
      'order-1': [_offer('of-1')],
    };
    await openOffers(tester);

    final summary = find.byKey(const Key('offersOrderSummary'));
    expect(summary, findsOneWidget);
    expect(
      find.descendant(of: summary, matching: find.text('Bread')),
      findsOneWidget,
    );
    expect(
      tester.getTopLeft(summary).dy,
      lessThan(tester.getTopLeft(find.text('Driver of-1')).dy),
    );
    expect(
      find.descendant(of: summary, matching: find.byType(OrderRoute)),
      findsNothing,
      reason: 'above offers it is short, the offers stay in sight',
    );

    await tester.tap(find.byKey(const Key('offersOrderSummaryToggle')));
    await settle(tester);
    expect(
      find.descendant(of: summary, matching: find.byType(OrderRoute)),
      findsOneWidget,
      reason: 'a tap opens it in full',
    );
    await leave(tester);
  });

  // Up to 3 orders of one store with one driver (the owner, 2026-12-20):
  // the customer knows before accepting.
  testWidgets('a driver with other orders of the same store: a note on the '
      'offer; none on another', (tester) async {
    harness.api.customerOrders = [_order('offered')];
    harness.api.offersByOrder = {
      'order-1': [
        {..._offer('of-1'), 'sameStoreOrders': 2},
        _offer('of-2'),
      ],
    };
    await openOffers(tester);

    final note = find.byKey(const Key('offerSameStore:of-1'));
    await tester.ensureVisible(note);
    expect(note, findsOneWidget);
    expect(
      find.descendant(
        of: note,
        matching: find.textContaining('Carries 2 other orders'),
      ),
      findsOneWidget,
    );
    expect(find.byKey(const Key('offerSameStore:of-2')), findsNothing);
    await leave(tester);
  });
}

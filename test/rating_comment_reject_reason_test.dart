// The customer can add a comment to their rating of the driver, and says
// why when they do not confirm a delivery (the driver and the dashboard see
// the reason, always in Arabic).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/my_orders_screen.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, String status, {bool asked = false}) => {
  '_id': id,
  'type': 'product',
  'status': status,
  'description': 'Bread and milk',
  'createdAt': '2026-11-19T18:00:00.000Z',
  if (status == 'fulfilling') ...{
    'acceptedAt': '2026-11-19T18:05:00.000Z',
    'fulfillingAt': '2026-11-19T18:10:00.000Z',
  },
  if (asked) 'completionRequestedAt': DateTime.now().toIso8601String(),
  'providerId': {'_id': 'driver-1', 'fullName': 'Driver One'},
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

  Future<void> tapVisible(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await settle(tester);
    await tester.tap(finder);
    await settle(tester);
  }

  group('rating the driver', () {
    testWidgets('the comment is sent with the stars', (tester) async {
      harness.api.customerOrders = [_order('o-1', 'completed')];
      await pumpOrders(tester);

      await tapVisible(tester, find.text('Rate the driver'));
      expect(find.byKey(const Key('ratingCommentField')), findsOneWidget);
      await tester.tap(find.byKey(const Key('ratingStar4')));
      await settle(tester);
      await tester.enterText(
        find.byKey(const Key('ratingCommentField')),
        '  Fast and polite  ',
      );
      await tester.tap(find.byKey(const Key('ratingSendButton')));
      await settle(tester);

      expect(harness.api.ratingsSent, [
        {'orderId': 'o-1', 'rating': 4, 'comment': 'Fast and polite'},
      ]);
    });

    testWidgets('the comment is optional', (tester) async {
      harness.api.customerOrders = [_order('o-2', 'completed')];
      await pumpOrders(tester);

      await tapVisible(tester, find.text('Rate the driver'));
      await tester.tap(find.byKey(const Key('ratingStar5')));
      await settle(tester);
      await tester.tap(find.byKey(const Key('ratingSendButton')));
      await settle(tester);

      expect(harness.api.ratingsSent, [
        {'orderId': 'o-2', 'rating': 5, 'comment': ''},
      ]);
    });
  });

  group('not confirming a delivery', () {
    final confirm = find.byKey(const Key('confirmRejectDelivery'));
    bool confirmEnabled(WidgetTester tester) =>
        tester.widget<ElevatedButton>(confirm).onPressed != null;

    testWidgets('a listed reason is sent in Arabic', (tester) async {
      harness.api.customerOrders = [_order('o-3', 'fulfilling', asked: true)];
      await pumpOrders(tester);

      await tapVisible(tester, find.text('Reject delivery'));
      expect(
        find.byKey(const Key('rejectDeliveryReasonDialog')),
        findsOneWidget,
      );
      expect(confirmEnabled(tester), isFalse, reason: 'a reason comes first');

      await tester.tap(find.byKey(const Key('rejectReason:not_received')));
      await settle(tester);
      expect(confirmEnabled(tester), isTrue);
      await tester.tap(confirm);
      await settle(tester);

      expect(harness.api.rejectedDeliveries, [
        {'orderId': 'o-3', 'reason': 'لم يصلني الطلب'},
      ]);
    });

    testWidgets('"another reason" needs the customer\'s own words', (
      tester,
    ) async {
      harness.api.customerOrders = [_order('o-4', 'fulfilling', asked: true)];
      await pumpOrders(tester);

      await tapVisible(tester, find.text('Reject delivery'));
      await tester.tap(find.byKey(const Key('rejectReason:other')));
      await settle(tester);
      expect(confirmEnabled(tester), isFalse, reason: 'nothing written yet');

      await tester.enterText(
        find.byKey(const Key('rejectReasonOther')),
        'The driver left it at the wrong building',
      );
      await settle(tester);
      expect(confirmEnabled(tester), isTrue);
      await tester.tap(confirm);
      await settle(tester);

      expect(harness.api.rejectedDeliveries, [
        {
          'orderId': 'o-4',
          'reason': 'The driver left it at the wrong building',
        },
      ]);
    });

    testWidgets('going back sends nothing', (tester) async {
      harness.api.customerOrders = [_order('o-5', 'fulfilling', asked: true)];
      await pumpOrders(tester);

      await tapVisible(tester, find.text('Reject delivery'));
      await tester.tap(
        find.byKey(const Key('rejectReason:damaged_or_missing')),
      );
      await settle(tester);
      await tester.tap(find.text('Cancel'));
      await settle(tester);

      expect(harness.api.rejectedDeliveries, isEmpty);
    });
  });
}

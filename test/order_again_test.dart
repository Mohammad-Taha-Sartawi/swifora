// "Order again": a finished order opens a new order filled in with the same
// details; the customer reviews it and sends it themselves.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/create_order_screen.dart';
import 'package:swifora/screens/my_orders_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, String status) => {
  '_id': id,
  'type': 'product',
  'status': status,
  'description': 'Two boxes of books',
  'location': 'Al-Masyoun, next to the bakery',
  'phone': '0599123456',
  'createdAt': '2026-11-19T18:00:00.000Z',
  'estimatedTime': 20,
  'price': 20,
};

/// Scrolls [finder] to the middle of the form (building it first when it
/// is further down), clear of the keyboard and of any message.
Future<void> _reveal(
  WidgetTester tester,
  Finder finder, {
  double step = 200,
}) async {
  // As a person would: the keyboard closed, the last message gone.
  FocusManager.instance.primaryFocus?.unfocus();
  await tester.pumpAndSettle();
  if (finder.evaluate().isNotEmpty) {
    ScaffoldMessenger.maybeOf(tester.element(finder))?.removeCurrentSnackBar();
  }
  if (finder.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      finder,
      step,
      scrollable: find.byType(Scrollable).first,
    );
  }
  await Scrollable.ensureVisible(tester.element(finder), alignment: 0.5);
  await tester.pumpAndSettle();
}

void main() {
  group('order from a store', storeOrderAgainTests);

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
    expect(sent['type'], 'product');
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
    await _reveal(tester, send);
    await settle(tester);
    await tester.tap(send);
    await settle(tester);
    expect(harness.api.createdOrders, hasLength(1));

    // Changed, then sent again: a new order, a new id.
    await tester.enterText(
      find.text('Al-Masyoun, next to the bakery'),
      'Al-Tireh, building 4',
    );
    await _reveal(tester, send);
    await settle(tester);
    await tester.tap(send);
    await settle(tester);
    expect(harness.api.createdOrders, hasLength(2));

    // The same again: the same id.
    harness.api.createOrderFails = false;
    await _reveal(tester, send);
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

class _OneStoreOrder extends StoreOrderService {
  @override
  Future<StoreOrderItem> one(String token, String id) async => StoreOrderItem(
    id: id,
    status: StoreOrderStatus.ready,
    description: 'شاورما',
    storeId: 's1',
  );
}

class _OneShopStore extends StoreService {
  @override
  Future<ShopStore> store(String token, String id) async =>
      ShopStore(id: id, name: 'مطعم الزيتون');
}

void storeOrderAgainTests() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  // Full-app review (2026-12-09): "order again" on an order from a store
  // made a plain delivery order with the old goods price.
  testWidgets('"order again" on an order from a store opens that store', (
    tester,
  ) async {
    harness.api.customerOrders = [
      {..._order('fromStore', 'completed'), 'storeOrderId': 'so1'},
    ];
    await tester.pumpWidget(
      harness.app(
        MyOrdersScreen(
          token: 'test-token',
          titleKey: 'orders_report',
          readOnlyReport: true,
          user: Ux03Harness.customer,
          storeOrderService: _OneStoreOrder(),
          storeService: _OneShopStore(),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    final again = find.byKey(const Key('orderAgain:fromStore'));
    await tester.ensureVisible(again);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(again);
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }

    expect(find.byType(ShopStoreScreen), findsOneWidget);
    expect(find.byType(CreateOrderScreen), findsNothing);
  });
}

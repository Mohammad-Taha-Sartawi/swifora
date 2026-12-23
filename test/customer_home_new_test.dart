// The customer's new home (approved by the owner 2026-12-23): the order under
// way with one big button that follows it, two choices, a short list; and
// «بلّغ» by picking the order, on finished orders too, for the customer and
// the driver.

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/my_orders_screen.dart';
import 'package:swifora/screens/order_offers_screen.dart';
import 'package:swifora/screens/order_report_screen.dart';
import 'package:swifora/screens/order_tracking_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/screens/rejected_orders_screen.dart';
import 'package:swifora/screens/report_screen.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/widgets/store_report.dart';

import 'ux03_screen_harness.dart';

class _Stores extends StoreService {
  @override
  Future<List<StoreSection>> sections() async => const [
    StoreSection(id: 's', name: 'مطاعم'),
  ];

  @override
  Future<List<ShopStore>> favorites(String token) async => const [];
}

void main() {
  late Ux03Harness harness;
  setUp(() => harness = Ux03Harness()..api.reset());
  tearDown(() => harness.dispose());

  Finder key(String name) => find.byKey(Key(name));
  final action = key('customerMainAction');

  Map<String, dynamic> order(
    String id,
    String status, [
    Map<String, dynamic> more = const {},
  ]) => {
    '_id': id,
    'type': 'product',
    'status': status,
    'description': 'خبز وحليب',
    'area': 'بيت لحم',
    'createdAt': '2026-12-23T08:00:00.000Z',
    ...more,
  };

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
  }

  void screen(WidgetTester tester, Size size, double textScale) {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    if (textScale != 1) {
      tester.platformDispatcher.textScaleFactorTestValue = textScale;
      addTearDown(tester.platformDispatcher.clearAllTestValues);
    }
  }

  Future<void> show(
    WidgetTester tester,
    Widget page, {
    Size size = const Size(400, 900),
    ThemeMode mode = ThemeMode.light,
    double textScale = 1,
    Locale locale = const Locale('ar'),
  }) async {
    screen(tester, size, textScale);
    await tester.pumpWidget(harness.app(page, themeMode: mode, locale: locale));
    await settle(tester);
  }

  Widget home() => HomeScreen(
    user: Ux03Harness.customer,
    role: 'customer',
    token: 't',
    storeService: _Stores(),
  );

  Future<void> open(WidgetTester tester, List<Map<String, dynamic>> orders) {
    harness.api.customerOrders = orders;
    return show(tester, home());
  }

  group('the card and the button follow the order', () {
    testWidgets('no order: two tall choices, no card, no button', (
      tester,
    ) async {
      harness.api.availableDrivers = 5;
      await open(tester, [order('1', 'completed'), order('2', 'cancelled')]);
      expect(find.text('اطلب سائق'), findsOneWidget);
      expect(find.text('تسوّق'), findsOneWidget);
      expect(find.text('5 سائقين قربك هلّق'), findsOneWidget);
      expect(action, findsNothing);
      expect(key('offersRow'), findsNothing);
      expect(key('onTheWayRow'), findsNothing);
      expect(
        tester.getSize(key('createOrderCta')).height,
        tester.getSize(key('shopEntryRow')).height,
      );
    });

    testWidgets('prices: how many, on what; the button opens the choosing', (
      tester,
    ) async {
      await open(tester, [
        order('1', 'offered', {'offersCount': 3}),
      ]);
      final card = key('offersRow');
      Finder inside(String text) =>
          find.descendant(of: card, matching: find.text(text));
      expect(inside('3'), findsOneWidget);
      expect(inside('أسعار وصلتك من السائقين'), findsOneWidget);
      expect(inside('على طلبك: خبز وحليب'), findsOneWidget);
      expect(find.text('شوف الأسعار واختار'), findsOneWidget);
      await tester.tap(action);
      await settle(tester);
      expect(
        tester
            .widget<OrderOffersScreen>(find.byType(OrderOffersScreen))
            .orderId,
        '1',
      );
    });

    testWidgets('an older server gives no number: none is made up', (
      tester,
    ) async {
      await open(tester, [order('1', 'offered')]);
      expect(find.text('وصلتك أسعار من السائقين'), findsOneWidget);
      expect(
        find.descendant(of: key('offersRow'), matching: find.text('0')),
        findsNothing,
      );
    });

    testWidgets('on the way: the driver, the code to copy, and the map', (
      tester,
    ) async {
      String? copied;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            copied = (call.arguments as Map)['text'] as String;
          }
          return null;
        },
      );
      await open(tester, [
        order('1', 'fulfilling', {
          'deliveryCode': '4827',
          'providerId': 'd1',
          'providerName': 'أحمد',
        }),
      ]);
      expect(find.text('طلبك بالطريق'), findsOneWidget);
      expect(find.text('خبز وحليب · السائق أحمد'), findsOneWidget);
      expect(find.text('4827'), findsOneWidget);
      await tester.tap(
        find.descendant(
          of: key('homeDeliveryCode'),
          matching: find.byType(IconButton),
        ),
      );
      await settle(tester);
      expect(copied, '4827');
      // Copying did not open the order; the message goes by itself.
      await tester.pump(const Duration(seconds: 6));
      await settle(tester);
      expect(find.byType(MyOrdersScreen), findsNothing);
      await tester.tap(action);
      await settle(tester);
      expect(
        tester
            .widget<OrderTrackingScreen>(find.byType(OrderTrackingScreen))
            .orderId,
        '1',
      );
    });

    testWidgets('the driver waits for the answer: gold, the code stays', (
      tester,
    ) async {
      await open(tester, [
        order('1', 'fulfilling', {
          'deliveryCode': '4827',
          'providerId': 'd1',
          'completionRequestedAt': '2026-12-23T08:20:00.000Z',
        }),
        order('2', 'offered', {'offersCount': 1}),
      ]);
      expect(find.text('وصلك الطلب؟'), findsOneWidget);
      expect(find.text('4827'), findsOneWidget);
      expect(find.text('سعر وصلك من السائقين'), findsOneWidget);
      // The arrived order comes before choosing a price.
      expect(find.text('أكّد الاستلام'), findsOneWidget);
      await tester.tap(action);
      await settle(tester);
      expect(find.byType(MyOrdersScreen), findsOneWidget);
    });

    testWidgets('two on the way: no code of one shown as if it were both', (
      tester,
    ) async {
      await open(tester, [
        order('1', 'fulfilling', {'deliveryCode': '4827'}),
        order('2', 'fulfilling', {'deliveryCode': '1111'}),
      ]);
      expect(find.text('عندك طلبين بالطريق'), findsOneWidget);
      expect(key('homeDeliveryCode'), findsNothing);
      await tester.tap(action);
      await settle(tester);
      expect(find.byType(MyOrdersScreen), findsOneWidget);
    });

    testWidgets('only waiting; and no price came: send it again', (
      tester,
    ) async {
      await open(tester, [order('1', 'pending')]);
      expect(find.text('بنستنى أسعار السائقين'), findsOneWidget);
      expect(find.text('تابع طلبك'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await open(tester, [
        order('1', 'pending', {
          'offerWindowExpiredAt': '2026-12-23T08:10:00.000Z',
        }),
      ]);
      expect(find.text('بنستنى أسعار السائقين'), findsNothing);
      expect(find.text('ما وصل سعر على طلبك'), findsOneWidget);
      expect(find.text('ابعته مرة ثانية'), findsOneWidget);
    });

    testWidgets('prices above the orders a driver has; each opens its own', (
      tester,
    ) async {
      final orders = [
        order('1', 'accepted'),
        order('2', 'offered', {'offersCount': 2}),
        order('3', 'offered', {'offersCount': 1}),
      ];
      await open(tester, orders);
      expect(
        tester.getTopLeft(key('inProgressRow')).dy,
        greaterThan(tester.getBottomLeft(key('offersRow')).dy),
      );
      expect(find.text('على طلبين'), findsOneWidget);
      await tester.tap(action);
      await settle(tester);
      expect(
        tester.widget<MyOrdersScreen>(find.byType(MyOrdersScreen)).statuses,
        {'pending', 'offered'},
      );
      await tester.pumpWidget(const SizedBox());
      await open(tester, orders);
      await tester.tap(key('inProgressRow'));
      await settle(tester);
      expect(
        tester.widget<MyOrdersScreen>(find.byType(MyOrdersScreen)).statuses,
        {'accepted', 'fulfilling'},
      );
    });

    testWidgets('a new price from the driver asks for an answer', (
      tester,
    ) async {
      await open(tester, [
        order('1', 'accepted', {
          'priceChange': {'price': 30},
        }),
      ]);
      expect(find.text('السائق اقترح سعر جديد'), findsOneWidget);
      expect(find.text('شوف السعر وجاوب'), findsOneWidget);
    });

    testWidgets('a store changed its price while preparing: asks too', (
      tester,
    ) async {
      harness.api.customerStoreOrders = [
        {
          'id': 's1',
          'status': 'preparing',
          'description': 'شاورما',
          'goodsPrice': 30,
          'priceChange': {'goodsPrice': 35},
          'store': {'id': 'x', 'name': 'مطعم الباشا'},
        },
      ];
      await open(tester, [order('1', 'pending')]);
      expect(key('storePricedCard'), findsOneWidget);
      expect(find.text('شوف السعر وجاوب'), findsOneWidget);
    });

    testWidgets('a store waits for the customer to agree to its price', (
      tester,
    ) async {
      harness.api.customerStoreOrders = [
        {
          'id': 's1',
          'status': 'priced',
          'description': 'شاورما',
          'store': {'id': 'x', 'name': 'مطعم الباشا'},
        },
      ];
      await open(tester, [order('1', 'pending')]);
      expect(find.text('المتجر بعتلك السعر'), findsOneWidget);
      expect(find.text('شوف السعر وجاوب'), findsOneWidget);
      // Only waiting for the drivers: not a second card.
      expect(key('waitingOrderCard'), findsNothing);
    });
  });

  group('no overflow', () {
    for (final (size, scale, locale) in [
      (const Size(320, 568), 1.0, 'ar'),
      (const Size(320, 640), 1.5, 'ar'),
      (const Size(320, 640), 1.3, 'en'),
      (const Size(800, 1280), 1.0, 'ar'),
    ]) {
      for (final mode in [ThemeMode.light, ThemeMode.dark]) {
        testWidgets('${size.width}x${size.height} $scale $locale $mode', (
          tester,
        ) async {
          harness.api.availableDrivers = 12;
          harness.api.customerOrders = [
            order('1', 'fulfilling', {
              'deliveryCode': '4827',
              'providerName': 'أحمد عبد الرحمن أبو الحسن',
            }),
            order('2', 'offered', {'offersCount': 12}),
            order('3', 'accepted'),
          ];
          await show(
            tester,
            home(),
            size: size,
            textScale: scale,
            mode: mode,
            locale: Locale(locale),
          );
          expect(tester.takeException(), isNull);
          harness.api.customerOrders = [];
        });
      }
    }

    testWidgets('no order, a small screen with large text', (tester) async {
      harness.api.availableDrivers = 12;
      await show(tester, home(), size: const Size(320, 568), textScale: 1.6);
      expect(tester.takeException(), isNull);
    });
  });

  group('«بلّغ»', () {
    ReportScreen form(WidgetTester tester) =>
        tester.widget<ReportScreen>(find.byType(ReportScreen));

    testWidgets('the customer picks the order from the icon: no ID', (
      tester,
    ) async {
      harness.api.customerStoreOrders = [
        {
          'id': 's1',
          'status': 'ready',
          'description': 'شاورما',
          'createdAt': '2026-12-22T08:00:00.000Z',
          'store': {'id': 'x', 'name': 'مطعم الباشا'},
          'driver': {'name': 'سامر'},
        },
      ];
      await open(tester, [
        order('1', 'completed', {'providerId': 'd1'}),
        // Nobody took this one: no one to report.
        order('2', 'cancelled'),
      ]);
      await tester.tap(key('headerReportButton'));
      await settle(tester);
      expect(key('reportPick:1'), findsOneWidget);
      expect(key('reportPick:2'), findsNothing);
      // By ID stays, for anyone else.
      expect(key('reportAbout:driver'), findsOneWidget);
      await tester.tap(key('reportPick:1'));
      await settle(tester);
      expect(form(tester).about, {'orderId': '1'});
      expect(form(tester).reportType, 'driver');
    });

    testWidgets('a store order asks: the store or the driver', (tester) async {
      final orders = customerReportOrders(const [], [
        StoreOrderItem.fromJson({
          'id': 's1',
          'status': 'ready',
          'description': 'شاورما',
          'store': {'id': 'x', 'name': 'مطعم الباشا'},
          'driver': {'name': 'سامر'},
        }),
      ]);
      await show(
        tester,
        Builder(
          builder: (context) => TextButton(
            onPressed: () => showReportChooser(
              context,
              token: 't',
              types: const ['driver', 'store'],
              recentOrders: () async => orders,
            ),
            child: const Text('go'),
          ),
        ),
      );
      await tester.tap(find.text('go'));
      await settle(tester);
      await tester.tap(key('reportPick:s1'));
      await settle(tester);
      await tester.tap(key('reportSide:driver'));
      await settle(tester);
      expect(form(tester).about, {'storeOrderId': 's1'});
      expect(form(tester).reportType, 'driver');
    });

    testWidgets('the orders did not load: said so, and by ID still works', (
      tester,
    ) async {
      await show(
        tester,
        Builder(
          builder: (context) => TextButton(
            onPressed: () => showReportChooser(
              context,
              token: 't',
              types: const ['driver', 'store'],
              recentOrders: () async => throw Exception('offline'),
            ),
            child: const Text('go'),
          ),
        ),
      );
      await tester.tap(find.text('go'));
      await settle(tester);
      expect(find.text('ما في طلبات قريبة تبلّغ عنها.'), findsNothing);
      await tester.tap(key('reportAbout:driver'));
      await settle(tester);
      expect(form(tester).about, isEmpty);
    });

    testWidgets('the driver picks a delivered order from the icon', (
      tester,
    ) async {
      harness.api.driverReport = [
        order('9', 'completed', {'recordType': 'delivered'}),
        // Never theirs: the server would refuse it.
        order('8', 'pending', {'recordType': 'rejected'}),
      ];
      await show(
        tester,
        ProviderHomeScreen(user: Ux03Harness.provider, token: 't'),
      );
      await tester.tap(key('headerReportButton'));
      await settle(tester);
      expect(key('reportPick:8'), findsNothing);
      await tester.tap(key('reportPick:9'));
      await settle(tester);
      expect(form(tester).about, {'orderId': '9'});
      expect(form(tester).reportType, 'user');
    });

    testWidgets("the driver's report: a delivered order has the button", (
      tester,
    ) async {
      harness.api.driverReport = [
        order('9', 'completed', {
          'recordType': 'delivered',
          'storeOrderId': 's9',
        }),
        order('8', 'pending', {'recordType': 'rejected'}),
      ];
      await show(tester, const RejectedOrdersScreen(token: 't'));
      for (final id in ['9', '8']) {
        final card = find.byWidgetPredicate(
          (widget) =>
              widget.key is ValueKey<String> &&
              (widget.key as ValueKey<String>).value.startsWith('myOrder:') &&
              (widget.key as ValueKey<String>).value.contains(id),
        );
        await tester.ensureVisible(card);
        await tester.tap(card);
        await settle(tester);
      }
      expect(key('reportOrder:user:8'), findsNothing);
      expect(key('reportOrder:store:9'), findsOneWidget);
      await tester.ensureVisible(key('reportOrder:user:9'));
      await tester.tap(key('reportOrder:user:9'));
      await settle(tester);
      expect(form(tester).about, {'orderId': '9'});
    });

    testWidgets("the customer's finished order has the button", (tester) async {
      harness.api.customerOrders = [
        order('order-1', 'completed', {'providerId': 'd1'}),
      ];
      await show(
        tester,
        const OrderReportScreen(token: 't', orderId: 'order-1'),
      );
      await tester.ensureVisible(key('reportOrder:driver:order-1'));
      await tester.tap(key('reportOrder:driver:order-1'));
      await settle(tester);
      expect(form(tester).about, {'orderId': 'order-1'});
    });
  });
}

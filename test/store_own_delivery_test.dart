// «بوصّلها أنا» (the owner, 2026-12-25): when it prices an order the store
// picks a Swifora driver or itself, and writes its own delivery price. The
// customer sees goods + delivery + insurance before agreeing; the store
// presses «طالع أوصّلها», then «تم التسليم» or «الزبون ما استلم» (at once).
// Offered only when the server says so for that order.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/screens/store_billing_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/localization_service.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_own_delivery_parts.dart';
import 'package:swifora/widgets/ui/directions_button.dart';

String _ar(String key) => AppLocalization.getForLanguage('ar', key);

// ---- The server, as the service sees it ----

class _Server implements HttpClientAdapter {
  final List<RequestOptions> requests = [];
  Map<String, dynamic> answer = {
    'order': {'id': 'o1', 'status': 'priced'},
    'orders': [],
    'counts': {'ownDelivery': 2},
  };

  Object? get lastBody => requests.last.data;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    return ResponseBody.fromString(
      jsonEncode(answer),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

class _NoVault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) async {}
}

class _NoGateway implements AuthGateway {
  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnimplementedError();
}

Widget _app(Widget home) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(create: (_) => NotificationBloc()),
    BlocProvider(
      create: (_) => AuthBloc(
        authService: _NoGateway(),
        sessionStorage: SessionStorage(vault: _NoVault()),
        checkOnStart: false,
      ),
    ),
  ],
  child: MaterialApp(
    theme: AppTheme.light,
    locale: const Locale('ar'),
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: home,
  ),
);

void _view(WidgetTester tester, [Size size = const Size(800, 2400)]) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

// ---- Orders ----

StoreOrderItem _order(
  String id, {
  String status = 'pending',
  String fulfillment = 'delivery',
  bool offered = false,
  double? goods,
  String? stage,
  double fee = 10,
  Map<String, dynamic>? commission,
}) => StoreOrderItem.fromJson({
  'id': id,
  'status': status,
  'description': '2 شاورما',
  'location': 'البيرة، شارع القدس',
  'phone': '0599111222',
  'fulfillment': fulfillment,
  'goodsPrice': ?goods,
  'insuranceFee': goods == null ? 0 : 1,
  if (fulfillment == 'store') 'storeDeliveryFee': fee,
  if (fulfillment == 'store' && stage != null)
    'ownDelivery': {
      'stage': stage,
      'collectTotal': (goods ?? 0) + fee + 1,
      'readyAt': '2026-12-25T10:00:00Z',
      // At once for the store's own delivery: already passed.
      'noShowAllowedAt': '2020-01-01T00:00:00Z',
      'serverNow': '2026-12-25T10:05:00Z',
    },
  if (status == 'pending') 'ownDeliveryAvailable': offered,
  'ownDeliveryCommission': ?commission,
  if (fulfillment == 'store' && status != 'pending')
    'dropoff': {'lat': 31.91, 'lng': 35.21},
  'customer': {
    'name': 'أحمد',
    'area': 'Al-Bireh',
    'governorate': 'Ramallah',
    if (fulfillment == 'store' && status != 'pending') 'phone': '0599111222',
  },
  'createdAt': '2026-12-25T09:00:00Z',
});

class _StoreOrders extends StoreOrderService {
  _StoreOrders(this.orders);

  final Map<StoreOrderTab, List<StoreOrderItem>> orders;
  final List<String> calls = [];

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      StoreOrderList(
        orders: orders[tab] ?? const [],
        pending: orders[StoreOrderTab.newOrders]?.length ?? 0,
        ownDelivery: orders[StoreOrderTab.ownDelivery]?.length ?? 0,
      );

  @override
  Future<StoreOrderItem> price(
    String token,
    String id,
    double goodsPrice, {
    int? prepMinutes,
    double? storeDeliveryFee,
  }) async {
    calls.add('price:$id:$goodsPrice:$storeDeliveryFee');
    return _order(id, status: 'priced', goods: goodsPrice);
  }

  @override
  Future<StoreOrderItem> ready(String token, String id) async {
    calls.add('ready:$id');
    return _order(id, status: 'ready', fulfillment: 'store', goods: 30);
  }

  @override
  Future<StoreOrderItem> pickedUp(String token, String id) async {
    calls.add('pickedUp:$id');
    return _order(id, status: 'ready', fulfillment: 'store', goods: 30);
  }

  @override
  Future<StoreOrderItem> noShow(String token, String id) async {
    calls.add('noShow:$id');
    return _order(id, status: 'cancelled', fulfillment: 'store', goods: 30);
  }
}

class _NoChat extends OrderChatService {
  _NoChat() : super.store('t');

  @override
  Future<Map<String, ({int total, int unread})>> summary() async => const {};

  @override
  Future<Map<String, dynamic>> getChat(String orderId) async => {
    'open': false,
    'role': 'customer',
    'status': 'ready',
    'messages': const [],
  };
}

Future<void> _openOrders(
  WidgetTester tester,
  _StoreOrders service,
  StoreOrderTab tab,
) async {
  _view(tester);
  await tester.pumpWidget(
    _app(
      Scaffold(
        body: StoreOrdersScreen(
          token: 't',
          initialTab: tab,
          service: service,
          chatService: _NoChat(),
        ),
      ),
    ),
  );
  await tester.pump();
  await tester.pump();
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  await tester.tap(finder);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 400));
}

final _confirm = find.descendant(
  of: find.byType(AlertDialog),
  matching: find.byType(ElevatedButton),
);

Future<void> _close(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(seconds: 5));
}

class _CustomerOrders extends StoreOrderService {
  _CustomerOrders(this.order);
  final StoreOrderItem order;

  @override
  Future<StoreOrderItem> one(String token, String id) async => order;

  @override
  Future<List<StoreOrderItem>> mine(String token) async => [order];
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('the service', () {
    late _Server server;
    late StoreOrderService service;

    setUp(() {
      server = _Server();
      MobileApiClient.testAdapter = server;
      service = StoreOrderService();
    });
    tearDown(() => MobileApiClient.testAdapter = null);

    test('reads a store delivery from the server', () {
      final order = _order(
        'a',
        status: 'ready',
        fulfillment: 'store',
        goods: 30,
        stage: 'waiting_customer',
      );
      expect(order.isStoreDelivery, isTrue);
      expect(order.isPickup, isFalse);
      expect(order.closedByStore, isTrue);
      expect(order.storeDeliveryFee, 10);
      expect(order.waitingForCustomer, isTrue);
      expect(order.pickupTotal, 41);
      expect(order.dropoffLat, 31.91);
      expect(_order('b', offered: true).ownDeliveryAvailable, isTrue);
      // An older server: a plain delivery.
      final old = StoreOrderItem.fromJson({'id': 'c', 'status': 'ready'});
      expect(old.isStoreDelivery, isFalse);
      expect(old.closedByStore, isFalse);
    });

    test('says it knows it, and sends the choice with the price', () async {
      final list = await service.storeOrders('t', StoreOrderTab.ownDelivery);
      expect(server.requests.last.queryParameters['tab'], 'own_delivery');
      expect(server.requests.last.queryParameters['ownDelivery'], '1');
      expect(list.ownDelivery, 2);

      await service.price('t', 'o1', 30, storeDeliveryFee: 10);
      expect(server.lastBody, {
        'goodsPrice': 30.0,
        'ownDelivery': true,
        'storeDeliveryFee': 10.0,
      });
      await service.price('t', 'o1', 30);
      expect(server.lastBody, {'goodsPrice': 30.0});

      await service.confirm('t', 'o1', 30, storeDeliveryFee: 0);
      expect((server.lastBody as Map)['storeDeliveryFee'], 0.0);

      await service.ready('t', 'o1');
      expect(server.lastBody, {'pickup': true, 'ownDelivery': true});

      await service.place(
        token: 't',
        storeId: 's',
        description: 'x',
        phone: '0599',
        location: 'y',
      );
      expect((server.lastBody as Map)['storeDeliveryOk'], isTrue);
    });

    test('the fee as typed', () {
      expect(parseStoreDeliveryFee('١٠'), 10);
      expect(parseStoreDeliveryFee('0'), 0);
      expect(parseStoreDeliveryFee('7,5'), 7.5);
      expect(parseStoreDeliveryFee(''), isNull);
      // No top: the store sets its own price.
      expect(parseStoreDeliveryFee('250'), 250);
      expect(parseStoreDeliveryFee('200000'), 200000);
      expect(parseStoreDeliveryFee('abc'), isNull);
    });

    test('the notifications open the right place', () {
      expect(
        NotificationRouter.storeOrderTabs['store_own_delivery_waiting'],
        StoreOrderTab.ownDelivery,
      );
      expect(
        NotificationRouter.customerStoreOrderTypes,
        contains('store_delivery_on_way'),
      );
    });
  });

  group('the store', () {
    testWidgets('offered: picks «بوصّلها أنا» and sends its price', (
      tester,
    ) async {
      final service = _StoreOrders({
        StoreOrderTab.newOrders: [_order('a', offered: true)],
      });
      await _openOrders(tester, service, StoreOrderTab.newOrders);
      await _tap(tester, find.byKey(const Key('storeOrderPrice-a')));
      expect(find.byKey(const Key('ownDeliveryChoiceMine')), findsOneWidget);
      // A driver by default: no price field.
      expect(find.byKey(const Key('ownDeliveryFeeField')), findsNothing);
      await tester.enterText(
        find.byKey(const Key('storeOrderPriceField')),
        '30',
      );
      await _tap(tester, find.byKey(const Key('ownDeliveryChoiceMine')));
      expect(find.byKey(const Key('ownDeliveryChargeNote')), findsOneWidget);
      // No price yet: refused.
      await _tap(tester, find.byKey(const Key('storeOrderPriceSend')));
      expect(find.text(_ar('store_own_delivery_fee_invalid')), findsOneWidget);
      expect(service.calls, isEmpty);
      await tester.enterText(
        find.byKey(const Key('ownDeliveryFeeField')),
        '10',
      );
      await _tap(tester, find.byKey(const Key('storeOrderPriceSend')));
      expect(service.calls, ['price:a:30.0:10.0']);
      await _close(tester);
    });

    testWidgets('the note says the commission this store pays', (tester) async {
      final service = _StoreOrders({
        StoreOrderTab.newOrders: [
          // An older server does not say it.
          _order('old', offered: true),
          _order(
            'two',
            offered: true,
            commission: {'type': 'fixed', 'value': 2, 'vatPercent': 16},
          ),
          _order(
            'percent',
            offered: true,
            commission: {'type': 'percent', 'value': 10, 'vatPercent': 0},
          ),
        ],
      });
      await _openOrders(tester, service, StoreOrderTab.newOrders);
      for (final (id, words) in [
        ('old', 'زي السائق: 1 ₪ + ضريبة (ببلاش بالشهر المجاني)'),
        ('two', 'زي السائق: 2 ₪ + ضريبة (ببلاش بالشهر المجاني)'),
        ('percent', 'زي السائق: 10% من سعر التوصيل (ببلاش بالشهر المجاني)'),
      ]) {
        await _tap(tester, find.byKey(Key('storeOrderPrice-$id')));
        await _tap(tester, find.byKey(const Key('ownDeliveryChoiceMine')));
        expect(find.textContaining(words), findsOneWidget, reason: id);
        await _tap(tester, find.text(_ar('cancel')));
      }
      await _close(tester);
    });

    testWidgets('a driver stays the plain price', (tester) async {
      final service = _StoreOrders({
        StoreOrderTab.newOrders: [_order('a', offered: true)],
      });
      await _openOrders(tester, service, StoreOrderTab.newOrders);
      await _tap(tester, find.byKey(const Key('storeOrderPrice-a')));
      await tester.enterText(
        find.byKey(const Key('storeOrderPriceField')),
        '30',
      );
      await _tap(tester, find.byKey(const Key('storeOrderPriceSend')));
      expect(service.calls, ['price:a:30.0:null']);
      await _close(tester);
    });

    testWidgets('not offered: no choice at all', (tester) async {
      final service = _StoreOrders({
        StoreOrderTab.newOrders: [_order('a')],
      });
      await _openOrders(tester, service, StoreOrderTab.newOrders);
      await _tap(tester, find.byKey(const Key('storeOrderPrice-a')));
      expect(find.byKey(const Key('ownDeliveryChoiceMine')), findsNothing);
      await _close(tester);
    });

    testWidgets('preparing: the badge, the address and «طالع أوصّلها»', (
      tester,
    ) async {
      final service = _StoreOrders({
        StoreOrderTab.preparing: [
          _order('a', status: 'preparing', fulfillment: 'store', goods: 30),
        ],
      });
      await _openOrders(tester, service, StoreOrderTab.preparing);
      expect(find.byKey(const Key('storeOrderOwnBadge-a')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderOwnAddress-a')), findsOneWidget);
      expect(find.byType(DirectionsButton), findsOneWidget);
      expect(find.byKey(const Key('storeOrderCustomer-a')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderOwnFee-a')), findsOneWidget);
      expect(find.text(_ar('store_own_ready_button')), findsOneWidget);
      await _tap(tester, find.byKey(const Key('storeOrderReady-a')));
      expect(find.text(_ar('store_own_ready_title')), findsOneWidget);
      expect(find.textContaining('41'), findsWidgets);
      await _tap(tester, _confirm);
      expect(service.calls, ['ready:a']);
      await _close(tester);
    });

    testWidgets('on its way: «تم التسليم» and «الزبون ما استلم» at once', (
      tester,
    ) async {
      final service = _StoreOrders({
        StoreOrderTab.ownDelivery: [
          _order(
            'a',
            status: 'ready',
            fulfillment: 'store',
            goods: 30,
            stage: 'waiting_customer',
          ),
        ],
      });
      await _openOrders(tester, service, StoreOrderTab.ownDelivery);
      expect(
        find.text('${_ar('store_own_tab')} (1)'),
        findsOneWidget,
        reason: 'the tab says how many',
      );
      expect(find.text(_ar('store_own_stage_on_way')), findsOneWidget);
      expect(find.text(_ar('store_own_no_show_button')), findsOneWidget);
      await _tap(tester, find.byKey(const Key('storeOrderPickedUp-a')));
      expect(find.text(_ar('store_own_done_title')), findsOneWidget);
      await _tap(tester, _confirm);
      await _tap(tester, find.byKey(const Key('storeOrderNoShow')));
      expect(find.text(_ar('store_own_no_show_title')), findsOneWidget);
      await _tap(tester, _confirm);
      expect(service.calls, ['pickedUp:a', 'noShow:a']);
      await _close(tester);
    });

    testWidgets('its account: the line, and 0 for the sale on a subscription', (
      tester,
    ) async {
      _view(tester, const Size(800, 2400));
      await tester.pumpWidget(
        _app(StoreBillingScreen(token: 't', service: _Billing())),
      );
      await tester.pumpAndSettle();
      expect(
        find.textContaining(_ar('store_billing_kind_own_delivery')),
        findsOneWidget,
      );
      expect(
        find.textContaining(_ar('store_billing_sale_in_subscription')),
        findsOneWidget,
      );
    });

    testWidgets('its account: what it paid, and free only in the free month', (
      tester,
    ) async {
      _view(tester, const Size(800, 2400));
      await tester.pumpWidget(
        _app(
          StoreBillingScreen(
            token: 't',
            service: _Billing([
              {
                'amount': 1.16,
                'rateType': 'fixed',
                'rateValue': 1,
                'vat': 0.16,
                'free': false,
              },
              {
                'amount': 3,
                'rateType': 'fixed',
                'rateValue': 3,
                'vat': 0,
                'free': false,
              },
              {
                'amount': 0,
                'rateType': 'fixed',
                'rateValue': 0,
                'vat': 0,
                'free': false,
              },
              {
                'amount': 0,
                'rateType': 'fixed',
                'rateValue': 5,
                'vat': 0,
                'free': true,
              },
              // An older server does not say which.
              {'amount': 0},
            ]),
          ),
        ),
      );
      await tester.pumpAndSettle();
      for (final (words, count) in [
        ('زي السائق: 1 ₪ + ضريبة', 1),
        ('زي السائق: 3 ₪', 1),
        ('زي السائق: 0 ₪', 1),
        (_ar('store_billing_own_delivery_free'), 2),
        ('ضريبة', 1),
      ]) {
        expect(find.textContaining(words), findsNWidgets(count), reason: words);
      }
    });
  });

  group('the customer', () {
    testWidgets('sees goods + delivery + insurance before agreeing', (
      tester,
    ) async {
      _view(tester, const Size(400, 2400));
      final order = _order(
        'a',
        status: 'priced',
        fulfillment: 'store',
        goods: 30,
      );
      await tester.pumpWidget(
        _app(
          StoreOrderScreen(
            token: 't',
            orderId: 'a',
            service: _CustomerOrders(order),
            chatService: _NoChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(_ar('store_own_status_priced_body')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderOwnBreakdown')), findsOneWidget);
      final total = tester.widget<Text>(
        find.byKey(const Key('storeOrderPriceTotal')),
      );
      expect(total.data, contains('41'));
      expect(find.text(_ar('store_own_agree_warning')), findsOneWidget);
    });

    testWidgets('on its way: what to pay at the door, no way to the store', (
      tester,
    ) async {
      _view(tester, const Size(400, 2400));
      final order = _order(
        'a',
        status: 'ready',
        fulfillment: 'store',
        goods: 30,
        stage: 'waiting_customer',
      );
      await tester.pumpWidget(
        _app(
          StoreOrderScreen(
            token: 't',
            orderId: 'a',
            service: _CustomerOrders(order),
            chatService: _NoChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(_ar('store_own_status_on_way')), findsOneWidget);
      expect(find.text(_ar('store_own_pay_title')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderOwnFee')), findsOneWidget);
      expect(find.byType(DirectionsButton), findsNothing);
      expect(find.byKey(const Key('storeOrderOffers')), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });
  });
}

class _Billing extends StoreService {
  final List<Map<String, dynamic>> lines;

  _Billing([
    this.lines = const [
      {'amount': 1.16},
    ],
  ]);

  @override
  Future<StoreBilling> billing(String token) async => StoreBilling.fromJson({
    'plan': 'subscription',
    'subscriptionAmount': 100,
    'owed': 1.16,
    'entries': [
      for (final (index, line) in lines.indexed)
        {
          'id': 'e$index',
          'kind': 'own_delivery',
          'storeOrderId': '0123456789abcdef',
          'at': '2026-12-25T10:00:00Z',
          ...line,
        },
    ],
  });
}

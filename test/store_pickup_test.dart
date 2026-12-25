// «استلام من المحل» (docs/stores/self-pickup-spec.md, the owner 2026-12-22):
// at a store that offers it the customer chooses to collect the order at the
// store and pay the store. No address is asked for, no delivery order is
// made and no driver is told; once ready the customer sees what to pay and
// the way to the store, and the store closes the order with «تم التسليم» or,
// from an hour after ready, «الزبون ما إجا». A delivery stays as it was, and
// so does everything with a server from before the feature.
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
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/order_chat_screen.dart';
import 'package:swifora/screens/store_billing_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/screens/store_order_form_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/insurance_service.dart';
import 'package:swifora/services/localization_service.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_cart.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_contact_card.dart';
import 'package:swifora/widgets/store_pickup_parts.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';
import 'package:swifora/widgets/ui/directions_button.dart';

String _ar(String key) => AppLocalization.getForLanguage('ar', key);
String _en(String key) => AppLocalization.getForLanguage('en', key);

// ---- The server, as the services see it ----

/// Records every request and answers what the test set.
class _Server implements HttpClientAdapter {
  final List<RequestOptions> requests = [];
  int status = 200;

  /// The answer's `Date` header (the server's time), when it has one.
  String? date;
  Map<String, dynamic> answer = {
    'order': {'id': 'o1', 'status': 'ready'},
    'orders': [],
    'counts': {'pickup': 3, 'pending': 1},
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
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
        if (date case final value?) 'date': [value],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// Serves the governorates and cities, as the server does.
class _Places implements HttpClientAdapter {
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async => ResponseBody.fromString(
    jsonEncode([
      {
        'name': 'Ramallah',
        'native': 'رام الله والبيرة',
        'cities': [
          {'name': 'Al-Bireh', 'native': 'البيرة'},
        ],
      },
    ]),
    200,
    headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    },
  );

  @override
  void close({bool force = false}) {}
}

// ---- The customer's side ----

const _plainStore = ShopStore(
  id: 's1',
  name: 'مطعم الزيتون',
  sectionName: 'مطاعم',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  open: true,
);

const _pickupStore = ShopStore(
  id: 's1',
  name: 'مطعم الزيتون',
  sectionName: 'مطاعم',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  open: true,
  lat: 31.9,
  lng: 35.2,
  pickup: true,
);

/// Keeps the customer's orders in memory and records what the form sent.
class _CustomerOrders extends StoreOrderService {
  _CustomerOrders([List<StoreOrderItem> orders = const []])
    : _orders = {for (final o in orders) o.id: o};

  final Map<String, StoreOrderItem> _orders;
  final List<Map<String, Object?>> sent = [];

  /// What the next sends answer with instead of succeeding, in order.
  final List<Object> fails = [];

  void _record(Map<String, Object?> body) {
    sent.add(body);
    if (fails.isNotEmpty) throw fails.removeAt(0);
  }

  @override
  Future<StoreOrderItem> place({
    required String token,
    required String storeId,
    required String description,
    required String phone,
    required String location,
    String? requestId,
    Map<String, double>? dropoff,
    String? governorate,
    String? area,
    double? insuranceDebtPayment,
    String? fulfillment,
  }) async {
    _record({
      'kind': 'place',
      'description': description,
      'phone': phone,
      'location': location,
      'requestId': requestId,
      'dropoff': dropoff,
      'governorate': governorate,
      'area': area,
      'debt': insuranceDebtPayment,
      'fulfillment': fulfillment,
    });
    return _orders['new'] = StoreOrderItem(
      id: 'new',
      status: StoreOrderStatus.pending,
      description: description,
      storeName: 'مطعم الزيتون',
      isPickup: fulfillment == 'pickup',
    );
  }

  @override
  Future<StoreOrderItem> placeCart({
    required String token,
    required String storeId,
    required List<Map<String, dynamic>> items,
    required String note,
    required double seenTotal,
    required String phone,
    required String location,
    String? requestId,
    Map<String, double>? dropoff,
    String? governorate,
    String? area,
    double? insuranceDebtPayment,
    String? fulfillment,
  }) async {
    _record({
      'kind': 'cart',
      'location': location,
      'dropoff': dropoff,
      'governorate': governorate,
      'area': area,
      'debt': insuranceDebtPayment,
      'fulfillment': fulfillment,
    });
    return _orders['new'] = StoreOrderItem(
      id: 'new',
      status: StoreOrderStatus.pending,
      description: 'x',
      storeName: 'مطعم الزيتون',
      isPickup: fulfillment == 'pickup',
    );
  }

  @override
  Future<StoreOrderItem> one(String token, String id) async => _orders[id]!;

  @override
  Future<List<StoreOrderItem>> mine(String token) async =>
      _orders.values.toList();
}

class _Insurance extends InsuranceService {
  @override
  Future<InsuranceWallet> mine(String token) async =>
      const InsuranceWallet(enabled: true, fee: 1);
}

/// A store order's chat, as the server answers it: [fulfillment] is absent
/// from an older server and for a delivery.
class _Chat extends OrderChatService {
  _Chat({this.open = true, this.fulfillment, this.total = 0})
    : super.store('t');

  final bool open;
  final String? fulfillment;
  final int total;

  @override
  Future<Map<String, dynamic>> getChat(String orderId) async => {
    'open': open,
    'role': 'customer',
    'status': 'ready',
    'fulfillment': ?fulfillment,
    'messages': const [],
  };

  @override
  Future<Map<String, dynamic>> send(
    String orderId, {
    String text = '',
    Uint8List? imageBytes,
    String imageName = 'picture.jpg',
  }) async => {'_id': 'm1', 'sender': 'customer', 'text': text};

  @override
  Future<Map<String, ({int total, int unread})>> summary() async => {
    if (total > 0) 'p': (total: total, unread: 0),
  };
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

Widget _app(Widget home, {ThemeData? theme, String lang = 'ar'}) =>
    MultiBlocProvider(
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
        theme: theme ?? AppTheme.light,
        locale: Locale(lang),
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        home: home,
      ),
    );

void _view(WidgetTester tester, [Size size = const Size(400, 2400)]) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

/// Taps [finder] once it is in view and clear of an earlier message.
Future<void> _tap(WidgetTester tester, Finder finder) async {
  if (finder.evaluate().isNotEmpty) {
    ScaffoldMessenger.maybeOf(tester.element(finder))?.removeCurrentSnackBar();
  }
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

const _send = Key('storeOrderSend');
const _choice = Key('storeOrderFulfillment');
const _choosePickup = Key('storeOrderFulfillmentPickup');
const _chooseDelivery = Key('storeOrderFulfillmentDelivery');
const _location = Key('storeOrderLocation');
const _info = Key('storeOrderPickupInfo');
const _description = Key('storeOrderDescription');

/// A send that opens the debt window: the send button keeps spinning behind
/// it, so the screen never settles.
Future<void> _sendToDebt(WidgetTester tester) async {
  final finder = find.byKey(_send);
  ScaffoldMessenger.maybeOf(tester.element(finder))?.removeCurrentSnackBar();
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 500));
}

Future<_CustomerOrders> _form(
  WidgetTester tester, {
  ShopStore store = _pickupStore,
  _CustomerOrders? service,
  StoreCart? cart,
  ThemeData? theme,
  String lang = 'ar',
  Size size = const Size(400, 2400),
}) async {
  _view(tester, size);
  final orders = service ?? _CustomerOrders();
  await tester.pumpWidget(
    _app(
      StoreOrderFormScreen(
        token: 't',
        store: store,
        phone: '0599111222',
        service: orders,
        cart: cart,
        insuranceService: _Insurance(),
      ),
      theme: theme,
      lang: lang,
    ),
  );
  await tester.pumpAndSettle();
  return orders;
}

/// The message the form just showed.
String _message(WidgetTester tester) => tester
    .widget<Text>(
      find.descendant(of: find.byType(SnackBar), matching: find.byType(Text)),
    )
    .data!;

InsuranceDebtRequired _debt() => const InsuranceDebtRequired(
  'عليك 7.00 ₪',
  InsuranceWallet(enabled: true, debt: 7, toPay: 7, minPayment: 2),
);

/// The customer's own pickup order, as the server sends it.
StoreOrderItem _myPickup(
  String status, {
  String? stage,
  double debt = 0,
  String cancelledBy = '',
  String reason = '',
  bool canRate = false,
  bool coords = true,
  String? area,
}) {
  final priced = status != 'pending';
  return StoreOrderItem.fromJson({
    'id': 'p',
    'status': status,
    'description': 'شاورما عدد 2',
    'location': 'استلام من المحل',
    'fulfillment': 'pickup',
    'goodsPrice': priced ? 25 : null,
    'insuranceFee': priced ? 1 : 0,
    'debtCharge': debt,
    'orderId': null,
    'delivery': null,
    'cancelledBy': cancelledBy,
    'cancelReason': reason,
    'canRate': canRate,
    'store': {
      'id': 's1',
      'name': 'مطعم الزيتون',
      'governorate': 'Ramallah',
      'area': ?area,
      'location': coords ? {'lat': 31.9, 'lng': 35.2} : null,
    },
    'pickup': {
      'stage': stage,
      'handedOverAt': null,
      'noShowAt': null,
      'noShowAllowedAt': null,
      'collectTotal': priced ? 26 + debt : null,
    },
  });
}

Future<void> _page(
  WidgetTester tester,
  StoreOrderItem order, {
  _Chat? chat,
  ThemeData? theme,
  String lang = 'ar',
  Size size = const Size(400, 2400),
}) async {
  _view(tester, size);
  await tester.pumpWidget(const SizedBox());
  await tester.pumpWidget(
    _app(
      StoreOrderScreen(
        token: 't',
        orderId: order.id,
        service: _CustomerOrders([order]),
        chatService: chat ?? _Chat(fulfillment: 'pickup'),
      ),
      theme: theme,
      lang: lang,
    ),
  );
  await tester.pumpAndSettle();
}

// ---- The store's side ----

final _readyAt = DateTime.utc(2026, 12, 22, 10);
final _allowedAt = DateTime.utc(2026, 12, 22, 11);

/// A pickup order on the store's list, as the server sends it. [allowedAt]:
/// from when «الزبون ما إجا» may be pressed (an hour after ready unless the
/// test says otherwise; [noAllowedAt] for a server that did not say).
StoreOrderItem _pickup(
  String id, {
  String status = 'ready',
  String? stage = 'waiting_customer',
  double? price = 25,
  double fee = 1,
  double debt = 0,
  String cancelledBy = '',
  String reason = '',
  DateTime? allowedAt,
  bool noAllowedAt = false,
  String? phone,
  Map<String, dynamic>? priceChange,
}) => StoreOrderItem.fromJson({
  'id': id,
  'status': status,
  'description': 'طلبية $id',
  'priceChange': priceChange,
  'goodsPrice': price,
  'insuranceFee': fee,
  'debtCharge': debt,
  'fulfillment': 'pickup',
  'orderId': null,
  'delivery': null,
  'location': 'استلام من المحل',
  'cancelledBy': cancelledBy,
  'cancelReason': reason,
  'customer': {'name': 'سامي', 'phone': ?phone},
  'readyAt': stage == null ? null : _readyAt.toIso8601String(),
  'pickup': {
    'stage': stage,
    'readyAt': stage == null ? null : _readyAt.toIso8601String(),
    'handedOverAt': null,
    'noShowAt': null,
    'noShowAllowedAt': stage == 'waiting_customer' && !noAllowedAt
        ? (allowedAt ?? _allowedAt).toIso8601String()
        : null,
    'collectTotal': price == null ? null : price + fee + debt,
  },
});

/// A delivery order on the store's list.
StoreOrderItem _delivery(
  String id, {
  String status = 'preparing',
  String? stage,
  String code = '',
  Map<String, dynamic>? priceChange,
}) => StoreOrderItem.fromJson({
  'id': id,
  'status': status,
  'description': 'توصيل $id',
  'priceChange': priceChange,
  'goodsPrice': status == 'pending' ? null : 20,
  'insuranceFee': status == 'pending' ? 0 : 1,
  'orderId': stage == null ? null : 'order-$id',
  'customer': {'name': 'ليلى'},
  'delivery': stage == null
      ? null
      : {
          'stage': stage,
          'handoverCode': code,
          'cancelReason': '',
          'noDriverAlertAt': null,
        },
});

/// The store's orders by tab; a button moves the order as the server does.
class _StoreOrders extends StoreOrderService {
  _StoreOrders(this.orders);

  final Map<StoreOrderTab, List<StoreOrderItem>> orders;
  final List<String> calls = [];

  /// How many times the lists were asked for.
  int loads = 0;
  StoreRequestException? noShowError;

  /// The server's time its lists say, when they say it.
  DateTime Function()? serverNow;

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async {
    loads++;
    return StoreOrderList(
      serverNow: serverNow?.call(),
      orders: orders[tab] ?? const [],
      preparing: orders[StoreOrderTab.preparing]?.length ?? 0,
      withDriver: orders[StoreOrderTab.withDriver]?.length ?? 0,
      pickup: orders[StoreOrderTab.pickup]?.length ?? 0,
    );
  }

  void _move(
    String id,
    StoreOrderTab from,
    StoreOrderItem to,
    StoreOrderTab at,
  ) {
    orders[from] = [
      for (final o in orders[from] ?? <StoreOrderItem>[])
        if (o.id != id) o,
    ];
    orders[at] = [to, ...?orders[at]];
  }

  @override
  Future<StoreOrderItem> ready(String token, String id) async {
    calls.add('ready:$id');
    final next = _pickup(id);
    _move(id, StoreOrderTab.preparing, next, StoreOrderTab.pickup);
    return next;
  }

  @override
  Future<StoreOrderItem> changePrice(
    String token,
    String id,
    double goodsPrice, {
    String note = '',
  }) async {
    calls.add('changePrice:$id:$goodsPrice');
    return orders.values.expand((list) => list).firstWhere((o) => o.id == id);
  }

  @override
  Future<StoreOrderItem> pickedUp(String token, String id) async {
    calls.add('pickedUp:$id');
    final next = _pickup(id, stage: 'handed_over');
    _move(id, StoreOrderTab.pickup, next, StoreOrderTab.past);
    return next;
  }

  @override
  Future<StoreOrderItem> noShow(String token, String id) async {
    calls.add('noShow:$id');
    final error = noShowError;
    if (error != null) throw error;
    final next = _pickup(
      id,
      status: 'cancelled',
      stage: 'no_show',
      cancelledBy: 'store',
      reason: 'الزبون لم يحضر لاستلام الطلب',
    );
    _move(id, StoreOrderTab.pickup, next, StoreOrderTab.past);
    return next;
  }
}

class _NoChat extends OrderChatService {
  _NoChat() : super.store('t');

  @override
  Future<Map<String, ({int total, int unread})>> summary() async => const {};
}

Widget _orders(
  _StoreOrders service, {
  StoreOrderTab tab = StoreOrderTab.pickup,
  ThemeData? theme,
  String lang = 'ar',
}) => _app(
  Scaffold(
    body: StoreOrdersScreen(
      token: 't',
      initialTab: tab,
      service: service,
      chatService: _NoChat(),
    ),
  ),
  theme: theme,
  lang: lang,
);

/// Opens the store's orders and lets the lists load.
Future<void> _openOrders(
  WidgetTester tester,
  _StoreOrders service, {
  StoreOrderTab tab = StoreOrderTab.pickup,
  ThemeData? theme,
  String lang = 'ar',
  Size size = const Size(800, 1800),
}) async {
  _view(tester, size);
  await tester.pumpWidget(_orders(service, tab: tab, theme: theme, lang: lang));
  await tester.pump();
  await tester.pump();
}

/// The store's tab bar scrolls: with the fifth tab one of them can lie
/// outside the view, so it is brought into view before the tap.
Future<void> _openTab(WidgetTester tester, StoreOrderTab tab) async {
  final finder = find.byKey(Key('storeOrdersTab-${tab.name}'));
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

/// The time «الزبون ما إجا» goes by, for one test.
void _clock(DateTime Function() now) {
  StorePickupNoShowGate.clock = now;
  addTearDown(() => StorePickupNoShowGate.clock = DateTime.now);
}

/// A tap on a card's button, then the question it asks.
Future<void> _press(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  await tester.tap(finder);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 400));
}

final _dialogConfirm = find.descendant(
  of: find.byType(AlertDialog),
  matching: find.byType(ElevatedButton),
);

final _dialogCancel = find.descendant(
  of: find.byType(AlertDialog),
  matching: find.byType(TextButton),
);

/// Answers the open question; the action runs and the lists load again.
Future<void> _answer(WidgetTester tester, Finder button) async {
  await tester.tap(button);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 400));
  await tester.pump();
}

/// Ends a test of the store's screens: the message and the countdown go
/// with the screen, so no timer is left behind.
Future<void> _close(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(seconds: 5));
}

String _text(WidgetTester tester, String key) =>
    tester.widget<Text>(find.byKey(Key(key))).data!;

/// The store's account: the insurance of an order, a customer's insurance
/// debt the store collected, a commission and a payment.
class _Billing extends StoreService {
  @override
  Future<StoreBilling> billing(String token) async => StoreBilling.fromJson({
    'plan': 'commission',
    'enabled': true,
    'stage': 'cycle',
    'owed': 7,
    'entries': [
      {
        'id': 'e1',
        'kind': 'insurance',
        'amount': 1,
        'storeOrderId': '0123456789abcdef01234567',
      },
      {
        'id': 'e2',
        'kind': 'insurance_debt',
        'amount': 5.5,
        'storeOrderId': '0123456789abcdef89abcdef',
      },
      {
        'id': 'e3',
        'kind': 'commission',
        'amount': 2,
        'storeOrderId': '0123456789abcdef01234567',
        'goodsPrice': 20,
        'rateType': 'percent',
        'rateValue': 10,
      },
      {'id': 'e4', 'kind': 'payment', 'amount': -3},
    ],
    'invoices': [],
  });

  @override
  Future<StoreProfile> me(String token) async => const StoreProfile(
    id: 's1',
    name: 'مطعم الزيتون',
    sectionName: 'مطاعم',
    description: '',
    phone: '0599123456',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    lat: 31.9,
    lng: 35.2,
    ownerName: 'محمد',
  );
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('the model and the service', () {
    test('an order from an older server is a delivery', () {
      final old = StoreOrderItem.fromJson({'id': 'a', 'status': 'ready'});
      expect(old.isPickup, isFalse);
      expect(old.pickupStage, isNull);
      expect(old.waitingForCustomer, isFalse);
      expect(old.isActive, isFalse);
      expect(old.readyAt, isNull);
      expect(old.handedOverAt, isNull);
      expect(old.noShowAt, isNull);
      expect(old.noShowAllowedAt, isNull);
      expect(old.collectTotal, isNull);
      expect(old.storeLat, isNull);
      expect(old.storeLng, isNull);
      // The steps before ready are active as they were.
      for (final status in const ['pending', 'priced', 'preparing']) {
        expect(
          StoreOrderItem.fromJson({'id': 'a', 'status': status}).isActive,
          isTrue,
          reason: status,
        );
      }
    });

    test('a pickup order: every field, and each stage', () {
      final waiting = StoreOrderItem.fromJson({
        'id': 'b',
        'status': 'ready',
        'fulfillment': 'pickup',
        'goodsPrice': 25,
        'insuranceFee': 1,
        'debtCharge': 5.5,
        'readyAt': '2026-12-22T10:00:00.000Z',
        'pickup': {
          'stage': 'waiting_customer',
          'readyAt': '2026-12-22T10:00:00.000Z',
          'handedOverAt': null,
          'noShowAt': null,
          'noShowAllowedAt': '2026-12-22T11:00:00.000Z',
          'collectTotal': 31.5,
        },
        'store': {
          'id': 's',
          'name': 'x',
          'location': {'lat': 32.1, 'lng': 35.2},
        },
      });
      expect(waiting.isPickup, isTrue);
      expect(waiting.pickupStage, StorePickupStage.waitingCustomer);
      expect(waiting.waitingForCustomer, isTrue);
      expect(waiting.isActive, isTrue);
      expect(waiting.pickupTotal, 31.5);
      expect(waiting.collectTotal, 31.5);
      expect(waiting.readyAt!.toUtc(), DateTime.utc(2026, 12, 22, 10));
      expect(waiting.noShowAllowedAt!.toUtc(), DateTime.utc(2026, 12, 22, 11));
      expect(waiting.handedOverAt, isNull);
      expect(waiting.noShowAt, isNull);
      expect(waiting.storeLat, 32.1);
      expect(waiting.storeLng, 35.2);
      // The cancel and price rules are the delivery's.
      expect(waiting.canCancel, isFalse);

      // Handed over: closed; the total falls back to the parts.
      final done = StoreOrderItem.fromJson({
        'id': 'c',
        'status': 'ready',
        'fulfillment': 'pickup',
        'goodsPrice': 10,
        'insuranceFee': 1,
        'debtCharge': 2,
        'pickup': {
          'stage': 'handed_over',
          'handedOverAt': '2026-12-22T10:30:00.000Z',
        },
      });
      expect(done.pickupStage, StorePickupStage.handedOver);
      expect(done.waitingForCustomer, isFalse);
      expect(done.isActive, isFalse);
      expect(done.collectTotal, isNull);
      expect(done.pickupTotal, 13);
      expect(done.handedOverAt!.toUtc(), DateTime.utc(2026, 12, 22, 10, 30));

      final gone = StoreOrderItem.fromJson({
        'id': 'd',
        'status': 'cancelled',
        'fulfillment': 'pickup',
        'cancelledBy': 'store',
        'pickup': {'stage': 'no_show', 'noShowAt': '2026-12-22T11:30:00.000Z'},
      });
      expect(gone.pickupStage, StorePickupStage.noShow);
      expect(gone.noShowAt!.toUtc(), DateTime.utc(2026, 12, 22, 11, 30));
      expect(gone.waitingForCustomer, isFalse);
      expect(gone.isActive, isFalse);
      expect(gone.pickupTotal, 0);

      // Before ready a pickup has no stage; it is active by its status.
      final preparing = StoreOrderItem.fromJson({
        'id': 'e',
        'status': 'preparing',
        'fulfillment': 'pickup',
        'goodsPrice': 10,
        'pickup': {'stage': null, 'collectTotal': 10},
      });
      expect(preparing.isPickup, isTrue);
      expect(preparing.pickupStage, isNull);
      expect(preparing.waitingForCustomer, isFalse);
      expect(preparing.isActive, isTrue);
    });

    test(
      'anything unexpected in the new fields is a delivery, not a crash',
      () {
        final junk = StoreOrderItem.fromJson({
          'id': 'e',
          'status': 'ready',
          'fulfillment': 7,
          'pickup': 'x',
          'store': {'location': 'y'},
          'readyAt': 5,
        });
        expect(junk.isPickup, isFalse);
        expect(junk.pickupStage, isNull);
        expect(junk.readyAt, isNull);
        final half = StoreOrderItem.fromJson({
          'id': 'f',
          'status': 'ready',
          'fulfillment': 'pickup',
          'pickup': {
            'stage': 'later',
            'collectTotal': '3',
            'noShowAllowedAt': 1,
          },
          'store': {
            'location': {'lat': '1', 'lng': null},
          },
        });
        expect(half.isPickup, isTrue);
        expect(half.pickupStage, isNull);
        expect(half.collectTotal, isNull);
        expect(half.noShowAllowedAt, isNull);
        expect(half.storeLat, isNull);
        expect(half.storeLng, isNull);
        expect(half.waitingForCustomer, isFalse);
      },
    );

    test('the store\'s town, the server\'s time, a pickup not sold', () {
      final order = StoreOrderItem.fromJson({
        'id': 'a',
        'status': 'ready',
        'fulfillment': 'pickup',
        'store': {'name': 'محل', 'governorate': 'Qalqilya', 'area': 'Azzun'},
        'pickup': {
          'stage': 'waiting_customer',
          'noShowAllowedAt': '2026-12-22T11:00:00.000Z',
          'serverNow': '2026-12-22T10:20:00.000Z',
        },
      });
      expect(order.storeArea, 'Azzun');
      expect(order.serverNow?.toUtc(), DateTime.utc(2026, 12, 22, 10, 20));
      expect(order.pickupUnsold, isFalse);
      // A server that says neither the town nor its time.
      final plain = StoreOrderItem.fromJson({
        'id': 'b',
        'status': 'ready',
        'fulfillment': 'pickup',
        'store': {'governorate': 'Qalqilya'},
        'pickup': {'stage': 'handed_over', 'serverNow': 5},
      });
      expect(plain.storeArea, '');
      expect(plain.serverNow, isNull);
      expect(plain.pickupUnsold, isFalse);
      // Ended with no sale: cancelled (by anyone, «الزبون ما إجا» too),
      // unanswered or refused. Only a pickup; an open one is not.
      for (final status in const ['cancelled', 'expired', 'refused']) {
        expect(
          StoreOrderItem.fromJson({
            'id': 'c',
            'status': status,
            'fulfillment': 'pickup',
          }).pickupUnsold,
          isTrue,
          reason: status,
        );
        expect(
          StoreOrderItem.fromJson({'id': 'c', 'status': status}).pickupUnsold,
          isFalse,
          reason: status,
        );
      }
      for (final status in const ['pending', 'priced', 'preparing', 'ready']) {
        expect(
          StoreOrderItem.fromJson({
            'id': 'c',
            'status': status,
            'fulfillment': 'pickup',
          }).pickupUnsold,
          isFalse,
          reason: status,
        );
      }
    });

    group('requests', () {
      late _Server server;
      late StoreOrderService service;

      setUp(() {
        server = _Server();
        MobileApiClient.testAdapter = server;
        service = StoreOrderService();
      });
      tearDown(() => MobileApiClient.testAdapter = null);

      test('the store\'s lists say this app knows pickup orders', () async {
        final list = await service.storeOrders('t', StoreOrderTab.pickup);
        expect(server.requests.last.path, '/store-orders/store');
        expect(server.requests.last.queryParameters, {
          'tab': 'pickup',
          'pickup': '1',
          // And «بوصّلها أنا» (2026-12-25).
          'ownDelivery': '1',
        });
        expect(list.pickup, 3);
        expect(list.pending, 1);
        // Every tab says so, so a store that only opens the app is known.
        for (final (tab, name) in const [
          (StoreOrderTab.newOrders, 'new'),
          (StoreOrderTab.preparing, 'preparing'),
          (StoreOrderTab.withDriver, 'with_driver'),
          (StoreOrderTab.past, 'past'),
        ]) {
          await service.storeOrders('t', tab);
          expect(server.requests.last.queryParameters, {
            'tab': name,
            'pickup': '1',
            'ownDelivery': '1',
          });
        }
        // An older server sends no pickup count.
        server.answer = {
          'orders': [],
          'counts': {'pending': 2},
        };
        expect(
          (await service.storeOrders('t', StoreOrderTab.newOrders)).pickup,
          0,
        );
      });

      test('the store\'s lists say the server\'s time', () async {
        Future<DateTime?> time() async => (await service.storeOrders(
          't',
          StoreOrderTab.pickup,
        )).serverNow?.toUtc();
        // Nothing says it: the app goes by the phone's clock, as before.
        expect(await time(), isNull);
        // The answer's `Date` header, as every server sends it.
        server.date = 'Tue, 22 Dec 2026 10:00:07 GMT';
        expect(await time(), DateTime.utc(2026, 12, 22, 10, 0, 7));
        // A header that is not a time is no time.
        for (final junk in const [
          'yesterday',
          'Tue, 22 Foo 2026 10:00:07 GMT',
          '2026-12-22T10:00:07Z',
        ]) {
          server.date = junk;
          expect(await time(), isNull, reason: junk);
        }
        // A pickup that says the server's time itself is believed first.
        server
          ..date = 'Tue, 22 Dec 2026 10:00:07 GMT'
          ..answer = {
            'orders': [
              {'id': 'd', 'status': 'preparing'},
              {
                'id': 'a',
                'status': 'ready',
                'fulfillment': 'pickup',
                'pickup': {
                  'stage': 'waiting_customer',
                  'serverNow': '2026-12-22T10:00:07.450Z',
                },
              },
            ],
            'counts': {'pickup': 1},
          };
        expect(await time(), DateTime.utc(2026, 12, 22, 10, 0, 7, 450));
      });

      test('a refusal says the server\'s time too', () async {
        Future<DateTime?> refusedAt() async {
          try {
            await service.noShow('t', 'o1');
          } on StoreRequestException catch (e) {
            return e.serverNow?.toUtc();
          }
          fail('not refused');
        }

        server
          ..status = 409
          ..answer = {
            'error': 'يمكنك الضغط بعد ساعة من جاهزية الطلب.',
            'code': 'PICKUP_NO_SHOW_TOO_EARLY',
            'allowedAt': '2026-12-22T11:00:00.000Z',
          };
        expect(await refusedAt(), isNull);
        server.date = 'Tue, 22 Dec 2026 10:40:00 GMT';
        expect(await refusedAt(), DateTime.utc(2026, 12, 22, 10, 40));
        server.answer['serverNow'] = '2026-12-22T10:40:00.900Z';
        expect(await refusedAt(), DateTime.utc(2026, 12, 22, 10, 40, 0, 900));
      });

      test('ready, handed over and did not come', () async {
        await service.ready('t', 'o 1');
        expect(server.requests.last.method, 'PUT');
        expect(server.requests.last.path, '/store-orders/store/o%201/ready');
        expect(server.lastBody, {'pickup': true, 'ownDelivery': true});

        await service.pickedUp('t', 'o 1');
        expect(server.requests.last.method, 'PUT');
        expect(
          server.requests.last.path,
          '/store-orders/store/o%201/picked-up',
        );

        final order = await service.noShow('t', 'o 1');
        expect(server.requests.last.method, 'PUT');
        expect(server.requests.last.path, '/store-orders/store/o%201/no-show');
        expect(order.id, 'o1');
      });

      test('an order says pickup only when the customer chose it', () async {
        await service.place(
          token: 't',
          storeId: 's',
          description: 'd',
          phone: '0599000000',
          location: 'here',
        );
        expect((server.lastBody! as Map).containsKey('fulfillment'), isFalse);
        expect((server.lastBody! as Map)['location'], 'here');

        await service.place(
          token: 't',
          storeId: 's',
          description: 'd',
          phone: '0599000000',
          location: '',
          fulfillment: 'pickup',
        );
        expect(server.requests.last.method, 'POST');
        expect(server.requests.last.path, '/store-orders');
        expect((server.lastBody! as Map)['fulfillment'], 'pickup');
        expect((server.lastBody! as Map)['location'], '');
        expect((server.lastBody! as Map).containsKey('dropoff'), isFalse);
        expect((server.lastBody! as Map).containsKey('governorate'), isFalse);

        await service.placeCart(
          token: 't',
          storeId: 's',
          items: const [],
          note: '',
          seenTotal: 1,
          phone: '0599000000',
          location: 'here',
        );
        expect((server.lastBody! as Map).containsKey('fulfillment'), isFalse);

        await service.placeCart(
          token: 't',
          storeId: 's',
          items: const [],
          note: '',
          seenTotal: 1,
          phone: '0599000000',
          location: '',
          fulfillment: 'pickup',
        );
        expect((server.lastBody! as Map)['fulfillment'], 'pickup');
        expect((server.lastBody! as Map)['location'], '');
        expect((server.lastBody! as Map)['items'], isEmpty);
      });

      test(
        'the server\'s refusals reach the screens with their codes',
        () async {
          server
            ..status = 409
            ..answer = {
              'error': 'يمكنك الضغط بعد ساعة من جاهزية الطلب.',
              'code': 'PICKUP_NO_SHOW_TOO_EARLY',
              'allowedAt': '2026-12-22T11:00:00.000Z',
            };
          await expectLater(
            service.noShow('t', 'o1'),
            throwsA(
              isA<StoreRequestException>()
                  .having((e) => e.code, 'code', 'PICKUP_NO_SHOW_TOO_EARLY')
                  .having(
                    (e) => e.message,
                    'message',
                    'يمكنك الضغط بعد ساعة من جاهزية الطلب.',
                  )
                  .having(
                    (e) => e.allowedAt?.toUtc(),
                    'allowedAt',
                    DateTime.utc(2026, 12, 22, 11),
                  ),
            ),
          );
          server.answer = {'error': 'x', 'code': 'PICKUP_UNAVAILABLE'};
          await expectLater(
            service.place(
              token: 't',
              storeId: 's',
              description: 'd',
              phone: '0599000000',
              location: '',
              fulfillment: 'pickup',
            ),
            throwsA(
              isA<StoreRequestException>()
                  .having((e) => e.code, 'code', 'PICKUP_UNAVAILABLE')
                  .having((e) => e.allowedAt, 'allowedAt', isNull),
            ),
          );
        },
      );
    });

    test('a store says whether it offers pickup', () {
      expect(ShopStore.fromJson({'id': 's', 'name': 'n'}).pickup, isFalse);
      expect(
        ShopStore.fromJson({'id': 's', 'name': 'n', 'pickup': 'yes'}).pickup,
        isFalse,
      );
      final store = ShopStore.fromJson({
        'id': 's',
        'name': 'n',
        'pickup': true,
      });
      expect(store.pickup, isTrue);
      // The ♡ copies the store by hand: pickup stays.
      expect(store.withFavorite(true).pickup, isTrue);
      expect(store.withFavorite(false).pickup, isTrue);
      expect(_plainStore.withFavorite(true).pickup, isFalse);
    });

    test('notices: the store\'s tab, the customer\'s order', () {
      expect(
        NotificationRouter.storeOrderTabs['store_pickup_waiting'],
        StoreOrderTab.pickup,
      );
      final storePage = NotificationRouter.pageFor(
        type: 'store_pickup_waiting',
        orderId: 'so1',
        token: 't',
      );
      expect(storePage, isA<StoreOrdersScreen>());
      expect(
        (storePage! as StoreOrdersScreen).initialTab,
        StoreOrderTab.pickup,
      );
      expect(
        NotificationRouter.liveTagFor('store_pickup_waiting', 'so1'),
        'store:orders',
      );

      for (final type in const [
        'store_pickup_ready',
        'store_pickup_done',
        'store_pickup_no_show',
      ]) {
        expect(
          NotificationRouter.customerStoreOrderTypes,
          contains(type),
          reason: type,
        );
        expect(NotificationRouter.customerLiveTypes, contains(type));
        expect(NotificationRouter.customerOrderTypes, isNot(contains(type)));
        expect(NotificationRouter.liveTagFor(type, 'so1'), 'store_order:so1');
        final page = NotificationRouter.pageFor(
          type: type,
          orderId: 'so1',
          token: 't',
        );
        expect(page, isA<StoreOrderScreen>(), reason: type);
        expect((page! as StoreOrderScreen).orderId, 'so1');
      }

      // A ready delivery still opens the drivers' offers.
      expect(
        NotificationRouter.customerOrderTypes,
        contains('store_order_ready'),
      );
      expect(
        NotificationRouter.customerStoreOrderTypes,
        isNot(contains('store_order_ready')),
      );
      expect(
        NotificationRouter.pageFor(
          type: 'store_order_ready',
          orderId: 'o1',
          token: 't',
        ),
        isA<BlocProvider>(),
      );
      expect(
        NotificationRouter.liveTagFor('store_order_ready', 'o1'),
        'offers:o1',
      );
    });
  });

  group('the customer\'s order form', () {
    testWidgets('a store without pickup: today\'s screen, nothing new sent', (
      tester,
    ) async {
      final orders = await _form(tester, store: _plainStore);
      expect(find.byKey(_choice), findsNothing);
      expect(find.text(_ar('store_pickup_choice_label')), findsNothing);
      expect(find.byKey(_info), findsNothing);
      expect(find.byKey(_location), findsOneWidget);
      expect(find.byKey(const Key('dropoffPinCard')), findsOneWidget);
      expect(find.text(_ar('shop_order_how')), findsOneWidget);
      expect(find.text(_ar('phone_hint')), findsOneWidget);

      // The address is still required.
      await tester.enterText(find.byKey(_description), 'شاورما');
      await _tap(tester, find.byKey(_send));
      expect(orders.sent, isEmpty);
      expect(_message(tester), contains(_ar('delivery_location_label')));

      await tester.enterText(find.byKey(_location), 'البيرة');
      await _tap(tester, find.byKey(_send));
      expect(orders.sent.single['kind'], 'place');
      expect(orders.sent.single['fulfillment'], isNull);
      expect(orders.sent.single['location'], 'البيرة');
      expect(find.byType(StoreOrderScreen), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickupAddress')), findsNothing);
    });

    testWidgets('the choice: delivery first; pickup takes the address away', (
      tester,
    ) async {
      await _form(tester);
      final choice = find.byKey(_choice);
      expect(choice, findsOneWidget);
      expect(find.text('كيف بدك تستلم طلبك؟'), findsOneWidget);
      expect(
        find.descendant(of: choice, matching: find.text('توصيل')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: choice, matching: find.text('استلام من المحل')),
        findsOneWidget,
      );
      // Delivery to start with: the screen as it was.
      expect(tester.widget<SegmentedButton<String>>(choice).selected, {
        'delivery',
      });
      expect(find.byKey(_location), findsOneWidget);
      expect(find.byKey(const Key('dropoffPinCard')), findsOneWidget);
      expect(find.byKey(_info), findsNothing);
      expect(find.text(_ar('shop_order_how')), findsOneWidget);
      expect(find.text(_ar('phone_hint')), findsOneWidget);

      await _tap(tester, find.byKey(_choosePickup));
      // The number is for the store, not for a driver.
      expect(find.text(_ar('phone_hint')), findsNothing);
      expect(find.text(_ar('store_pickup_phone_hint')), findsOneWidget);
      expect(tester.widget<SegmentedButton<String>>(choice).selected, {
        'pickup',
      });
      expect(find.byKey(_location), findsNothing);
      expect(find.text(_ar('delivery_location_label')), findsNothing);
      expect(find.byKey(const Key('dropoffPinCard')), findsNothing);
      expect(find.byKey(const Key('savedDropoffPlaces')), findsNothing);
      // Where to come instead, with the store's name and the way to it.
      expect(find.byKey(_info), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(_info),
          matching: find.text(
            'بتيجي تستلم طلبك من مطعم الزيتون وبتدفع للمتجر مباشرة. ما في سائق ولا أجرة توصيل.',
          ),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(_info),
          matching: find.byKey(const Key('directionsToStore')),
        ),
        findsOneWidget,
      );
      // No drivers in the words.
      expect(find.text(_ar('store_pickup_order_how')), findsOneWidget);
      expect(find.text(_ar('shop_order_how')), findsNothing);
      expect(find.text(_ar('phone_hint')), findsNothing);
      // The phone stays.
      expect(find.byKey(const Key('storeOrderPhone')), findsOneWidget);
      expect(find.text(_ar('contact_phone_label')), findsOneWidget);
    });

    testWidgets('a store with no place on the map: no way-to-store button', (
      tester,
    ) async {
      await _form(
        tester,
        store: const ShopStore(
          id: 's1',
          name: 'مطعم الزيتون',
          sectionName: 'مطاعم',
          governorate: 'Ramallah',
          area: 'Al-Bireh',
          open: true,
          pickup: true,
        ),
      );
      await _tap(tester, find.byKey(_choosePickup));
      expect(find.byKey(_info), findsOneWidget);
      expect(find.byKey(const Key('directionsToStore')), findsNothing);
    });

    testWidgets('what was typed for a delivery survives a look at pickup', (
      tester,
    ) async {
      await _form(tester);
      await tester.enterText(find.byKey(_location), 'البيرة، قرب الدوار');
      await _tap(tester, find.byKey(_choosePickup));
      expect(find.byKey(_location), findsNothing);
      await _tap(tester, find.byKey(_chooseDelivery));
      expect(find.byKey(_info), findsNothing);
      expect(find.text('البيرة، قرب الدوار'), findsOneWidget);
    });

    testWidgets('a pickup is sent with no address; the phone is still needed', (
      tester,
    ) async {
      final orders = await _form(tester);
      await _tap(tester, find.byKey(_choosePickup));

      // Nothing written: the message names the order, never the address.
      await _tap(tester, find.byKey(_send));
      expect(orders.sent, isEmpty);
      expect(_message(tester), contains(_ar('store_order_what')));
      expect(_message(tester), isNot(contains(_ar('delivery_location_label'))));

      // No phone: not sent, and it is the phone that is named.
      await tester.enterText(find.byKey(_description), 'شاورما');
      await tester.enterText(find.byKey(const Key('storeOrderPhone')), '');
      await _tap(tester, find.byKey(_send));
      expect(orders.sent, isEmpty);
      expect(_message(tester), contains(_ar('contact_phone_label')));
      expect(_message(tester), isNot(contains(_ar('delivery_location_label'))));

      await tester.enterText(
        find.byKey(const Key('storeOrderPhone')),
        '0599111222',
      );
      await _tap(tester, find.byKey(_send));
      expect(orders.sent.single['kind'], 'place');
      expect(orders.sent.single['fulfillment'], 'pickup');
      expect(orders.sent.single['location'], '');
      expect(orders.sent.single['dropoff'], isNull);
      expect(orders.sent.single['governorate'], isNull);
      expect(orders.sent.single['area'], isNull);
      expect(orders.sent.single['phone'], '0599111222');
      // The order's page, with «استلام من المحل» where the address was.
      expect(find.byType(StoreOrderScreen), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickupAddress')), findsOneWidget);
    });

    testWidgets('an address typed for a delivery is not sent with a pickup', (
      tester,
    ) async {
      final orders = await _form(tester);
      await tester.enterText(find.byKey(_description), 'شاورما');
      await tester.enterText(find.byKey(_location), 'البيرة، قرب الدوار');
      await _tap(tester, find.byKey(_choosePickup));
      await _tap(tester, find.byKey(_send));
      expect(orders.sent.single['fulfillment'], 'pickup');
      expect(orders.sent.single['location'], '');
      expect(orders.sent.single['dropoff'], isNull);
    });

    testWidgets(
      'the customer\'s area is asked for a delivery only, and kept for it',
      (tester) async {
        LocationCatalog.clearCache();
        MobileApiClient.testAdapter = _Places();
        addTearDown(() {
          MobileApiClient.testAdapter = null;
          LocationCatalog.clearCache();
        });
        const needsPlace = StoreRequestException(
          'اختر المحافظة والمدينة أو القرية.',
          code: 'LOCATION_REQUIRED_PLACE',
        );
        final orders = _CustomerOrders()..fails.add(needsPlace);
        await _form(tester, service: orders);
        expect(find.byKey(const Key('storeOrderGovernorate')), findsNothing);
        await tester.enterText(find.byKey(_description), 'شاورما');
        await tester.enterText(find.byKey(_location), 'البيرة');
        // A delivery first: the account has no area, the server asks for it.
        await _tap(tester, find.byKey(_send));
        expect(orders.sent, hasLength(1));
        expect(find.byKey(const Key('storeOrderGovernorate')), findsOneWidget);
        expect(find.byType(AreaPickerField), findsOneWidget);
        await _tap(tester, find.byType(AreaPickerField));
        await _tap(tester, find.text('البيرة').last);

        // A pickup has no drivers to choose: the fields go.
        await _tap(tester, find.byKey(_choosePickup));
        expect(find.byKey(const Key('storeOrderGovernorate')), findsNothing);
        expect(find.byType(AreaPickerField), findsNothing);
        expect(find.text(_ar('order_place_label')), findsNothing);

        // Back to a delivery: they return with what was chosen.
        await _tap(tester, find.byKey(_chooseDelivery));
        expect(find.byKey(const Key('storeOrderGovernorate')), findsOneWidget);
        expect(
          find.descendant(
            of: find.byType(AreaPickerField),
            matching: find.text('البيرة'),
          ),
          findsOneWidget,
        );

        // Sent as a pickup: neither is sent.
        await _tap(tester, find.byKey(_choosePickup));
        await _tap(tester, find.byKey(_send));
        expect(orders.sent, hasLength(2));
        expect(orders.sent.last['fulfillment'], 'pickup');
        expect(orders.sent.last['governorate'], isNull);
        expect(orders.sent.last['area'], isNull);
        expect(orders.sent.last['location'], '');
        expect(find.byType(StoreOrderScreen), findsOneWidget);
      },
    );

    testWidgets('a delivery after a look at pickup still sends the area', (
      tester,
    ) async {
      LocationCatalog.clearCache();
      MobileApiClient.testAdapter = _Places();
      addTearDown(() {
        MobileApiClient.testAdapter = null;
        LocationCatalog.clearCache();
      });
      final orders = _CustomerOrders()
        ..fails.add(
          const StoreRequestException(
            'اختر المحافظة والمدينة أو القرية.',
            code: 'LOCATION_REQUIRED_PLACE',
          ),
        );
      await _form(tester, service: orders);
      await tester.enterText(find.byKey(_description), 'شاورما');
      await tester.enterText(find.byKey(_location), 'البيرة');
      await _tap(tester, find.byKey(_send));
      await _tap(tester, find.byType(AreaPickerField));
      await _tap(tester, find.text('البيرة').last);
      await _tap(tester, find.byKey(_choosePickup));
      await _tap(tester, find.byKey(_chooseDelivery));
      await _tap(tester, find.byKey(_send));
      expect(orders.sent.last['fulfillment'], isNull);
      expect(orders.sent.last['governorate'], 'Ramallah');
      expect(orders.sent.last['area'], 'Al-Bireh');
      expect(orders.sent.last['location'], 'البيرة');
      expect(find.byType(StoreOrderScreen), findsOneWidget);
    });

    testWidgets('a pickup is not stopped when the places list did not load', (
      tester,
    ) async {
      final orders = _CustomerOrders()
        ..fails.add(
          const StoreRequestException(
            'اختر المحافظة والمدينة أو القرية.',
            code: 'LOCATION_REQUIRED_PLACE',
          ),
        );
      await _form(tester, service: orders);
      await tester.enterText(find.byKey(_description), 'شاورما');
      await tester.enterText(find.byKey(_location), 'البيرة');
      await _tap(tester, find.byKey(_send));
      // The places list cannot load here (no server): the retry shows, and
      // a delivery cannot be sent.
      expect(find.byKey(const Key('storeOrderPlaceRetry')), findsOneWidget);
      await _tap(tester, find.byKey(_send));
      expect(orders.sent, hasLength(1));

      await _tap(tester, find.byKey(_choosePickup));
      expect(find.byKey(const Key('storeOrderPlaceRetry')), findsNothing);
      await _tap(tester, find.byKey(_send));
      expect(find.text(_ar('profile_areas_failed')), findsNothing);
      expect(orders.sent, hasLength(2));
      expect(orders.sent.last['fulfillment'], 'pickup');
      expect(orders.sent.last['governorate'], isNull);
      expect(orders.sent.last['area'], isNull);
      expect(find.byType(StoreOrderScreen), findsOneWidget);
    });

    testWidgets('a cart as a pickup', (tester) async {
      final cart = StoreCart()
        ..add(
          const StoreCartEntry(
            item: StoreCatalogItem(
              id: 'i1',
              categoryId: 'c1',
              name: 'شاورما',
              price: 10,
              status: StoreItemStatus.available,
            ),
          ),
        );
      final orders = await _form(tester, cart: cart);
      expect(find.text(_ar('store_cart_delivery_note')), findsOneWidget);
      expect(find.text(_ar('store_pickup_cart_note')), findsNothing);
      await _tap(tester, find.byKey(_choosePickup));
      expect(
        find.text('بدون توصيل: بتستلم الطلب من المحل وبتدفع للمتجر.'),
        findsOneWidget,
      );
      expect(find.text(_ar('store_cart_delivery_note')), findsNothing);
      expect(find.byKey(_location), findsNothing);
      // The insurance row and the total are as they were.
      expect(find.byKey(const Key('storeCartInsurance')), findsOneWidget);
      await _tap(tester, find.byKey(_send));
      expect(orders.sent.single['kind'], 'cart');
      expect(orders.sent.single['fulfillment'], 'pickup');
      expect(orders.sent.single['location'], '');
      expect(orders.sent.single['dropoff'], isNull);
      expect(find.byType(StoreOrderScreen), findsOneWidget);
    });

    testWidgets('a cart as a delivery sends nothing new', (tester) async {
      final cart = StoreCart()
        ..add(
          const StoreCartEntry(
            item: StoreCatalogItem(
              id: 'i1',
              categoryId: 'c1',
              name: 'شاورما',
              price: 10,
              status: StoreItemStatus.available,
            ),
          ),
        );
      final orders = await _form(tester, cart: cart);
      await tester.enterText(find.byKey(_location), 'البيرة');
      await _tap(tester, find.byKey(_send));
      expect(orders.sent.single['kind'], 'cart');
      expect(orders.sent.single['fulfillment'], isNull);
      expect(orders.sent.single['location'], 'البيرة');
    });

    testWidgets('the store stopped offering pickup: back to a delivery', (
      tester,
    ) async {
      const refusal = StoreRequestException(
        'هذا المتجر لا يوفّر الاستلام من المحل الآن.',
        code: 'PICKUP_UNAVAILABLE',
      );
      final orders = _CustomerOrders()..fails.add(refusal);
      await _form(tester, service: orders);
      await tester.enterText(find.byKey(_description), 'شاورما');
      await _tap(tester, find.byKey(_choosePickup));
      await _tap(tester, find.byKey(_send));
      expect(orders.sent.single['fulfillment'], 'pickup');
      // The server's words, and nothing was ordered.
      expect(find.text(refusal.message), findsOneWidget);
      expect(find.byType(StoreOrderFormScreen), findsOneWidget);
      expect(find.byType(StoreOrderScreen), findsNothing);
      // The choice is gone and the address is back.
      expect(find.byKey(_choice), findsNothing);
      expect(find.byKey(_info), findsNothing);
      expect(find.byKey(_location), findsOneWidget);
      expect(find.byKey(const Key('dropoffPinCard')), findsOneWidget);
      expect(find.text(_ar('shop_order_how')), findsOneWidget);
      // What was written is kept, and the button works again.
      expect(find.text('شاورما'), findsOneWidget);
      await tester.enterText(find.byKey(_location), 'البيرة');
      await _tap(tester, find.byKey(_send));
      expect(orders.sent, hasLength(2));
      expect(orders.sent.last['fulfillment'], isNull);
      expect(orders.sent.last['location'], 'البيرة');
      expect(find.byType(StoreOrderScreen), findsOneWidget);
    });

    testWidgets(
      'pickup gone after a debt part was agreed to: the part is forgotten',
      (tester) async {
        const refusal = StoreRequestException(
          'هذا المتجر لا يوفّر الاستلام من المحل الآن.',
          code: 'PICKUP_UNAVAILABLE',
        );
        final orders = _CustomerOrders()
          ..fails.addAll([_debt(), refusal, _debt()]);
        await _form(tester, service: orders);
        await tester.enterText(find.byKey(_description), 'شاورما');
        await _tap(tester, find.byKey(_choosePickup));
        // The first pickup send: the debt window, with the pay-the-store
        // words; the customer agrees to 4.
        await _sendToDebt(tester);
        expect(find.text(_ar('store_pickup_debt_how')), findsOneWidget);
        await tester.enterText(
          find.byKey(const Key('insuranceDebtAmount')),
          '4',
        );
        await tester.tap(find.byKey(const Key('insuranceDebtAgree')));
        await tester.pumpAndSettle();
        // The second send carried the part and was refused: pickup is gone.
        expect(orders.sent, hasLength(2));
        expect(orders.sent[1]['fulfillment'], 'pickup');
        expect(orders.sent[1]['debt'], 4);
        expect(find.text(refusal.message), findsOneWidget);
        expect(find.byKey(_choice), findsNothing);
        expect(find.byKey(_location), findsOneWidget);
        expect(find.byType(StoreOrderFormScreen), findsOneWidget);
        expect(find.byType(StoreOrderScreen), findsNothing);

        // The address is needed again.
        await _tap(tester, find.byKey(_send));
        expect(orders.sent, hasLength(2));
        await tester.enterText(find.byKey(_location), 'البيرة');
        // The delivery is sent without the part agreed to for the store,
        // and the window asks again with the pay-the-driver words.
        await _sendToDebt(tester);
        expect(orders.sent, hasLength(3));
        expect(orders.sent[2]['fulfillment'], isNull);
        expect(orders.sent[2]['debt'], isNull);
        expect(orders.sent[2]['location'], 'البيرة');
        expect(find.text(_ar('insurance_debt_how')), findsOneWidget);
        expect(find.text(_ar('store_pickup_debt_how')), findsNothing);
        await tester.tap(find.byKey(const Key('insuranceDebtAgree')));
        await tester.pumpAndSettle();
        expect(orders.sent, hasLength(4));
        expect(orders.sent[3]['fulfillment'], isNull);
        expect(orders.sent[3]['debt'], 2);
        expect(find.byType(StoreOrderScreen), findsOneWidget);
      },
    );

    testWidgets('the same text as a delivery then as a pickup: two orders', (
      tester,
    ) async {
      const fail = StoreRequestException('تعذّر', code: 'SERVER');
      final orders = _CustomerOrders()..fails.addAll([fail, fail, fail]);
      await _form(tester, service: orders);
      await tester.enterText(find.byKey(_description), 'شاورما');
      await tester.enterText(find.byKey(_location), 'البيرة');
      await _tap(tester, find.byKey(_send));
      await _tap(tester, find.byKey(_choosePickup));
      await _tap(tester, find.byKey(_send));
      // The same pickup again (a retry after a lost answer): the same id.
      await _tap(tester, find.byKey(_send));
      expect(orders.sent, hasLength(3));
      expect(orders.sent[0]['fulfillment'], isNull);
      expect(orders.sent[1]['fulfillment'], 'pickup');
      expect(orders.sent[0]['requestId'], isNotEmpty);
      expect(orders.sent[1]['requestId'], isNotEmpty);
      expect(orders.sent[0]['requestId'], isNot(orders.sent[1]['requestId']));
      expect(orders.sent[1]['requestId'], orders.sent[2]['requestId']);
      expect(find.byType(StoreOrderFormScreen), findsOneWidget);
    });

    testWidgets(
      'the debt window of a pickup says pay the store; a part agreed to '
      'for a delivery is not carried over',
      (tester) async {
        final orders = _CustomerOrders()
          ..fails.addAll([
            _debt(),
            const StoreRequestException('تعذّر', code: 'SERVER'),
          ]);
        await _form(tester, service: orders);
        await tester.enterText(find.byKey(_description), 'شاورما');
        await tester.enterText(find.byKey(_location), 'البيرة');
        // A delivery first: the delivery words; agreed to 2, then the send
        // fails for another reason.
        await _sendToDebt(tester);
        expect(find.text(_ar('insurance_debt_how')), findsOneWidget);
        expect(find.text(_ar('store_pickup_debt_how')), findsNothing);
        await tester.tap(find.byKey(const Key('insuranceDebtAgree')));
        await tester.pumpAndSettle();
        expect(orders.sent, hasLength(2));
        expect(orders.sent[1]['debt'], 2);
        expect(find.byType(StoreOrderFormScreen), findsOneWidget);

        // Now a pickup: the part agreed to for the driver is not sent.
        orders.fails.add(_debt());
        await _tap(tester, find.byKey(_choosePickup));
        await _sendToDebt(tester);
        expect(orders.sent, hasLength(3));
        expect(orders.sent[2]['fulfillment'], 'pickup');
        expect(orders.sent[2]['debt'], isNull);
        expect(
          find.text(
            'لتقديم طلب، وافق على دفع جزء منه مع هذا الطلب (2.00 ₪ على الأقل). تدفعه للمتجر مع ثمن البضاعة عند الاستلام، ويصل لمن تضرّر.',
          ),
          findsOneWidget,
        );
        expect(find.text(_ar('insurance_debt_how')), findsNothing);
        await tester.enterText(
          find.byKey(const Key('insuranceDebtAmount')),
          '4',
        );
        await tester.tap(find.byKey(const Key('insuranceDebtAgree')));
        await tester.pumpAndSettle();
        expect(orders.sent, hasLength(4));
        expect(orders.sent[3]['fulfillment'], 'pickup');
        expect(orders.sent[3]['debt'], 4);
        expect(find.byType(StoreOrderScreen), findsOneWidget);
      },
    );

    testWidgets('the debt window refused: nothing more is sent', (
      tester,
    ) async {
      final orders = _CustomerOrders()..fails.add(_debt());
      await _form(tester, service: orders);
      await tester.enterText(find.byKey(_description), 'شاورما');
      await _tap(tester, find.byKey(_choosePickup));
      await _sendToDebt(tester);
      expect(find.text(_ar('store_pickup_debt_how')), findsOneWidget);
      Navigator.of(tester.element(find.byType(AlertDialog))).pop();
      await tester.pumpAndSettle();
      expect(orders.sent, hasLength(1));
      expect(find.byType(StoreOrderFormScreen), findsOneWidget);
      // Still a pickup, and the button works again.
      expect(find.byKey(_info), findsOneWidget);
      expect(
        tester.widget<ElevatedButton>(find.byKey(_send)).onPressed,
        isNotNull,
      );
    });

    for (final (name, theme, lang) in [
      ('ar day', AppTheme.light, 'ar'),
      ('ar dark', AppTheme.dark, 'ar'),
      ('en day', AppTheme.light, 'en'),
      ('en dark', AppTheme.dark, 'en'),
    ]) {
      testWidgets('a narrow phone, nothing overflows: $name', (tester) async {
        await _form(
          tester,
          theme: theme,
          lang: lang,
          size: const Size(320, 2400),
        );
        expect(tester.takeException(), isNull);
        final choice = find.byKey(_choice);
        // The whole width of the form, a touch target high.
        expect(tester.getSize(choice).height, greaterThanOrEqualTo(48));
        expect(
          tester.getSize(choice).width,
          tester.getSize(find.byKey(_description)).width,
        );
        await _tap(tester, find.byKey(_choosePickup));
        expect(tester.takeException(), isNull);
        expect(find.byKey(_info), findsOneWidget);
        expect(
          find.text(
            lang == 'ar'
                ? _ar('store_pickup_order_how')
                : _en('store_pickup_order_how'),
          ),
          findsOneWidget,
        );
      });
    }
  });

  group('the customer\'s order page and list', () {
    testWidgets('before the price: «استلام من المحل» in place of the address', (
      tester,
    ) async {
      await _page(tester, _myPickup('pending'));
      expect(find.text(_ar('store_order_status_pending')), findsOneWidget);
      final address = find.byKey(const Key('storeOrderPickupAddress'));
      expect(address, findsOneWidget);
      expect(
        find.descendant(of: address, matching: find.text('استلام من المحل')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: address, matching: find.text('مطعم الزيتون')),
        findsOneWidget,
      );
      expect(find.text(_ar('store_order_address')), findsNothing);
      // Cancelling before agreeing is as for a delivery.
      expect(find.byKey(const Key('storeOrderCancel')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickupBox')), findsNothing);
    });

    testWidgets('being prepared: we tell you when to come', (tester) async {
      await _page(tester, _myPickup('preparing'));
      expect(find.text(_ar('store_order_status_preparing')), findsOneWidget);
      expect(
        find.text('لما يجهز بنبعتلك إشعار لتيجي تستلمه من المحل.'),
        findsOneWidget,
      );
      expect(find.text(_ar('store_order_status_preparing_body')), findsNothing);
      expect(find.byKey(const Key('storeOrderCancel')), findsNothing);
      expect(find.byKey(const Key('storeOrderPickupBox')), findsNothing);
      expect(find.byKey(const Key('storeOrderOffers')), findsNothing);
    });

    testWidgets('ready: what to pay the store, and the way to it', (
      tester,
    ) async {
      final launched = <Uri>[];
      final launch = DirectionsButton.launch;
      DirectionsButton.launch = (uri) async {
        launched.add(uri);
        return true;
      };
      addTearDown(() => DirectionsButton.launch = launch);
      await _page(
        tester,
        _myPickup('ready', stage: 'waiting_customer', debt: 5.5),
      );
      expect(find.text('طلبك جاهز للاستلام'), findsOneWidget);
      expect(find.text(_ar('store_pickup_status_ready_body')), findsOneWidget);
      // None of the delivery's words.
      expect(find.text(_ar('store_order_status_ready')), findsNothing);
      expect(find.text(_ar('store_order_status_ready_body')), findsNothing);

      final box = find.byKey(const Key('storeOrderPickupBox'));
      expect(box, findsOneWidget);
      Finder inBox(String text) =>
          find.descendant(of: box, matching: find.text(text));
      expect(inBox(_ar('store_pickup_pay_title')), findsOneWidget);
      expect(inBox(_ar('store_order_goods_price')), findsOneWidget);
      expect(inBox('25.00 ₪'), findsOneWidget);
      expect(inBox(_ar('store_cart_insurance')), findsOneWidget);
      expect(inBox('1.00 ₪'), findsOneWidget);
      // The debt on its own row, and the total.
      expect(inBox(_ar('insurance_order_debt_title')), findsOneWidget);
      expect(_text(tester, 'storeOrderPickupDebt'), '5.50 ₪');
      expect(inBox(_ar('store_pickup_pay_total')), findsOneWidget);
      expect(_text(tester, 'storeOrderPickupTotal'), '31.50 ₪');
      expect(inBox('مطعم الزيتون'), findsOneWidget);
      // The debt is in the box, not a second time in its own card.
      expect(find.byKey(const Key('storeOrderDebt')), findsNothing);

      // No drivers: no offers, no code; and no cancelling, no other store.
      expect(find.byKey(const Key('storeOrderOffers')), findsNothing);
      expect(find.byKey(const Key('storeOrderCancel')), findsNothing);
      expect(find.byKey(const Key('storeOrderOtherStore')), findsNothing);
      expect(find.byKey(const Key('storeOrderRate')), findsNothing);
      final address = find.byKey(const Key('storeOrderPickupAddress'));
      expect(
        find.descendant(of: address, matching: find.text('استلام من المحل')),
        findsOneWidget,
      );
      // The chat with the store is still open (not "read only").
      final chat = find.byKey(const Key('storeOrderChat'));
      expect(chat, findsOneWidget);
      expect(tester.widget<StoreChatButton>(chat).open, isTrue);
      expect(
        find.descendant(
          of: chat,
          matching: find.textContaining(_ar('store_chat_read_only')),
        ),
        findsNothing,
      );

      // The way to the store: the maps chooser, then the store's place.
      final directions = find.descendant(
        of: box,
        matching: find.byKey(const Key('directionsToStore')),
      );
      expect(directions, findsOneWidget);
      await _tap(tester, directions);
      expect(find.text(_ar('directions_choose_app_store')), findsOneWidget);
      await tester.tap(find.byKey(const Key('directionsGoogleMaps')));
      await tester.pumpAndSettle();
      expect(launched.single.toString(), contains('31.9%2C35.2'));
    });

    testWidgets('ready, no debt, a store with no place on the map', (
      tester,
    ) async {
      await _page(
        tester,
        _myPickup('ready', stage: 'waiting_customer', coords: false),
      );
      expect(find.byKey(const Key('storeOrderPickupBox')), findsOneWidget);
      expect(find.byKey(const Key('directionsToStore')), findsNothing);
      expect(find.byKey(const Key('storeOrderPickupDebt')), findsNothing);
      expect(_text(tester, 'storeOrderPickupTotal'), '26.00 ₪');
    });

    testWidgets('ready: the store\'s town is named with its governorate', (
      tester,
    ) async {
      // A store with no place on the map: the town is all the customer has.
      await _page(
        tester,
        _myPickup(
          'ready',
          stage: 'waiting_customer',
          coords: false,
          area: 'Azzun',
        ),
      );
      final governorate = LocationCatalog.arabicName('Ramallah');
      expect(
        _text(tester, 'storeOrderPickupPlace'),
        '$governorate - ${LocationCatalog.arabicName('Azzun')}',
      );
      // A server that sends no town: the governorate alone, as before; and
      // a town named as its governorate is not written twice.
      await _page(
        tester,
        _myPickup('ready', stage: 'waiting_customer', coords: false),
      );
      expect(_text(tester, 'storeOrderPickupPlace'), governorate);
      await _page(
        tester,
        _myPickup(
          'ready',
          stage: 'waiting_customer',
          coords: false,
          area: 'Ramallah',
        ),
      );
      expect(_text(tester, 'storeOrderPickupPlace'), governorate);
    });

    testWidgets('agreeing to a pickup\'s price: no door and no driver', (
      tester,
    ) async {
      await _page(tester, _myPickup('priced'));
      await _tap(tester, find.byKey(const Key('storeOrderAgree')));
      final dialog = find.byType(AlertDialog);
      Finder says(String text) =>
          find.descendant(of: dialog, matching: find.textContaining(text));
      expect(says('الموافقة على السعر؟'), findsOneWidget);
      expect(
        says(
          'يبدأ المتجر بتجهيز طلبيتك خصيصاً لك فوراً، فلا يمكنك بعد الموافقة إلغاؤها أو إرجاعها. إن لم تأتِ لاستلامها من المحل خلال ساعة من جاهزيتها يحق للمتجر إلغاؤها.',
        ),
        findsOneWidget,
      );
      expect(says('الباب'), findsNothing);
      expect(says('السائق'), findsNothing);
      expect(_en('store_pickup_agree_body'), isNot(contains('door')));
      expect(_en('store_pickup_agree_body'), isNot(contains('driver')));
    });

    testWidgets(
      'before agreeing: no violation on a pickup; its number is said',
      (tester) async {
        await _page(tester, _myPickup('priced'));
        expect(find.text(_ar('store_pickup_agree_warning')), findsOneWidget);
        expect(find.text(_ar('store_order_agree_warning')), findsNothing);
        expect(_ar('store_pickup_agree_warning'), isNot(contains('مخالفة')));
        expect(_ar('store_pickup_agree_warning'), contains('رقم هاتفك'));
      },
    );

    testWidgets('agreeing to a delivery\'s price keeps its words', (
      tester,
    ) async {
      _view(tester);
      const order = StoreOrderItem(
        id: 'd',
        status: StoreOrderStatus.priced,
        description: 'شاورما',
        location: 'البيرة',
        goodsPrice: 25,
        storeName: 'مطعم الزيتون',
      );
      await tester.pumpWidget(
        _app(
          StoreOrderScreen(
            token: 't',
            orderId: 'd',
            service: _CustomerOrders([order]),
            chatService: _Chat(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(_ar('store_order_agree_warning')), findsOneWidget);
      await _tap(tester, find.byKey(const Key('storeOrderAgree')));
      expect(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.text(_ar('store_order_agree_body')),
        ),
        findsOneWidget,
      );
      expect(_ar('store_order_agree_body'), contains('السائق'));
    });

    testWidgets('no rating before the hand-over, whatever the server says', (
      tester,
    ) async {
      await _page(
        tester,
        _myPickup('ready', stage: 'waiting_customer', canRate: true),
      );
      expect(find.byKey(const Key('storeOrderPickupBox')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderRate')), findsNothing);
    });

    testWidgets('handed over: thanks, the rating, the chat only to read', (
      tester,
    ) async {
      await _page(
        tester,
        _myPickup('ready', stage: 'handed_over', debt: 3, canRate: true),
        chat: _Chat(open: false, fulfillment: 'pickup', total: 2),
      );
      expect(find.text('تم تسليم طلبك'), findsOneWidget);
      expect(find.text(_ar('store_pickup_status_done_body')), findsOneWidget);
      expect(find.text(_ar('store_pickup_status_ready')), findsNothing);
      expect(find.byKey(const Key('storeOrderRate')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickupBox')), findsNothing);
      expect(find.byKey(const Key('storeOrderOffers')), findsNothing);
      expect(find.byKey(const Key('storeOrderOtherStore')), findsNothing);
      // The debt card is back, with the pay-the-store words.
      expect(find.byKey(const Key('storeOrderDebt')), findsOneWidget);
      expect(find.text(_ar('store_pickup_debt_note')), findsOneWidget);
      expect(find.text(_ar('insurance_order_debt_note')), findsNothing);
      final chat = find.byKey(const Key('storeOrderChat'));
      expect(tester.widget<StoreChatButton>(chat).open, isFalse);
      expect(
        find.descendant(
          of: chat,
          matching: find.textContaining(_ar('store_chat_read_only')),
        ),
        findsOneWidget,
      );
    });

    testWidgets('the customer did not come: its own words, no other store', (
      tester,
    ) async {
      await _page(
        tester,
        _myPickup(
          'cancelled',
          stage: 'no_show',
          cancelledBy: 'store',
          reason: 'الزبون لم يحضر لاستلام الطلب',
        ),
      );
      expect(find.text('أُلغي الطلب لأنك لم تستلمه'), findsOneWidget);
      expect(
        find.text(_ar('store_pickup_status_no_show_body')),
        findsOneWidget,
      );
      expect(
        find.text(_ar('store_order_status_cancelled_store')),
        findsNothing,
      );
      expect(find.byKey(const Key('storeOrderOtherStore')), findsNothing);
      expect(find.byKey(const Key('storeOrderCancelReason')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickupBox')), findsNothing);
      expect(find.byKey(const Key('storeOrderRate')), findsNothing);
    });

    testWidgets('a pickup the team cancelled: the words it always had', (
      tester,
    ) async {
      await _page(
        tester,
        _myPickup('cancelled', cancelledBy: 'admin', reason: 'سبب'),
      );
      expect(
        find.text(_ar('store_order_status_cancelled_admin')),
        findsOneWidget,
      );
      expect(find.text(_ar('store_pickup_status_no_show')), findsNothing);
      expect(find.byKey(const Key('storeOrderOtherStore')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderCancelReason')), findsOneWidget);
    });

    testWidgets('a ready delivery is as it was: the drivers and their offers', (
      tester,
    ) async {
      _view(tester);
      const order = StoreOrderItem(
        id: 'd',
        status: StoreOrderStatus.ready,
        description: 'شاورما',
        location: 'البيرة',
        goodsPrice: 25,
        debtCharge: 3,
        orderId: 'o1',
        storeName: 'مطعم الزيتون',
      );
      await tester.pumpWidget(
        _app(
          StoreOrderScreen(
            token: 't',
            orderId: 'd',
            service: _CustomerOrders([order]),
            chatService: _Chat(open: false),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(_ar('store_order_status_ready')), findsOneWidget);
      expect(find.text(_ar('store_order_status_ready_body')), findsOneWidget);
      expect(find.text(_ar('store_pickup_status_ready')), findsNothing);
      expect(find.byKey(const Key('storeOrderOffers')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickupBox')), findsNothing);
      expect(find.byKey(const Key('storeOrderPickupAddress')), findsNothing);
      expect(find.text(_ar('store_order_address')), findsOneWidget);
      expect(find.text('البيرة'), findsOneWidget);
      // The debt is paid to the driver, as it was.
      expect(find.byKey(const Key('storeOrderDebt')), findsOneWidget);
      expect(find.text(_ar('insurance_order_debt_note')), findsOneWidget);
      expect(find.text(_ar('store_pickup_debt_note')), findsNothing);
    });

    for (final (name, theme, lang) in [
      ('ar day', AppTheme.light, 'ar'),
      ('ar dark', AppTheme.dark, 'ar'),
      ('en day', AppTheme.light, 'en'),
      ('en dark', AppTheme.dark, 'en'),
    ]) {
      testWidgets('a narrow phone, nothing overflows: $name', (tester) async {
        await _page(
          tester,
          _myPickup('ready', stage: 'waiting_customer', debt: 5.5),
          theme: theme,
          lang: lang,
          size: const Size(320, 2400),
        );
        expect(tester.takeException(), isNull);
        expect(
          find.text(
            lang == 'ar'
                ? _ar('store_pickup_status_ready')
                : _en('store_pickup_status_ready'),
          ),
          findsOneWidget,
        );
        expect(_text(tester, 'storeOrderPickupTotal'), '31.50 ₪');
      });
    }

    testWidgets('the list of orders uses the pickup words', (tester) async {
      _view(tester);
      final orders = _CustomerOrders([
        const StoreOrderItem(
          id: 'w',
          status: StoreOrderStatus.ready,
          description: 'a',
          storeName: 'x',
          isPickup: true,
          pickupStage: StorePickupStage.waitingCustomer,
        ),
        const StoreOrderItem(
          id: 'h',
          status: StoreOrderStatus.ready,
          description: 'b',
          storeName: 'x',
          isPickup: true,
          pickupStage: StorePickupStage.handedOver,
        ),
        const StoreOrderItem(
          id: 'n',
          status: StoreOrderStatus.cancelled,
          description: 'c',
          storeName: 'x',
          isPickup: true,
          cancelledBy: 'store',
          pickupStage: StorePickupStage.noShow,
        ),
        const StoreOrderItem(
          id: 'd',
          status: StoreOrderStatus.ready,
          description: 'd',
          storeName: 'x',
        ),
      ]);
      await tester.pumpWidget(
        _app(CustomerStoreOrdersScreen(token: 't', service: orders)),
      );
      await tester.pumpAndSettle();
      Finder badge(String id, String key) => find.descendant(
        of: find.byKey(Key('customerStoreOrder-$id')),
        matching: find.text(_ar(key)),
      );
      expect(badge('w', 'store_pickup_status_ready'), findsOneWidget);
      expect(badge('h', 'store_pickup_status_done'), findsOneWidget);
      expect(badge('n', 'store_pickup_status_no_show'), findsOneWidget);
      // A delivery keeps its own.
      expect(badge('d', 'store_order_status_ready'), findsOneWidget);
      expect(badge('d', 'store_pickup_status_ready'), findsNothing);
    });
  });

  group('the store\'s orders', () {
    testWidgets('a pickup says so on its card from the first step', (
      tester,
    ) async {
      final service = _StoreOrders({
        StoreOrderTab.newOrders: [
          _pickup('a', status: 'pending', stage: null, price: null, fee: 0),
          _delivery('d', status: 'pending'),
        ],
        StoreOrderTab.preparing: [
          _pickup('b', status: 'preparing', stage: null),
          _delivery('e'),
        ],
      });
      await _openOrders(tester, service, tab: StoreOrderTab.newOrders);
      final badge = find.byKey(const Key('storeOrderPickupBadge-a'));
      expect(badge, findsOneWidget);
      expect(
        find.descendant(of: badge, matching: find.text('الزبون جاي يستلم')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('storeOrderPickupBadge-d')), findsNothing);
      // No price yet: nothing to collect yet.
      expect(find.byKey(const Key('storeOrderPickupCollect-a')), findsNothing);

      await _openTab(tester, StoreOrderTab.preparing);
      expect(find.byKey(const Key('storeOrderPickupBadge-b')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickupBadge-e')), findsNothing);
      // What to collect is already said, each in its own way.
      expect(
        find.byKey(const Key('storeOrderPickupCollect-b')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('storeOrderInsurance-b')), findsNothing);
      expect(find.byKey(const Key('storeOrderPickupCollect-e')), findsNothing);
      expect(find.byKey(const Key('storeOrderInsurance-e')), findsOneWidget);
      // The closing buttons come only once it is ready.
      expect(find.byKey(const Key('storeOrderPickedUp-b')), findsNothing);
      expect(find.byKey(const Key('storeOrderNoShowGate-b')), findsNothing);
      await _close(tester);
    });

    testWidgets('«جاهز» of a pickup tells the customer, not the drivers', (
      tester,
    ) async {
      _clock(() => _readyAt);
      final service = _StoreOrders({
        StoreOrderTab.preparing: [
          _pickup('a', status: 'preparing', stage: null),
          _delivery('d'),
        ],
      });
      await _openOrders(tester, service, tab: StoreOrderTab.preparing);
      Finder label(String id, String text) => find.descendant(
        of: find.byKey(Key('storeOrderReady-$id')),
        matching: find.text(text),
      );
      expect(label('a', 'جاهز للاستلام'), findsOneWidget);
      expect(label('a', _ar('store_order_ready_button')), findsNothing);
      expect(label('d', _ar('store_order_ready_button')), findsOneWidget);
      expect(label('d', 'جاهز للاستلام'), findsNothing);

      // The delivery's question is the one it always had.
      await _press(tester, find.byKey(const Key('storeOrderReady-d')));
      expect(find.text(_ar('store_order_ready_title')), findsOneWidget);
      expect(find.text(_ar('store_order_ready_body')), findsOneWidget);
      expect(find.text(_ar('store_pickup_ready_title')), findsNothing);
      await _answer(tester, _dialogCancel);
      expect(service.calls, isEmpty);

      // The pickup's: the customer comes, no driver.
      await _press(tester, find.byKey(const Key('storeOrderReady-a')));
      expect(find.text('الطلب جاهز للاستلام؟'), findsOneWidget);
      expect(find.text(_ar('store_pickup_ready_body')), findsOneWidget);
      expect(find.textContaining('للسائقين'), findsNothing);
      expect(
        find.descendant(
          of: _dialogConfirm,
          matching: find.text('جاهز للاستلام'),
        ),
        findsOneWidget,
      );
      await _answer(tester, _dialogConfirm);
      expect(service.calls, ['ready:a']);
      expect(find.text('أُبلغ الزبون أن طلبه جاهز.'), findsOneWidget);
      expect(find.text(_ar('store_order_ready_done')), findsNothing);
      // It left this tab for «استلام من المحل».
      expect(find.byKey(const Key('storeOrder-a')), findsNothing);
      expect(find.text('استلام من المحل (1)'), findsOneWidget);
      await _close(tester);
    });

    testWidgets('the customer\'s number, with a call button', (tester) async {
      _clock(() => _readyAt.add(const Duration(minutes: 5)));
      final service = _StoreOrders({
        StoreOrderTab.preparing: [
          _pickup('b', status: 'preparing', stage: null, phone: '0599111222'),
          _delivery('e'),
        ],
        // The server sends no number: nothing is shown in its place.
        StoreOrderTab.pickup: [_pickup('a', phone: '0599111333'), _pickup('c')],
      });
      await _openOrders(tester, service, tab: StoreOrderTab.preparing);
      final card = find.byKey(const Key('storeOrderCustomer-b'));
      expect(card, findsOneWidget);
      expect(
        find.descendant(of: card, matching: find.text('سامي')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: card, matching: find.textContaining('0599111222')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: card, matching: find.text('اتصل بالزبون')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('storeOrderCustomer-e')), findsNothing);

      await _openTab(tester, StoreOrderTab.pickup);
      expect(find.byKey(const Key('storeOrderCustomer-a')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderCustomer-c')), findsNothing);
      await _close(tester);
    });

    testWidgets('the pickup tab: what to collect, no code and no driver', (
      tester,
    ) async {
      _clock(() => _readyAt.add(const Duration(minutes: 58)));
      final service = _StoreOrders({
        StoreOrderTab.pickup: [_pickup('a', debt: 5.5)],
      });
      await _openOrders(tester, service);
      expect(find.text('استلام من المحل (1)'), findsOneWidget);
      final card = find.byKey(const Key('storeOrder-a'));
      expect(card, findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickupBadge-a')), findsOneWidget);
      expect(
        find.descendant(of: card, matching: find.text('جاهز، بانتظار الزبون')),
        findsOneWidget,
      );
      // The goods price, then each thing the store collects on its own
      // line, and the total.
      expect(
        find.descendant(
          of: card,
          matching: find.text('${_ar('store_order_goods_price')}: 25.00 ₪'),
        ),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('storeOrderPickupCollect-a')),
        findsOneWidget,
      );
      expect(
        _text(tester, 'storeOrderPickupInsurance-a'),
        'تأمين الطلب: 1.00 ₪ (تدفعه للمنصة مع عمولتها)',
      );
      expect(
        _text(tester, 'storeOrderPickupDebt-a'),
        'دين تأمين على الزبون: 5.50 ₪ (تقبضه منه وتدفعه للمنصة)',
      );
      expect(
        _text(tester, 'storeOrderPickupTotal-a'),
        'المجموع الذي تقبضه من الزبون: 31.50 ₪',
      );
      // A delivery's note, code box and driver rows are not there.
      expect(find.byKey(const Key('storeOrderInsurance-a')), findsNothing);
      expect(find.byKey(const Key('storeOrderHandoverCode-a')), findsNothing);
      expect(find.byType(StoreHandoverCodeBox), findsNothing);
      expect(find.byType(StoreContactCard), findsNothing);
      expect(find.byKey(const Key('storeOrderTrackDriver-a')), findsNothing);
      // The chat stays open while the customer is awaited.
      final chat = find.byKey(const Key('storeOrderChat-a'));
      expect(chat, findsOneWidget);
      expect(tester.widget<StoreChatButton>(chat).open, isTrue);
      expect(
        find.descendant(
          of: chat,
          matching: find.textContaining('قراءة المحادثة'),
        ),
        findsNothing,
      );
      // «تم التسليم» now; «الزبون ما إجا» not before the hour.
      final done = find.byKey(const Key('storeOrderPickedUp-a'));
      expect(done, findsOneWidget);
      expect(tester.getSize(done).height, greaterThanOrEqualTo(48));
      expect(find.byKey(const Key('storeOrderNoShow')), findsNothing);
      expect(_text(tester, 'storeOrderNoShowWait'), endsWith(' 2:00'));
      await _close(tester);
    });

    testWidgets('a pickup with no insurance and no debt: only the total', (
      tester,
    ) async {
      _clock(() => _readyAt);
      final service = _StoreOrders({
        StoreOrderTab.pickup: [_pickup('a', fee: 0)],
      });
      await _openOrders(tester, service);
      expect(
        find.byKey(const Key('storeOrderPickupInsurance-a')),
        findsNothing,
      );
      expect(find.byKey(const Key('storeOrderPickupDebt-a')), findsNothing);
      expect(
        _text(tester, 'storeOrderPickupTotal-a'),
        'المجموع الذي تقبضه من الزبون: 25.00 ₪',
      );
      await _close(tester);
    });

    testWidgets('an empty pickup tab says what shows there', (tester) async {
      final service = _StoreOrders({});
      await _openOrders(tester, service);
      // No count beside the name when nothing waits.
      expect(
        find.descendant(
          of: find.byKey(const Key('storeOrdersTab-pickup')),
          matching: find.text('استلام من المحل'),
        ),
        findsOneWidget,
      );
      expect(find.text(_ar('store_pickup_tab_empty')), findsOneWidget);
      await _close(tester);
    });

    testWidgets('«تم التسليم»: asks with the amount, then closes the order', (
      tester,
    ) async {
      _clock(() => _readyAt);
      final service = _StoreOrders({
        StoreOrderTab.pickup: [_pickup('a', debt: 5.5), _pickup('b')],
      });
      await _openOrders(tester, service);
      expect(find.text('استلام من المحل (2)'), findsOneWidget);

      // No debt: the plain words. Not confirmed: nothing is sent.
      await _press(tester, find.byKey(const Key('storeOrderPickedUp-b')));
      expect(find.text('سلّمت الطلب للزبون؟'), findsOneWidget);
      expect(
        find.text(
          'تأكد أنك قبضت 26.00 ₪ من الزبون. لا يمكن التراجع بعد التأكيد.',
        ),
        findsOneWidget,
      );
      // Not a destructive question: the usual button.
      expect(tester.widget<ElevatedButton>(_dialogConfirm).style, isNull);
      await _answer(tester, _dialogCancel);
      expect(service.calls, isEmpty);
      expect(find.byKey(const Key('storeOrder-b')), findsOneWidget);

      // With a debt: the debt is named beside the total.
      await _press(tester, find.byKey(const Key('storeOrderPickedUp-a')));
      expect(
        find.text(
          'تأكد أنك قبضت 31.50 ₪ من الزبون، منها 5.50 ₪ دين تأمين يُسجَّل عليك للمنصة. لا يمكن التراجع بعد التأكيد.',
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(of: _dialogConfirm, matching: find.text('تم التسليم')),
        findsOneWidget,
      );
      final loads = service.loads;
      await _answer(tester, _dialogConfirm);
      expect(service.calls, ['pickedUp:a']);
      expect(find.text('تم تسليم الطلب.'), findsOneWidget);
      // The lists were loaded again: the order left this tab, the count
      // follows.
      expect(service.loads, greaterThan(loads));
      expect(find.byKey(const Key('storeOrder-a')), findsNothing);
      expect(find.byKey(const Key('storeOrder-b')), findsOneWidget);
      expect(find.text('استلام من المحل (1)'), findsOneWidget);

      // In «السابقة» it reads «سلّمته للزبون», with nothing left to press.
      await _openTab(tester, StoreOrderTab.past);
      final card = find.byKey(const Key('storeOrder-a'));
      expect(card, findsOneWidget);
      expect(
        find.descendant(of: card, matching: find.text('سلّمته للزبون')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('storeOrderPickupBadge-a')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickedUp-a')), findsNothing);
      expect(find.byKey(const Key('storeOrderNoShowGate-a')), findsNothing);
      // The chat closed with the hand-over.
      expect(find.byKey(const Key('storeOrderChat-a')), findsNothing);
      await _close(tester);
    });

    testWidgets(
      '«الزبون ما إجا» shows by itself an hour after ready, not before',
      (tester) async {
        var now = DateTime(2026, 12, 22, 10);
        _clock(() => now);
        final service = _StoreOrders({
          StoreOrderTab.pickup: [
            _pickup('a', allowedAt: now.add(const Duration(minutes: 2))),
          ],
        });
        await _openOrders(tester, service);
        final wait = find.byKey(const Key('storeOrderNoShowWait'));
        final button = find.byKey(const Key('storeOrderNoShow'));
        // Before the time: the line with what is left, and no button.
        expect(
          tester.widget<Text>(wait).data,
          'إن لم يأتِ الزبون، يظهر زر «الزبون ما إجا» بعد 2:00',
        );
        expect(button, findsNothing);

        now = now.add(const Duration(seconds: 61));
        await tester.pump(const Duration(seconds: 1));
        expect(tester.widget<Text>(wait).data, endsWith(' 0:59'));
        expect(button, findsNothing);

        // The time came: the button, without a refresh.
        now = now.add(const Duration(minutes: 1));
        await tester.pump(const Duration(seconds: 1));
        expect(button, findsOneWidget);
        expect(wait, findsNothing);
        expect(tester.getSize(button).height, greaterThanOrEqualTo(48));
        expect(
          find.descendant(of: button, matching: find.text('الزبون ما إجا')),
          findsOneWidget,
        );
        // The countdown stopped by itself.
        await tester.pump(const Duration(seconds: 5));
        expect(button, findsOneWidget);
        expect(service.calls, isEmpty);

        // A question first, in the colour of what cannot be undone.
        await _press(tester, button);
        expect(find.text('الزبون ما إجا؟'), findsOneWidget);
        expect(find.text(_ar('store_pickup_no_show_body')), findsOneWidget);
        final scheme = Theme.of(
          tester.element(find.byType(AlertDialog)),
        ).colorScheme;
        expect(
          tester
              .widget<ElevatedButton>(_dialogConfirm)
              .style
              ?.backgroundColor
              ?.resolve(const {}),
          scheme.error,
        );
        await _answer(tester, _dialogCancel);
        expect(service.calls, isEmpty);
        expect(find.byKey(const Key('storeOrder-a')), findsOneWidget);

        await _press(tester, button);
        await _answer(tester, _dialogConfirm);
        expect(service.calls, ['noShow:a']);
        expect(find.text('أُلغي الطلب وأُبلغ الزبون.'), findsOneWidget);
        expect(find.byKey(const Key('storeOrder-a')), findsNothing);

        // In «السابقة»: «الزبون ما إجا» (not «ألغيتَه») with the reason.
        await _openTab(tester, StoreOrderTab.past);
        final card = find.byKey(const Key('storeOrder-a'));
        expect(card, findsOneWidget);
        expect(
          find.descendant(of: card, matching: find.text('الزبون ما إجا')),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: card,
            matching: find.text(_ar('store_order_past_cancelled_store')),
          ),
          findsNothing,
        );
        expect(
          find.descendant(
            of: card,
            matching: find.textContaining('الزبون لم يحضر لاستلام الطلب'),
          ),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('storeOrderPickupBadge-a')),
          findsOneWidget,
        );
        expect(find.byKey(const Key('storeOrderNoShowGate-a')), findsNothing);
        await _close(tester);
      },
    );

    testWidgets(
      'a phone whose clock is behind: the button at the server\'s hour',
      (tester) async {
        // The server's time; the phone's clock is two hours behind it.
        var server = _allowedAt.subtract(const Duration(minutes: 2));
        _clock(() => server.subtract(const Duration(hours: 2)));
        final service = _StoreOrders({
          StoreOrderTab.pickup: [_pickup('a')],
        })..serverNow = () => server;
        await _openOrders(tester, service);
        final wait = find.byKey(const Key('storeOrderNoShowWait'));
        final button = find.byKey(const Key('storeOrderNoShow'));
        // What is left of the server's hour, not the phone's 2:02:00.
        expect(tester.widget<Text>(wait).data, endsWith(' 2:00'));
        expect(button, findsNothing);

        // The server's hour came (the phone still says an hour and more).
        server = _allowedAt.add(const Duration(seconds: 1));
        await tester.pump(const Duration(seconds: 1));
        expect(button, findsOneWidget);
        expect(wait, findsNothing);
        await _press(tester, button);
        await _answer(tester, _dialogConfirm);
        expect(service.calls, ['noShow:a']);
        expect(find.text('أُلغي الطلب وأُبلغ الزبون.'), findsOneWidget);
        await _close(tester);
      },
    );

    testWidgets(
      'a phone whose clock is ahead: no button before the server\'s hour',
      (tester) async {
        // 20 minutes after ready by the server; the phone is 80 minutes
        // ahead of it, so by itself it would show the button already.
        var server = _allowedAt.subtract(const Duration(minutes: 40));
        _clock(() => server.add(const Duration(minutes: 80)));
        final service = _StoreOrders({
          StoreOrderTab.pickup: [_pickup('a')],
        })..serverNow = () => server;
        await _openOrders(tester, service);
        final wait = find.byKey(const Key('storeOrderNoShowWait'));
        final button = find.byKey(const Key('storeOrderNoShow'));
        expect(tester.widget<Text>(wait).data, endsWith(' 40:00'));
        expect(button, findsNothing);
        // «تم التسليم» does not wait for it.
        expect(find.byKey(const Key('storeOrderPickedUp-a')), findsOneWidget);

        server = _allowedAt;
        await tester.pump(const Duration(seconds: 1));
        expect(button, findsOneWidget);
        expect(service.calls, isEmpty);
        await _close(tester);
      },
    );

    testWidgets(
      'too early by the server, and it says its time: back to counting',
      (tester) async {
        // The lists say no time, and the phone's clock runs ahead: the
        // button shows before the server's hour.
        final phone = _allowedAt.add(const Duration(minutes: 1));
        _clock(() => phone);
        final service =
            _StoreOrders({
                StoreOrderTab.pickup: [_pickup('a')],
              })
              ..noShowError = StoreRequestException(
                'يمكنك الضغط على «الزبون ما إجا» بعد ساعة من جاهزية الطلب.',
                code: 'PICKUP_NO_SHOW_TOO_EARLY',
                allowedAt: _allowedAt,
                serverNow: _allowedAt.subtract(const Duration(minutes: 3)),
              );
        await _openOrders(tester, service);
        final button = find.byKey(const Key('storeOrderNoShow'));
        await _press(tester, button);
        await _answer(tester, _dialogConfirm);
        expect(service.calls, ['noShow:a']);
        expect(
          find.text(
            'يمكنك الضغط على «الزبون ما إجا» بعد ساعة من جاهزية الطلب.',
          ),
          findsOneWidget,
        );
        // The card is back to the wait, with what is left by the server.
        expect(button, findsNothing);
        expect(
          tester
              .widget<Text>(find.byKey(const Key('storeOrderNoShowWait')))
              .data,
          endsWith(' 3:00'),
        );
        expect(find.byKey(const Key('storeOrder-a')), findsOneWidget);
        expect(
          tester
              .widget<ElevatedButton>(
                find.byKey(const Key('storeOrderPickedUp-a')),
              )
              .onPressed,
          isNotNull,
        );
        await _close(tester);
      },
    );

    testWidgets('no time from the server: «الزبون ما إجا» never shows', (
      tester,
    ) async {
      var now = DateTime(2026, 12, 22, 10);
      _clock(() => now);
      final service = _StoreOrders({
        StoreOrderTab.pickup: [_pickup('a', noAllowedAt: true)],
      });
      await _openOrders(tester, service);
      final wait = find.byKey(const Key('storeOrderNoShowWait'));
      // The line without a time.
      expect(
        tester.widget<Text>(wait).data,
        'إن لم يأتِ الزبون، يظهر زر «الزبون ما إجا» بعد',
      );
      expect(find.byKey(const Key('storeOrderNoShow')), findsNothing);
      now = now.add(const Duration(days: 3));
      await tester.pump(const Duration(seconds: 5));
      expect(find.byKey(const Key('storeOrderNoShow')), findsNothing);
      expect(wait, findsOneWidget);
      // «تم التسليم» does not depend on it.
      expect(find.byKey(const Key('storeOrderPickedUp-a')), findsOneWidget);
      await _close(tester);
    });

    testWidgets('too early by the server: its words, the order stays', (
      tester,
    ) async {
      // The phone's clock runs ahead of the server's.
      _clock(() => _allowedAt.add(const Duration(minutes: 1)));
      final service =
          _StoreOrders({
              StoreOrderTab.pickup: [_pickup('a')],
            })
            ..noShowError = StoreRequestException(
              'يمكنك الضغط على «الزبون ما إجا» بعد ساعة من جاهزية الطلب.',
              code: 'PICKUP_NO_SHOW_TOO_EARLY',
              allowedAt: _allowedAt.add(const Duration(minutes: 3)),
            );
      await _openOrders(tester, service);
      await _press(tester, find.byKey(const Key('storeOrderNoShow')));
      await _answer(tester, _dialogConfirm);
      expect(service.calls, ['noShow:a']);
      expect(
        find.text('يمكنك الضغط على «الزبون ما إجا» بعد ساعة من جاهزية الطلب.'),
        findsOneWidget,
      );
      expect(find.text(_ar('store_pickup_no_show_toast')), findsNothing);
      // Nothing changed, and the card is not left busy.
      expect(find.byKey(const Key('storeOrder-a')), findsOneWidget);
      expect(find.text('استلام من المحل (1)'), findsOneWidget);
      expect(
        tester
            .widget<ElevatedButton>(
              find.byKey(const Key('storeOrderPickedUp-a')),
            )
            .onPressed,
        isNotNull,
      );
      await _close(tester);
    });

    testWidgets('«السابقة»: a pickup the team cancelled keeps its words', (
      tester,
    ) async {
      final service = _StoreOrders({
        StoreOrderTab.past: [
          _pickup(
            'c',
            status: 'cancelled',
            stage: null,
            cancelledBy: 'admin',
            reason: 'طلب الزبون',
          ),
          _pickup('h', stage: 'handed_over'),
          _pickup(
            'n',
            status: 'cancelled',
            stage: 'no_show',
            cancelledBy: 'store',
            reason: 'الزبون لم يحضر لاستلام الطلب',
          ),
        ],
      });
      await _openOrders(tester, service, tab: StoreOrderTab.past);
      Finder on(String id, String text) => find.descendant(
        of: find.byKey(Key('storeOrder-$id')),
        matching: find.textContaining(text),
      );
      expect(on('c', _ar('store_order_past_cancelled_admin')), findsOneWidget);
      expect(on('c', 'الزبون ما إجا'), findsNothing);
      expect(on('c', 'طلب الزبون'), findsOneWidget);
      expect(on('h', 'سلّمته للزبون'), findsOneWidget);
      expect(on('h', 'جاهز، بانتظار الزبون'), findsNothing);
      expect(on('n', 'الزبون ما إجا'), findsOneWidget);
      expect(on('n', 'الزبون لم يحضر لاستلام الطلب'), findsOneWidget);
      // Closed orders have nothing to press and no open chat.
      for (final id in const ['c', 'h', 'n']) {
        expect(find.byKey(Key('storeOrderPickedUp-$id')), findsNothing);
        expect(find.byKey(Key('storeOrderNoShowGate-$id')), findsNothing);
        expect(find.byKey(Key('storeOrderChat-$id')), findsNothing);
      }
      await _close(tester);
    });

    testWidgets('«السابقة»: a pickup that was not sold asks for no money', (
      tester,
    ) async {
      final service = _StoreOrders({
        StoreOrderTab.past: [
          _pickup(
            'n',
            status: 'cancelled',
            stage: 'no_show',
            cancelledBy: 'store',
            reason: 'الزبون لم يحضر لاستلام الطلب',
            debt: 5.5,
          ),
          _pickup(
            'c',
            status: 'cancelled',
            stage: null,
            cancelledBy: 'admin',
            reason: 'طلب الزبون',
            debt: 5.5,
          ),
          _pickup('x', status: 'expired', stage: null, debt: 5.5),
          _pickup('h', stage: 'handed_over', debt: 5.5),
        ],
      });
      await _openOrders(tester, service, tab: StoreOrderTab.past);
      for (final id in const ['n', 'c', 'x']) {
        // Nothing was collected and nothing is owed: no line says to
        // collect or to pay the platform.
        expect(find.byKey(Key('storeOrderPickupCollect-$id')), findsNothing);
        expect(find.byKey(Key('storeOrderPickupInsurance-$id')), findsNothing);
        expect(find.byKey(Key('storeOrderPickupDebt-$id')), findsNothing);
        expect(find.byKey(Key('storeOrderPickupTotal-$id')), findsNothing);
        // Nor a delivery's insurance note in their place.
        expect(find.byKey(Key('storeOrderInsurance-$id')), findsNothing);
        final card = find.byKey(Key('storeOrder-$id'));
        expect(
          find.descendant(of: card, matching: find.textContaining('تقبض')),
          findsNothing,
        );
        expect(
          find.descendant(of: card, matching: find.textContaining('للمنصة')),
          findsNothing,
        );
        // The goods price it wrote stays on the card.
        expect(
          find.descendant(
            of: card,
            matching: find.text('${_ar('store_order_goods_price')}: 25.00 ₪'),
          ),
          findsOneWidget,
        );
      }
      // Handed over: what it collected stays, line by line.
      expect(
        _text(tester, 'storeOrderPickupInsurance-h'),
        'تأمين الطلب: 1.00 ₪ (تدفعه للمنصة مع عمولتها)',
      );
      expect(
        _text(tester, 'storeOrderPickupDebt-h'),
        'دين تأمين على الزبون: 5.50 ₪ (تقبضه منه وتدفعه للمنصة)',
      );
      expect(
        _text(tester, 'storeOrderPickupTotal-h'),
        'المجموع الذي تقبضه من الزبون: 31.50 ₪',
      );
      await _close(tester);
    });

    testWidgets('the price window of a written pickup: the customer pays', (
      tester,
    ) async {
      final service = _StoreOrders({
        StoreOrderTab.newOrders: [
          _pickup('a', status: 'pending', stage: null, price: null, fee: 0),
          _delivery('d', status: 'pending'),
        ],
      });
      await _openOrders(tester, service, tab: StoreOrderTab.newOrders);
      final dialog = find.byType(AlertDialog);
      await _press(tester, find.byKey(const Key('storeOrderPrice-a')));
      expect(
        _text(tester, 'storeOrderPriceNote'),
        'يراه الزبون قبل أن يوافق، ويدفعه لك الزبون عند استلام طلبه من محلك.',
      );
      expect(
        find.descendant(of: dialog, matching: find.textContaining('السائق')),
        findsNothing,
      );
      expect(_en('store_pickup_price_note'), isNot(contains('driver')));
      await tester.tap(
        find.descendant(of: dialog, matching: find.text(_ar('cancel'))),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(dialog, findsNothing);

      // A delivery: the driver pays the store, as it said.
      await _press(tester, find.byKey(const Key('storeOrderPrice-d')));
      expect(
        _text(tester, 'storeOrderPriceNote'),
        _ar('store_order_price_note'),
      );
      expect(_ar('store_order_price_note'), contains('السائق'));
      await tester.tap(
        find.descendant(of: dialog, matching: find.text(_ar('cancel'))),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(service.calls, isEmpty);
      await _close(tester);
    });

    testWidgets('a new price waiting on a pickup names the pickup\'s button', (
      tester,
    ) async {
      const change = {'goodsPrice': 30, 'note': '', 'expiresAt': null};
      final service = _StoreOrders({
        StoreOrderTab.preparing: [
          _pickup('b', status: 'preparing', stage: null, priceChange: change),
          _delivery('e', priceChange: change),
        ],
      });
      await _openOrders(tester, service, tab: StoreOrderTab.preparing);
      Finder box(String id, String text) => find.descendant(
        of: find.byKey(Key('storeOrderPriceChangePending-$id')),
        matching: find.text(text),
      );
      // The button the card shows is the one the box names.
      expect(
        find.descendant(
          of: find.byKey(const Key('storeOrderReady-b')),
          matching: find.text('جاهز للاستلام'),
        ),
        findsOneWidget,
      );
      expect(
        box('b', 'لا يمكن «جاهز للاستلام» حتى يرد الزبون أو تنتهي المهلة.'),
        findsOneWidget,
      );
      expect(box('b', _ar('store_price_change_waiting_body')), findsNothing);
      // A delivery: «جاهز للتسليم», as it was.
      expect(
        box('e', 'لا يمكن «جاهز للتسليم» حتى يرد الزبون أو تنتهي المهلة.'),
        findsOneWidget,
      );
      await _close(tester);
    });

    for (final (id, name, said) in const [
      (
        'b',
        'a pickup',
        'أُرسل السعر الجديد للزبون. انتظر موافقته قبل «جاهز للاستلام».',
      ),
      (
        'e',
        'a delivery',
        'أُرسل السعر الجديد للزبون. انتظر موافقته قبل «جاهز للتسليم».',
      ),
    ]) {
      testWidgets('a new price sent while preparing $name: its button', (
        tester,
      ) async {
        final service = _StoreOrders({
          StoreOrderTab.preparing: [
            _pickup('b', status: 'preparing', stage: null),
            _delivery('e'),
          ],
        });
        await _openOrders(tester, service, tab: StoreOrderTab.preparing);
        await _press(tester, find.byKey(Key('storeOrderChangePrice-$id')));
        await tester.enterText(find.byKey(const Key('priceChangeField')), '30');
        await _answer(tester, find.byKey(const Key('priceChangeSend')));
        expect(service.calls, ['changePrice:$id:30.0']);
        expect(find.text(said), findsOneWidget);
        await _close(tester);
      });
    }

    testWidgets('a ready delivery is as it was: its step and its code', (
      tester,
    ) async {
      _clock(() => _allowedAt.add(const Duration(hours: 1)));
      final service = _StoreOrders({
        StoreOrderTab.withDriver: [
          _delivery('d', status: 'ready', stage: 'driver_on_way', code: '4821'),
        ],
      });
      await _openOrders(tester, service, tab: StoreOrderTab.withDriver);
      final card = find.byKey(const Key('storeOrder-d'));
      expect(card, findsOneWidget);
      expect(
        find.descendant(
          of: card,
          matching: find.text(_ar('store_delivery_driver_on_way')),
        ),
        findsOneWidget,
      );
      final code = find.byKey(const Key('storeOrderHandoverCode-d'));
      expect(code, findsOneWidget);
      expect(tester.widget<StoreHandoverCodeBox>(code).code, '4821');
      expect(find.byKey(const Key('storeOrderInsurance-d')), findsOneWidget);
      // Nothing of a pickup.
      expect(find.byKey(const Key('storeOrderPickupBadge-d')), findsNothing);
      expect(find.byKey(const Key('storeOrderPickupCollect-d')), findsNothing);
      expect(find.byKey(const Key('storeOrderPickedUp-d')), findsNothing);
      expect(find.byKey(const Key('storeOrderNoShowGate-d')), findsNothing);
      expect(find.byKey(const Key('storeOrderNoShow')), findsNothing);
      expect(find.text(_ar('store_pickup_stage_waiting')), findsNothing);
      // Its chat ended at ready, as before.
      expect(find.byKey(const Key('storeOrderChat-d')), findsNothing);
      await _close(tester);
    });

    for (final (name, theme, lang) in [
      ('ar day', AppTheme.light, 'ar'),
      ('ar dark', AppTheme.dark, 'ar'),
      ('en day', AppTheme.light, 'en'),
      ('en dark', AppTheme.dark, 'en'),
    ]) {
      testWidgets('a narrow phone, nothing overflows: $name', (tester) async {
        _clock(() => _allowedAt.add(const Duration(minutes: 1)));
        final service = _StoreOrders({
          StoreOrderTab.pickup: [_pickup('a', debt: 5.5)],
        });
        await _openOrders(
          tester,
          service,
          theme: theme,
          lang: lang,
          size: const Size(320, 1600),
        );
        expect(tester.takeException(), isNull);
        expect(find.byKey(const Key('storeOrderNoShow')), findsOneWidget);
        expect(find.byKey(const Key('storeOrderPickedUp-a')), findsOneWidget);
        expect(
          _text(tester, 'storeOrderPickupTotal-a'),
          lang == 'ar'
              ? 'المجموع الذي تقبضه من الزبون: 31.50 ₪'
              : 'Total to collect from the customer: 31.50 ₪',
        );
        // The fifth tab is reached on a narrow phone too.
        await _openTab(tester, StoreOrderTab.past);
        expect(tester.takeException(), isNull);
        expect(find.byKey(const Key('storeOrder-a')), findsNothing);
        await _openTab(tester, StoreOrderTab.pickup);
        expect(find.byKey(const Key('storeOrder-a')), findsOneWidget);
        expect(tester.takeException(), isNull);
        await _close(tester);
      });
    }
  });

  group('«الزبون ما إجا» itself', () {
    Widget host(Widget child) => _app(
      Scaffold(
        body: Padding(padding: const EdgeInsets.all(16), child: child),
      ),
    );

    testWidgets('a time that comes later starts the countdown; busy is off', (
      tester,
    ) async {
      var now = DateTime(2026, 12, 22, 10);
      _clock(() => now);
      DateTime? allowedAt;
      VoidCallback? onPressed = () {};
      late StateSetter rebuild;
      await tester.pumpWidget(
        host(
          StatefulBuilder(
            builder: (context, setState) {
              rebuild = setState;
              return StorePickupNoShowGate(
                allowedAt: allowedAt,
                onPressed: onPressed,
              );
            },
          ),
        ),
      );
      final wait = find.byKey(const Key('storeOrderNoShowWait'));
      final button = find.byKey(const Key('storeOrderNoShow'));
      expect(tester.widget<Text>(wait).data, _ar('store_pickup_no_show_wait'));
      expect(button, findsNothing);

      // The server's time arrives with a reload: the gate starts counting.
      rebuild(() => allowedAt = now.add(const Duration(seconds: 2)));
      await tester.pump();
      expect(tester.widget<Text>(wait).data, endsWith(' 0:02'));
      now = now.add(const Duration(seconds: 2));
      await tester.pump(const Duration(seconds: 1));
      expect(button, findsOneWidget);

      // While the card is busy the button is there but off.
      rebuild(() => onPressed = null);
      await tester.pump();
      expect(tester.widget<OutlinedButton>(button).onPressed, isNull);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
      'the hour is the server\'s, however the phone\'s clock is set',
      (tester) async {
        // The phone says 10:00; the server's clock is two hours ahead of it.
        final now = DateTime(2026, 12, 22, 10);
        _clock(() => now);
        final allowedAt = DateTime(2026, 12, 22, 12, 1, 30);
        var ahead = StorePickupNoShowGate.serverAheadOf(
          DateTime(2026, 12, 22, 12),
        );
        expect(ahead, const Duration(hours: 2));
        late StateSetter rebuild;
        await tester.pumpWidget(
          host(
            StatefulBuilder(
              builder: (context, setState) {
                rebuild = setState;
                return StorePickupNoShowGate(
                  allowedAt: allowedAt,
                  serverAhead: ahead,
                  onPressed: () {},
                );
              },
            ),
          ),
        );
        final wait = find.byKey(const Key('storeOrderNoShowWait'));
        final button = find.byKey(const Key('storeOrderNoShow'));
        // A minute and a half of the server's hour, not the phone's 2:01:30.
        expect(tester.widget<Text>(wait).data, endsWith(' 1:30'));
        expect(button, findsNothing);

        // A later answer of the server: its hour has come.
        rebuild(
          () => ahead = StorePickupNoShowGate.serverAheadOf(
            DateTime(2026, 12, 22, 12, 1, 30),
          ),
        );
        await tester.pump();
        expect(button, findsOneWidget);
        expect(wait, findsNothing);

        // And a phone ahead of the server: back to the wait.
        rebuild(
          () => ahead = StorePickupNoShowGate.serverAheadOf(
            DateTime(2026, 12, 22, 9, 0),
          ),
        );
        await tester.pump();
        expect(button, findsNothing);
        expect(tester.widget<Text>(wait).data, endsWith(' 181:30'));
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('already past when the card opens: the button at once', (
      tester,
    ) async {
      final now = DateTime(2026, 12, 22, 12);
      _clock(() => now);
      var pressed = 0;
      await tester.pumpWidget(
        host(
          StorePickupNoShowGate(
            allowedAt: now.subtract(const Duration(minutes: 1)),
            onPressed: () => pressed++,
          ),
        ),
      );
      final button = find.byKey(const Key('storeOrderNoShow'));
      expect(button, findsOneWidget);
      expect(find.byKey(const Key('storeOrderNoShowWait')), findsNothing);
      await tester.tap(button);
      expect(pressed, 1);
      // No countdown was started: the test ends with no timer left.
    });
  });

  group('the store\'s home and account', () {
    testWidgets('home: the row only with waiting pickups; opens their tab', (
      tester,
    ) async {
      _view(tester, const Size(800, 2200));
      _clock(() => _readyAt);
      final service = _StoreOrders({});
      Widget home() => _app(
        StoreHomeScreen(
          live: false,
          orderService: service,
          user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
          token: 't',
          service: _Billing(),
        ),
      );
      await tester.pumpWidget(home());
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeNewOrdersRow')), findsOneWidget);
      expect(find.byKey(const Key('storePickupOrdersRow')), findsNothing);
      expect(find.textContaining('بانتظار الزبون ليستلم'), findsNothing);

      service.orders[StoreOrderTab.pickup] = [_pickup('a'), _pickup('b')];
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(home());
      await tester.pumpAndSettle();
      final row = find.byKey(const Key('storePickupOrdersRow'));
      expect(row, findsOneWidget);
      expect(
        find.descendant(
          of: row,
          matching: find.text('بانتظار الزبون ليستلم: 2'),
        ),
        findsOneWidget,
      );
      expect(tester.getSize(row).height, greaterThanOrEqualTo(48));
      // The three tiles are as before.
      expect(find.byKey(const Key('storeNewOrdersRow')), findsOneWidget);
      expect(find.byKey(const Key('storePreparingOrdersRow')), findsOneWidget);
      expect(find.byKey(const Key('storeWithDriverOrdersRow')), findsOneWidget);

      await tester.ensureVisible(row);
      await tester.pumpAndSettle();
      await tester.tap(row);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));
      await tester.pump();
      // The orders, on «استلام من المحل».
      expect(find.byType(StoreOrdersScreen), findsOneWidget);
      expect(
        tester
            .widget<StoreOrdersScreen>(find.byType(StoreOrdersScreen))
            .initialTab,
        StoreOrderTab.pickup,
      );
      expect(find.byKey(const Key('storeOrderPickedUp-a')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPickedUp-b')), findsOneWidget);
      await _close(tester);
    });

    testWidgets('account: the insurance and the collected debt are named', (
      tester,
    ) async {
      _view(tester, const Size(800, 2200));
      await tester.pumpWidget(
        _app(StoreBillingScreen(token: 't', service: _Billing())),
      );
      await tester.pumpAndSettle();
      expect(find.text('تأمين طلب #01234567'), findsOneWidget);
      expect(
        find.text('دين تأمين على زبون قبضته للمنصة، طلب #89abcdef'),
        findsOneWidget,
      );
      // The commission line is as it was.
      expect(find.textContaining('عمولة طلب #01234567'), findsOneWidget);
      // Only the real payment is «دفعة».
      expect(find.text(_ar('store_billing_kind_payment')), findsOneWidget);
    });
  });

  group('the chat with the store', () {
    // Opened with the order's id only, as a notice and the store's page
    // open it: the chat itself says it is a pickup.
    Future<void> open(WidgetTester tester, _Chat chat) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        _app(
          OrderChatScreen(token: 't', orderId: 'p', store: true, service: chat),
        ),
      );
      await tester.pumpAndSettle();
    }

    String note(WidgetTester tester) => tester
        .widget<Text>(
          find.descendant(
            of: find.byKey(const Key('orderChatNote')),
            matching: find.byType(Text),
          ),
        )
        .data!;

    testWidgets('a pickup: it ends at the hand-over, and says so', (
      tester,
    ) async {
      await open(tester, _Chat(fulfillment: 'pickup'));
      expect(
        note(tester),
        'ما تتفقان عليه في المحادثة لا يغيّر السعر الذي كتبه المتجر. تنتهي المحادثة عند تسليم الطلب.',
      );
      await open(tester, _Chat(open: false, fulfillment: 'pickup'));
      expect(note(tester), _ar('store_pickup_chat_closed'));
    });

    testWidgets('an empty chat says until when the customer may write', (
      tester,
    ) async {
      // A pickup's chat stays open after «جاهز», until the hand-over.
      await open(tester, _Chat(fulfillment: 'pickup'));
      expect(
        find.text('يمكنك مراسلة المتجر هنا بخصوص طلبك حتى تستلمه.'),
        findsOneWidget,
      );
      expect(find.text(_ar('store_chat_empty_customer')), findsNothing);
      // A delivery, or an older server: until it is ready, as it said.
      await open(tester, _Chat());
      expect(find.text(_ar('store_chat_empty_customer')), findsOneWidget);
      await open(tester, _Chat(fulfillment: 'delivery'));
      expect(find.text(_ar('store_chat_empty_customer')), findsOneWidget);
      expect(_ar('store_chat_empty_customer'), contains('حتى يصبح جاهزاً'));
    });

    testWidgets('a delivery, or an older server: the notes they had', (
      tester,
    ) async {
      // No field at all (an older server).
      await open(tester, _Chat());
      expect(note(tester), _ar('store_chat_price_note'));
      await open(tester, _Chat(open: false));
      expect(note(tester), _ar('store_chat_closed'));
      // A delivery, said by name.
      await open(tester, _Chat(fulfillment: 'delivery'));
      expect(note(tester), _ar('store_chat_price_note'));
      await open(tester, _Chat(open: false, fulfillment: 'delivery'));
      expect(note(tester), _ar('store_chat_closed'));
    });
  });
}

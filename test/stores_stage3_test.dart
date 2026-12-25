// The stores, stage 3 (docs/stores/requirements.md, "Flow of a store
// order"): the customer writes an order to an open store, the store accepts
// it with the goods price or refuses it, the customer agrees or cancels
// before agreeing, the store prepares it and presses "جاهز للتسليم"; a new
// order reaches the store live with the new-order sound.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/shop_sections_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/screens/store_order_form_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/new_order_sound.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';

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
      {
        'name': 'Nablus',
        'native': 'نابلس',
        'cities': [
          {'name': 'Huwara', 'native': 'حوارة'},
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

const _store = ShopStore(
  id: 's1',
  name: 'مطعم الزيتون',
  sectionName: 'مطاعم',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  open: true,
);

StoreOrderItem _order(
  String id,
  StoreOrderStatus status, {
  double? price,
  String? orderId,
  String reason = '',
}) => StoreOrderItem(
  id: id,
  status: status,
  description: 'شاورما عدد 2',
  location: 'البيرة، قرب الدوار',
  goodsPrice: price,
  orderId: orderId,
  refuseReason: reason,
  storeName: 'مطعم الزيتون',
  customerName: 'أحمد',
  customerArea: 'Al-Bireh',
);

/// Keeps the orders in memory and records what the screens asked for.
class _FakeOrders extends StoreOrderService {
  _FakeOrders(List<StoreOrderItem> orders)
    : _orders = {for (final o in orders) o.id: o};

  final Map<String, StoreOrderItem> _orders;
  final List<String> calls = [];
  double? agreedSeenPrice;
  Map<String, String>? placed;

  /// The account has no area yet: the server asks for it.
  bool requirePlace = false;

  /// The answer the next change gets instead of succeeding.
  StoreRequestException? failNext;

  StoreOrderItem _set(
    String id,
    StoreOrderStatus status, {
    double? price,
    String reason = '',
    String? orderId,
  }) {
    final old = _orders[id]!;
    return _orders[id] = _order(
      id,
      status,
      price: price ?? old.goodsPrice,
      reason: reason,
      orderId: orderId ?? old.orderId,
    );
  }

  void _maybeFail() {
    final fail = failNext;
    if (fail != null) {
      failNext = null;
      throw fail;
    }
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
    calls.add('place');
    _maybeFail();
    if (requirePlace && (governorate == null || area == null)) {
      throw const StoreRequestException(
        'اختر المحافظة والمدينة أو القرية.',
        code: 'LOCATION_REQUIRED_PLACE',
      );
    }
    placed = {
      'storeId': storeId,
      'description': description,
      'phone': phone,
      'location': location,
      'requestId': requestId ?? '',
      'governorate': ?governorate,
      'area': ?area,
    };
    return _orders['new'] = _order('new', StoreOrderStatus.pending);
  }

  @override
  Future<StoreOrderItem> one(String token, String id) async => _orders[id]!;

  @override
  Future<List<StoreOrderItem>> mine(String token) async =>
      _orders.values.toList();

  @override
  Future<StoreOrderItem> agree(
    String token,
    String id, {
    double? seenPrice,
  }) async {
    calls.add('agree $id');
    agreedSeenPrice = seenPrice;
    _maybeFail();
    return _set(id, StoreOrderStatus.preparing);
  }

  @override
  Future<StoreOrderItem> cancel(String token, String id) async {
    calls.add('cancel $id');
    _maybeFail();
    return _set(id, StoreOrderStatus.cancelled);
  }

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async {
    final all = _orders.values;
    bool onTab(StoreOrderItem o) => switch (tab) {
      StoreOrderTab.newOrders =>
        o.status == StoreOrderStatus.pending ||
            o.status == StoreOrderStatus.priced,
      StoreOrderTab.preparing => o.status == StoreOrderStatus.preparing,
      StoreOrderTab.withDriver => false,
      StoreOrderTab.pickup => false,
      StoreOrderTab.ownDelivery => false,
      StoreOrderTab.past => !o.isActive,
    };
    int count(StoreOrderStatus s) => all.where((o) => o.status == s).length;
    return StoreOrderList(
      orders: all.where(onTab).toList(),
      pending: count(StoreOrderStatus.pending),
      priced: count(StoreOrderStatus.priced),
      preparing: count(StoreOrderStatus.preparing),
    );
  }

  /// The preparation time sent with the last price.
  int? lastPrep;

  @override
  Future<StoreOrderItem> price(
    String token,
    String id,
    double goodsPrice, {
    int? prepMinutes,
    double? storeDeliveryFee,
  }) async {
    calls.add('price $id $goodsPrice');
    lastPrep = prepMinutes;
    _maybeFail();
    return _set(id, StoreOrderStatus.priced, price: goodsPrice);
  }

  @override
  Future<StoreOrderItem> refuse(
    String token,
    String id, {
    String reason = '',
  }) async {
    calls.add('refuse $id $reason');
    _maybeFail();
    return _set(id, StoreOrderStatus.refused, reason: reason);
  }

  @override
  Future<StoreOrderItem> ready(String token, String id) async {
    calls.add('ready $id');
    _maybeFail();
    return _set(id, StoreOrderStatus.ready, orderId: 'o-$id');
  }
}

class _FakeStoreService extends StoreService {
  @override
  Future<StoreProfile> me(String token) async => const StoreProfile(
    id: 's1',
    name: 'مطعم الزيتون',
    sectionName: 'مطاعم',
    description: '',
    phone: '0599123456',
    governorate: 'Ramallah',
    area: 'Al-Bireh',
    lat: 31.9,
    lng: 35.2,
    ownerName: 'محمد أحمد',
  );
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

Future<void> _confirm(WidgetTester tester) async {
  // The question's own button ("تأكيد", or "جاهز للتسليم").
  await tester.tap(
    find.descendant(
      of: find.byType(AlertDialog),
      matching: find.byType(ElevatedButton),
    ),
  );
  await tester.pumpAndSettle();
}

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
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  group('the customer', () {
    testWidgets('writes an order; it is sent once and then followed', (
      tester,
    ) async {
      final service = _FakeOrders(const []);
      await tester.pumpWidget(
        _app(
          StoreOrderFormScreen(
            token: 't',
            store: _store,
            phone: '0599111222',
            service: service,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Nothing written: nothing sent.
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();
      expect(service.calls, isEmpty);
      // The message names what is missing, by the names over the fields.
      final message = find.descendant(
        of: find.byType(SnackBar),
        matching: find.textContaining('راجع هذه الحقول'),
      );
      expect(message, findsOneWidget);
      final text = tester.widget<Text>(message).data!;
      expect(text, contains('ماذا تريد من المتجر'));
      expect(text, contains('موقع التوصيل'));
      // The number was given: it is not listed.
      expect(text, isNot(contains('رقم')));

      await tester.enterText(
        find.byKey(const Key('storeOrderDescription')),
        'شاورما عدد 2',
      );
      await tester.enterText(
        find.byKey(const Key('storeOrderLocation')),
        'البيرة، قرب الدوار',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();

      expect(service.calls, ['place']);
      expect(service.placed!['storeId'], 's1');
      expect(service.placed!['phone'], '0599111222');
      expect(service.placed!['description'], 'شاورما عدد 2');
      expect(service.placed!['requestId'], isNotEmpty);
      // The order's page, waiting for the store's price.
      expect(find.byType(StoreOrderScreen), findsOneWidget);
      expect(find.byKey(const Key('storeOrderCancel')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderAgree')), findsNothing);
    });

    testWidgets(
      'an account with no area is asked for it once, starting from the store governorate',
      (tester) async {
        LocationCatalog.clearCache();
        MobileApiClient.testAdapter = _Places();
        addTearDown(() {
          MobileApiClient.testAdapter = null;
          LocationCatalog.clearCache();
        });
        final service = _FakeOrders(const [])..requirePlace = true;
        await tester.pumpWidget(
          _app(
            StoreOrderFormScreen(
              token: 't',
              store: _store,
              phone: '0599111222',
              service: service,
            ),
          ),
        );
        await tester.pumpAndSettle();
        // Not asked before the server says it is needed.
        expect(find.byKey(const Key('storeOrderGovernorate')), findsNothing);

        await tester.enterText(
          find.byKey(const Key('storeOrderDescription')),
          'شاورما عدد 2',
        );
        await tester.enterText(
          find.byKey(const Key('storeOrderLocation')),
          'البيرة، قرب الدوار',
        );
        await _reveal(tester, find.byKey(const Key('storeOrderSend')));
        await tester.tap(find.byKey(const Key('storeOrderSend')));
        await tester.pumpAndSettle();
        expect(service.placed, isNull);
        expect(find.byKey(const Key('storeOrderGovernorate')), findsOneWidget);
        expect(find.byType(StoreOrderFormScreen), findsOneWidget);
        // The store's governorate to start with.
        final field = tester.widget<DropdownButtonFormField<String>>(
          find.byKey(const Key('storeOrderGovernorate')),
        );
        expect(field.initialValue, 'Ramallah');

        // The city is still needed.
        await _reveal(tester, find.byKey(const Key('storeOrderSend')));
        await tester.tap(find.byKey(const Key('storeOrderSend')));
        await tester.pumpAndSettle();
        expect(service.placed, isNull);

        await tester.tap(find.byType(AreaPickerField));
        await tester.pumpAndSettle();
        await tester.tap(find.text('البيرة').last);
        await tester.pumpAndSettle();
        await _reveal(tester, find.byKey(const Key('storeOrderSend')));
        await tester.tap(find.byKey(const Key('storeOrderSend')));
        await tester.pumpAndSettle();
        expect(service.placed!['governorate'], 'Ramallah');
        expect(service.placed!['area'], 'Al-Bireh');
        expect(find.byType(StoreOrderScreen), findsOneWidget);
      },
    );

    testWidgets('a closed store: the form says why and stays', (tester) async {
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final service = _FakeOrders(const [])
        ..failNext = const StoreRequestException(
          'المتجر مغلق الآن',
          code: 'STORE_CLOSED',
        );
      await tester.pumpWidget(
        _app(
          StoreOrderFormScreen(
            token: 't',
            store: _store,
            phone: '0599111222',
            service: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('storeOrderDescription')),
        'خبز',
      );
      await tester.enterText(
        find.byKey(const Key('storeOrderLocation')),
        'البيرة',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();
      expect(find.text('المتجر مغلق الآن'), findsOneWidget);
      expect(find.byType(StoreOrderFormScreen), findsOneWidget);
    });

    testWidgets('sees the price and agrees after confirming', (tester) async {
      final service = _FakeOrders([
        _order('a', StoreOrderStatus.priced, price: 25.5),
      ]);
      await tester.pumpWidget(
        _app(StoreOrderScreen(token: 't', orderId: 'a', service: service)),
      );
      await tester.pumpAndSettle();
      expect(find.text('25.50 ₪'), findsOneWidget);
      // Told before agreeing that the order cannot be cancelled after it.
      expect(find.byKey(const Key('storeOrderAgreeWarning')), findsOneWidget);
      expect(
        find.text(
          'انتبه: الطلبية تُجهَّز خصيصاً لك. بعد الموافقة على السعر لا يمكن إلغاؤها أو إرجاعها، ورفض استلامها يُسجَّل مخالفة على حسابك.',
        ),
        findsOneWidget,
      );

      await tester.ensureVisible(find.byKey(const Key('storeOrderAgree')));
      await tester.tap(find.byKey(const Key('storeOrderAgree')));
      await tester.pumpAndSettle();
      // Backing out of the question changes nothing.
      await tester.tap(find.widgetWithText(TextButton, 'إلغاء'));
      await tester.pumpAndSettle();
      expect(service.calls, isEmpty);

      await tester.ensureVisible(find.byKey(const Key('storeOrderAgree')));
      await tester.tap(find.byKey(const Key('storeOrderAgree')));
      await tester.pumpAndSettle();
      await _confirm(tester);
      expect(service.calls, ['agree a']);
      // For the price on the screen (the store may have changed it).
      expect(service.agreedSeenPrice, 25.5);
      expect(find.byKey(const Key('storeOrderAgree')), findsNothing);
      expect(find.byKey(const Key('storeOrderAgreeWarning')), findsNothing);
      // Being prepared: too late to cancel.
      expect(find.byKey(const Key('storeOrderCancel')), findsNothing);
    });

    testWidgets(
      'ended by the store: the reason, and "اطلب من متجر ثاني" opens the shop',
      (tester) async {
        final service = _FakeOrders([
          StoreOrderItem(
            id: 'a',
            status: StoreOrderStatus.cancelled,
            description: 'شاورما عدد 2',
            location: 'البيرة',
            storeName: 'مطعم الزيتون',
            cancelledBy: 'store',
            cancelReason: 'نفدت الكمية',
            storeGovernorate: 'Ramallah',
            phone: '0599123456',
          ),
          StoreOrderItem(
            id: 'b',
            status: StoreOrderStatus.cancelled,
            description: 'خبز',
            location: 'البيرة',
            storeName: 'مطعم الزيتون',
            cancelledBy: 'customer',
          ),
        ]);
        await tester.pumpWidget(
          _app(StoreOrderScreen(token: 't', orderId: 'b', service: service)),
        );
        await tester.pumpAndSettle();
        // The customer cancelled it themself: no button.
        expect(find.byKey(const Key('storeOrderOtherStore')), findsNothing);

        await tester.pumpWidget(
          _app(
            StoreOrderScreen(
              key: UniqueKey(),
              token: 't',
              orderId: 'a',
              service: service,
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.textContaining('نفدت الكمية'), findsOneWidget);
        await tester.ensureVisible(
          find.byKey(const Key('storeOrderOtherStore')),
        );
        await tester.tap(find.byKey(const Key('storeOrderOtherStore')));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        final shop = tester.widget<ShopSectionsScreen>(
          find.byType(ShopSectionsScreen),
        );
        expect(shop.governorate, 'Ramallah');
        expect(shop.customerPhone, '0599123456');
      },
    );

    test('a customer notice of an ended order opens that order', () {
      expect(
        NotificationRouter.pageFor(
          type: 'store_order_cancelled_customer',
          orderId: 'so1',
          token: 't',
        ),
        isA<StoreOrderScreen>(),
      );
      expect(
        NotificationRouter.pageFor(
          type: 'store_order_cancelled',
          orderId: 'so1',
          token: 't',
        ),
        isA<StoreOrdersScreen>(),
      );
      expect(
        NotificationRouter.customerLiveTypes,
        contains('store_order_cancelled_customer'),
      );
    });

    testWidgets('cancels before agreeing', (tester) async {
      // Tall enough for the whole page (the store chat button is above).
      tester.view.physicalSize = const Size(800, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final service = _FakeOrders([
        _order('a', StoreOrderStatus.priced, price: 10),
      ]);
      await tester.pumpWidget(
        _app(StoreOrderScreen(token: 't', orderId: 'a', service: service)),
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('storeOrderCancel')));
      await tester.tap(find.byKey(const Key('storeOrderCancel')));
      await tester.pumpAndSettle();
      await _confirm(tester);
      expect(service.calls, ['cancel a']);
      expect(find.byKey(const Key('storeOrderCancel')), findsNothing);
      expect(find.byKey(const Key('storeOrderAgree')), findsNothing);
    });

    testWidgets(
      'when the store moved on meanwhile it shows the order as it is',
      (tester) async {
        final service = _FakeOrders([
          _order('a', StoreOrderStatus.priced, price: 10),
        ]);
        await tester.pumpWidget(
          _app(StoreOrderScreen(token: 't', orderId: 'a', service: service)),
        );
        await tester.pumpAndSettle();
        // The store refused it just before the customer agreed.
        service._orders['a'] = _order(
          'a',
          StoreOrderStatus.refused,
          reason: 'نفدت الكمية',
        );
        service.failNext = const StoreRequestException(
          'تغيرت حالة الطلب',
          code: 'STORE_ORDER_STATE_CHANGED',
        );
        await tester.tap(find.byKey(const Key('storeOrderAgree')));
        await tester.pumpAndSettle();
        await _confirm(tester);
        expect(find.text('تغيرت حالة الطلب'), findsOneWidget);
        expect(find.textContaining('نفدت الكمية'), findsOneWidget);
        expect(find.byKey(const Key('storeOrderAgree')), findsNothing);
      },
    );

    testWidgets('a ready order opens its delivery offers', (tester) async {
      final service = _FakeOrders([
        _order('a', StoreOrderStatus.ready, price: 10, orderId: 'o1'),
      ]);
      await tester.pumpWidget(
        _app(StoreOrderScreen(token: 't', orderId: 'a', service: service)),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeOrderOffers')), findsOneWidget);
      expect(find.byKey(const Key('storeOrderCancel')), findsNothing);
    });

    testWidgets('its orders from stores are listed and open', (tester) async {
      final service = _FakeOrders([
        _order('a', StoreOrderStatus.pending),
        _order('b', StoreOrderStatus.cancelled),
      ]);
      await tester.pumpWidget(
        _app(CustomerStoreOrdersScreen(token: 't', service: service)),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('customerStoreOrder-a')), findsOneWidget);
      expect(find.byKey(const Key('customerStoreOrder-b')), findsOneWidget);
      await tester.tap(find.byKey(const Key('customerStoreOrder-a')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreOrderScreen), findsOneWidget);
    });
  });

  group('the store', () {
    testWidgets('accepts a new order with its price (Arabic digits too)', (
      tester,
    ) async {
      final service = _FakeOrders([_order('a', StoreOrderStatus.pending)]);
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            initialTab: StoreOrderTab.newOrders,
            service: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeOrder-a')), findsOneWidget);
      // The store sees the customer's first name, never the phone.
      expect(find.textContaining('أحمد'), findsWidgets);
      expect(find.textContaining('0599'), findsNothing);

      await tester.tap(find.byKey(const Key('storeOrderPrice-a')));
      await tester.pumpAndSettle();
      // Not a price: not sent.
      await tester.enterText(
        find.byKey(const Key('storeOrderPriceField')),
        '0',
      );
      await tester.tap(find.byKey(const Key('storeOrderPriceSend')));
      await tester.pumpAndSettle();
      expect(service.calls, isEmpty);

      await tester.enterText(
        find.byKey(const Key('storeOrderPriceField')),
        '٢٥٫٥',
      );
      // «وقت التحضير»: 20 د at first; the store picks 30.
      expect(
        tester
            .widget<ChoiceChip>(find.byKey(const Key('storePrep-20')))
            .selected,
        isTrue,
      );
      await tester.tap(find.byKey(const Key('storePrep-30')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOrderPriceSend')));
      await tester.pumpAndSettle();
      expect(service.calls, ['price a 25.5']);
      expect(service.lastPrep, 30);
      // Now waiting for the customer: no more price or refuse.
      expect(find.byKey(const Key('storeOrderPrice-a')), findsNothing);
      expect(find.byKey(const Key('storeOrderRefuse-a')), findsNothing);
    });

    testWidgets('refuses a new order with a reason', (tester) async {
      final service = _FakeOrders([_order('a', StoreOrderStatus.pending)]);
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            initialTab: StoreOrderTab.newOrders,
            service: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOrderRefuse-a')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('storeOrderRefuseReason')),
        'نفدت الكمية',
      );
      await tester.tap(find.byKey(const Key('storeOrderRefuseSend')));
      await tester.pumpAndSettle();
      expect(service.calls, ['refuse a نفدت الكمية']);
      expect(find.byKey(const Key('storeOrder-a')), findsNothing);
    });

    testWidgets('"جاهز للتسليم" hands a prepared order to the drivers', (
      tester,
    ) async {
      final service = _FakeOrders([
        _order('a', StoreOrderStatus.preparing, price: 30),
      ]);
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            initialTab: StoreOrderTab.preparing,
            service: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOrderReady-a')));
      await tester.pumpAndSettle();
      await _confirm(tester);
      expect(service.calls, ['ready a']);
      expect(find.byKey(const Key('storeOrderReady-a')), findsNothing);

      // It is now with the past orders.
      // With the «استلام من المحل» tab it can lie outside the view.
      await tester.ensureVisible(find.byKey(const Key('storeOrdersTab-past')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOrdersTab-past')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeOrder-a')), findsOneWidget);
    });

    testWidgets(
      'a new order arrives live: the sound plays and the count grows',
      (tester) async {
        // A tall phone: the home's rows under the store's cover in view.
        tester.view.physicalSize = const Size(400, 1600);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        var played = 0;
        final oldPlayer = NewOrderSound.player;
        NewOrderSound.player = () async => played++;
        addTearDown(() => NewOrderSound.player = oldPlayer);
        addTearDown(NewOrderSound.stopRepeating);

        final service = _FakeOrders(const []);
        await tester.pumpWidget(
          _app(
            StoreHomeScreen(
              live: false,
              orderService: service,
              user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
              token: 't',
              service: _FakeStoreService(),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('storeNewOrdersRow')), findsOneWidget);
        // Nothing new yet: no call to act.
        expect(find.byKey(const Key('storeNewOrdersAlert')), findsNothing);

        service._orders['a'] = _order('a', StoreOrderStatus.pending);
        SocketService.instance.debugReceiveLiveEvent('store_order_new');
        // It rings again every 15 seconds (the owner, 2026-12-24), with the
        // gold card.
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 500));
        expect(played, 1);
        expect(find.byKey(const Key('newOrderRingCard')), findsOneWidget);
        expect(find.text('طلب جديد لمتجرك'), findsOneWidget);
        await tester.pump(const Duration(seconds: 15));
        expect(played, 2);
        await tester.tap(find.byKey(const Key('newOrderRingSilence')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('newOrderRingCard')), findsNothing);
        await tester.pump(const Duration(seconds: 10));
        expect(played, 2);
        expect(find.text('طلبات جديدة بانتظارك: 1'), findsOneWidget);
        expect(
          find.descendant(
            of: find.byKey(const Key('storeNewOrdersRow')),
            matching: find.text('1'),
          ),
          findsWidgets,
        );

        await tester.tap(find.byKey(const Key('storeNewOrdersRow')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('storeOrder-a')), findsOneWidget);
      },
    );

    testWidgets(
      'what happens to an order opens it by itself on its tab; open, the tab moves',
      (tester) async {
        final service = _FakeOrders([
          _order('a', StoreOrderStatus.preparing, price: 20),
          _order('b', StoreOrderStatus.pending),
        ]);
        await tester.pumpWidget(
          _app(
            StoreHomeScreen(
              live: false,
              orderService: service,
              user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
              token: 't',
              service: _FakeStoreService(),
            ),
          ),
        );
        await tester.pumpAndSettle();

        // The customer agreed: the orders open on "قيد التحضير".
        SocketService.instance.debugReceiveNotificationNew({
          'type': 'store_order_agreed',
          'orderId': 'a',
        });
        await tester.pumpAndSettle();
        expect(find.byType(StoreOrdersScreen), findsOneWidget);
        expect(find.byKey(const Key('storeOrderReady-a')), findsOneWidget);

        // A new order while they are open: no second screen, its tab shows.
        SocketService.instance.debugReceiveNotificationNew({
          'type': 'store_new_order',
          'orderId': 'b',
        });
        await tester.pumpAndSettle();
        expect(find.byType(StoreOrdersScreen), findsOneWidget);
        expect(find.byKey(const Key('storeOrderPrice-b')), findsOneWidget);
      },
    );
  });
}

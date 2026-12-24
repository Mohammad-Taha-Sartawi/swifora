// A store owner ordering a driver directly, like a customer (the owner,
// 2026-12-17): the order screen filled with the store's place, «طلبات
// الزبائن» / «طلباتي من السائقين» on its orders page, and the store's name,
// photo, section and stars on the driver's card.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/bloc/order/order_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/create_order_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/order_card_parts.dart';

class _NoOrders extends StoreOrderService {
  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      const StoreOrderList();
}

class _Store extends StoreService {
  _Store(this.blocked);

  final Map<String, dynamic>? blocked;

  @override
  Future<StoreProfile> me(String token) async => StoreProfile.fromJson({
    'id': 's1',
    'name': 'روما',
    'area': 'Al-Bireh',
    'location': {'lat': 31.9, 'lng': 35.2},
    // Not sent at all by a server from before it.
    if (blocked != null) 'directOrdersBlocked': blocked,
  });
}

Widget _app(Widget home) => BlocProvider(
  create: (_) => AppBloc(),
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

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets(
    'the driver sees the store: photo, name, «متجر», section, stars',
    (tester) async {
      await tester.pumpWidget(
        _app(
          const Scaffold(
            body: OrderCardHeader(
              order: {
                '_id': 'o1',
                'type': 'product',
                'byStore': {
                  'name': 'روما',
                  'sectionName': 'حلويات',
                  'logoUrl': '',
                  'rating': {'average': 4.5, 'count': 2},
                },
              },
            ),
          ),
        ),
      );
      final line = find.byKey(const Key('orderFromStore:o1'));
      expect(line, findsOneWidget);
      expect(
        find.descendant(of: line, matching: find.text('روما')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: line, matching: find.text('متجر')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: line, matching: find.text('حلويات · ★ 4.5')),
        findsOneWidget,
      );
    },
  );

  testWidgets('a customer\'s order has no store line', (tester) async {
    await tester.pumpWidget(
      _app(
        const Scaffold(
          body: OrderCardHeader(order: {'_id': 'o2', 'type': 'product'}),
        ),
      ),
    );
    expect(find.byKey(const Key('orderFromStore:o2')), findsNothing);
  });

  testWidgets('the order screen starts at the store: its place and number', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(900, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      _app(
        BlocProvider(
          create: (_) => OrderBloc(),
          child: CreateOrderScreen(
            user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
            token: 't',
            storePlace: const StoreOrderPlace(
              name: 'روما',
              address: 'متجر روما - بديا',
              point: LatLng(31.9, 35.2),
              phone: '0599123456',
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('اطلب سائق'), findsOneWidget);
    expect(find.byKey(const Key('storeDirectOrderNote')), findsOneWidget);
    expect(find.textContaining('«روما»'), findsOneWidget);
    final location = tester.widget<TextFormField>(
      find.byKey(const Key('orderLocationField')),
    );
    expect(location.controller!.text, 'متجر روما - بديا');
    final phone = tester.widget<TextFormField>(
      find.byKey(const Key('orderPhoneField')),
    );
    expect(phone.controller!.text, '0599123456');
    // The store's place sends it: no governorate or city to pick.
    expect(find.text('المحافظة'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('the orders page: «طلبات الزبائن» and «طلباتي من السائقين»', (
    tester,
  ) async {
    var asked = 0;
    await tester.pumpWidget(
      _app(
        StoreOrdersScreen(
          token: 't',
          service: _NoOrders(),
          onRequestDriver: () async => asked++,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrdersSection')), findsOneWidget);
    expect(find.byKey(const Key('storeOrdersTab-newOrders')), findsOneWidget);

    await tester.tap(find.byKey(const Key('storeOrdersSection-drivers')));
    await tester.pump(const Duration(milliseconds: 300));
    // The customers' tabs make way for the store's own orders.
    expect(find.byKey(const Key('storeOrdersTab-newOrders')), findsNothing);
    expect(find.byKey(const Key('storeDirectOrderButton')), findsOneWidget);
    await tester.tap(find.byKey(const Key('storeDirectOrderButton')));
    await tester.pump(const Duration(milliseconds: 300));
    expect(asked, 1);

    await tester.tap(find.byKey(const Key('storeOrdersSection-customers')));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byKey(const Key('storeOrdersTab-newOrders')), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('without «اطلب سائق» the page stays as it was', (tester) async {
    await tester.pumpWidget(
      _app(StoreOrdersScreen(token: 't', service: _NoOrders())),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrdersSection')), findsNothing);
    expect(find.byKey(const Key('storeOrdersTab-newOrders')), findsOneWidget);
  });

  Future<void> openHome(
    WidgetTester tester,
    Map<String, dynamic>? blocked,
  ) async {
    tester.view.physicalSize = const Size(900, 3200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      _app(
        BlocProvider(
          create: (_) => NotificationBloc(),
          child: StoreHomeScreen(
            live: false,
            orderService: _NoOrders(),
            user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
            token: 't',
            service: _Store(blocked),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('storeDirectOrderRow')));
    await tester.tap(find.byKey(const Key('storeDirectOrderRow')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
  }

  testWidgets('a store the team stopped sees why, not the order screen', (
    tester,
  ) async {
    await openHome(tester, {'reason': 'طلبات وهمية', 'message': 'موقوف'});
    expect(find.text('موقوف لمتجرك من فريق سويفورا'), findsOneWidget);
    expect(find.textContaining('السبب: طلبات وهمية.'), findsOneWidget);
    expect(find.byType(CreateOrderScreen), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('any other store orders as before', (tester) async {
    await openHome(tester, null);
    // The home is under the order screen that opened.
    expect(
      find.text('جيب أغراض لمتجرك أو ابعث إشي مع سائق', skipOffstage: false),
      findsOneWidget,
    );
    expect(find.byType(CreateOrderScreen), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}

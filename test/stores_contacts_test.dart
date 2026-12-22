// Phones on a store order (docs/stores/requirements.md): the driver sees the
// store's number with a call button; the store sees the driver's name and
// number once the customer accepted the driver's offer.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_contact_card.dart';

class _FakeOrders extends StoreOrderService {
  _FakeOrders(this.orders);

  final List<StoreOrderItem> orders;

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      StoreOrderList(
        orders: tab == StoreOrderTab.past ? orders : const <StoreOrderItem>[],
        pending: 0,
        priced: 0,
        preparing: 0,
      );
}

class _NoChat extends OrderChatService {
  _NoChat() : super.store('t');

  @override
  Future<Map<String, ({int total, int unread})>> summary() async => const {};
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
    home: Scaffold(body: home),
  ),
);

void _tallView(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

/// The driver's view of an order: the store card, or nothing.
Widget _driverCard(Map<String, dynamic> order) => Builder(
  builder: (context) =>
      StoreContactCard.forDriver(context, order) ??
      const Text('no store', key: Key('noStore')),
);

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  test("the store's order carries its driver once there is one", () {
    final withDriver = StoreOrderItem.fromJson({
      'id': 'a',
      'status': 'ready',
      'description': 'x',
      'driver': {'name': 'خالد يوسف', 'phone': '0598765432'},
    });
    expect(withDriver.driverName, 'خالد يوسف');
    expect(withDriver.driverPhone, '0598765432');
    final waiting = StoreOrderItem.fromJson({
      'id': 'b',
      'status': 'ready',
      'description': 'x',
      'driver': null,
    });
    expect(waiting.driverName, isEmpty);
    expect(waiting.driverPhone, isEmpty);
  });

  testWidgets("the driver sees the store's name, place and number to call", (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        _driverCard({
          '_id': 'o1',
          'phone': '0599111***',
          'store': {
            'name': 'مطعم الزيتون',
            'phone': '0599123456',
            'area': 'Al-Bireh',
            'governorate': 'رام الله والبيرة',
          },
        }),
      ),
    );
    expect(find.byKey(const Key('storeContact:o1')), findsOneWidget);
    expect(find.text('المتجر (الاستلام منه)'), findsOneWidget);
    expect(find.text('مطعم الزيتون'), findsOneWidget);
    expect(find.text('0599123456'), findsOneWidget);
    expect(find.text('اتصل بالمتجر'), findsOneWidget);
    expect(find.byKey(const Key('storeContactCall')), findsOneWidget);
  });

  testWidgets('an ordinary order shows no store; a hidden number no button', (
    tester,
  ) async {
    await tester.pumpWidget(_app(_driverCard({'_id': 'o2', 'phone': '05*'})));
    expect(find.byKey(const Key('noStore')), findsOneWidget);

    await tester.pumpWidget(
      _app(
        _driverCard({
          '_id': 'o3',
          'store': {'name': 'مطعم الزيتون', 'phone': '0599123***'},
        }),
      ),
    );
    expect(find.text('مطعم الزيتون'), findsOneWidget);
    expect(find.byKey(const Key('storeContactCall')), findsNothing);
  });

  testWidgets("the store sees the driver's name and number on a ready order", (
    tester,
  ) async {
    _tallView(tester);
    await tester.pumpWidget(
      _app(
        StoreOrdersScreen(
          token: 't',
          service: _FakeOrders(const [
            StoreOrderItem(
              id: 'r',
              status: StoreOrderStatus.ready,
              description: 'شاورما عدد 2',
              goodsPrice: 20,
              customerName: 'أحمد',
              orderStatus: 'accepted',
              driverName: 'خالد يوسف',
              driverPhone: '0598765432',
            ),
            StoreOrderItem(
              id: 'w',
              status: StoreOrderStatus.ready,
              description: 'فلافل',
              goodsPrice: 5,
              customerName: 'سمر',
              orderStatus: 'pending',
            ),
          ]),
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    // With the «استلام من المحل» tab it can lie outside the view.
    await tester.ensureVisible(find.byKey(const Key('storeOrdersTab-past')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeOrdersTab-past')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('storeOrderDriver-r')), findsOneWidget);
    expect(find.text('السائق الذي يوصل الطلب'), findsOneWidget);
    expect(find.text('خالد يوسف'), findsOneWidget);
    expect(find.text('0598765432'), findsOneWidget);
    expect(find.text('اتصل بالسائق'), findsOneWidget);
    // Still waiting for a driver: nothing to call yet.
    expect(find.byKey(const Key('storeOrder-w')), findsOneWidget);
    expect(find.byKey(const Key('storeOrderDriver-w')), findsNothing);
  });
}

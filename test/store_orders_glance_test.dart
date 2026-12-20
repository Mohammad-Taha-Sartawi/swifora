// The store's orders screen at a glance (the owner, 2026-12-08): whether
// the store is open, today's orders and sales, an empty new tab that says
// why (open and waiting, or closed with "افتح المتجر"), and a way to the
// orders being prepared.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

class _Orders extends StoreOrderService {
  _Orders({this.preparing = const [], this.withDriver = const []});

  final List<StoreOrderItem> preparing;
  final List<StoreOrderItem> withDriver;

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      StoreOrderList(
        orders: switch (tab) {
          StoreOrderTab.preparing => preparing,
          StoreOrderTab.withDriver => withDriver,
          _ => const [],
        },
        preparing: preparing.length,
        todayOrders: 3,
        todaySales: 45.5,
      );
}

class _Stores extends StoreService {
  _Stores({required this.open, this.openFails = false});

  bool open;
  final bool openFails;
  final List<bool> openCalls = [];

  @override
  Future<StoreProfile> me(String token) async => StoreProfile(
    id: 's1',
    name: 'مطعم الزيتون',
    sectionName: 'مطاعم',
    description: '',
    phone: '0599123456',
    governorate: 'Ramallah',
    area: 'Al-Bireh',
    lat: 31.9,
    lng: 35.2,
    ownerName: 'محمد',
    open: open,
  );

  @override
  Future<bool> setOpen(String token, bool open) async {
    openCalls.add(open);
    if (openFails) throw const StoreRequestException('x');
    this.open = open;
    return open;
  }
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

Future<void> _pump(
  WidgetTester tester, {
  required StoreOrderService orders,
  StoreService? stores,
}) async {
  await tester.pumpWidget(
    _app(StoreOrdersScreen(token: 't', service: orders, storeService: stores)),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('today\'s orders and sales above the tabs', (tester) async {
    await _pump(tester, orders: _Orders(), stores: _Stores(open: true));
    final orders = find.byKey(const Key('storeTodayOrders'));
    final sales = find.byKey(const Key('storeTodaySales'));
    expect(find.descendant(of: orders, matching: find.text('3')), findsOne);
    expect(
      find.descendant(of: sales, matching: find.text('45.50 ₪')),
      findsOne,
    );
    expect(
      find.descendant(of: orders, matching: find.text('طلبات اليوم')),
      findsOne,
    );
  });

  testWidgets('open: the chip says so and the empty tab waits for orders', (
    tester,
  ) async {
    await _pump(tester, orders: _Orders(), stores: _Stores(open: true));
    expect(
      find.descendant(
        of: find.byKey(const Key('storeOpenChip')),
        matching: find.text('مفتوح'),
      ),
      findsOne,
    );
    expect(find.byKey(const Key('storeEmptyOpen')), findsOne);
    expect(find.text('لا طلبات جديدة الآن'), findsOne);
    expect(find.byKey(const Key('storeOpenNow')), findsNothing);
  });

  testWidgets('closed: it says no orders reach the store and opens it', (
    tester,
  ) async {
    final stores = _Stores(open: false);
    await _pump(tester, orders: _Orders(), stores: stores);
    expect(
      find.descendant(
        of: find.byKey(const Key('storeOpenChip')),
        matching: find.text('مغلق'),
      ),
      findsOne,
    );
    expect(find.text('متجرك مغلق، لا تصلك طلبات'), findsOne);

    await tester.tap(find.byKey(const Key('storeOpenNow')));
    await tester.pumpAndSettle();
    expect(stores.openCalls, [true]);
    expect(find.byKey(const Key('storeEmptyOpen')), findsOne);
    expect(
      find.descendant(
        of: find.byKey(const Key('storeOpenChip')),
        matching: find.text('مفتوح'),
      ),
      findsOne,
    );
  });

  testWidgets('opening fails: it says so and stays closed', (tester) async {
    final stores = _Stores(open: false, openFails: true);
    await _pump(tester, orders: _Orders(), stores: stores);
    await tester.tap(find.byKey(const Key('storeOpenNow')));
    await tester.pumpAndSettle();
    expect(stores.openCalls, [true]);
    expect(find.byKey(const Key('storeEmptyClosed')), findsOne);
  });

  testWidgets('without the store\'s state: no chip, the plain empty tab', (
    tester,
  ) async {
    await _pump(tester, orders: _Orders());
    expect(find.byKey(const Key('storeOpenChip')), findsNothing);
    expect(find.byKey(const Key('storeEmptyOpen')), findsNothing);
    expect(find.byKey(const Key('storeEmptyClosed')), findsNothing);
    expect(find.byKey(const Key('storeTodayStrip')), findsOne);
  });

  testWidgets('orders being prepared: a link on the new tab opens them', (
    tester,
  ) async {
    const order = StoreOrderItem(
      id: 'p1',
      status: StoreOrderStatus.preparing,
      description: 'شاورما عدد 2',
      location: 'البيرة',
      goodsPrice: 20,
      customerName: 'أحمد',
    );
    await _pump(
      tester,
      orders: _Orders(preparing: [order]),
      stores: _Stores(open: true),
    );
    final link = find.byKey(const Key('storePreparingLink'));
    expect(link, findsOne);
    expect(find.text('لديك 1 قيد التحضير'), findsOne);
    await tester.tap(link);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrder-p1')), findsOne);
  });

  // Up to 3 orders of one store with one driver (the owner, 2026-12-20):
  // the store sees how many the driver carries and what to write on the bag.
  testWidgets('a driver with 3 of the store\'s orders: the count and the bag '
      'label; one order alone has none', (tester) async {
    StoreOrderItem ready(String id, String orderId, int here) =>
        StoreOrderItem.fromJson({
          'id': id,
          'status': 'ready',
          'description': 'شاورما',
          'location': 'البيرة',
          'orderId': orderId,
          'orderStatus': 'accepted',
          'delivery': {'stage': 'driver_on_way', 'handoverCode': '4817'},
          'driver': {'name': 'أحمد', 'phone': '0599111222', 'ordersHere': here},
          'customer': {'name': 'محمود'},
        });
    await _pump(
      tester,
      orders: _Orders(
        withDriver: [
          ready('w1', '64f0c0ffee0000000000ab12', 3),
          ready('w2', '64f0c0ffee0000000000cd34', 0),
        ],
      ),
      stores: _Stores(open: true),
    );
    await tester.tap(find.byKey(const Key('storeOrdersTab-withDriver')));
    await tester.pumpAndSettle();

    final note = find.byKey(const Key('storeOrderBatch-w1'));
    await tester.ensureVisible(note);
    expect(note, findsOne);
    expect(
      find.descendant(
        of: note,
        matching: find.textContaining('هالسائق معه 3 طلبات منك'),
      ),
      findsOne,
    );
    expect(
      find.descendant(of: note, matching: find.textContaining('#AB12 محمود')),
      findsOne,
    );
    expect(find.byKey(const Key('storeOrderBatch-w2')), findsNothing);
  });
}

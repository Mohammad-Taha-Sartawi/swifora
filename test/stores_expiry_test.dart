// A store order nobody answers in time (docs/stores/requirements.md):
// the store has 10 minutes to price a new order and the customer 30 to agree
// to the price. Both see the time left; then the order ends as expired.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/theme_service.dart';

StoreOrderItem _order(
  String id,
  StoreOrderStatus status, {
  DateTime? answerBy,
  String expiredWaitingFor = '',
}) => StoreOrderItem(
  id: id,
  status: status,
  description: 'شاورما عدد 2',
  location: 'البيرة',
  goodsPrice: status == StoreOrderStatus.pending ? null : 20,
  storeName: 'مطعم الزيتون',
  customerName: 'أحمد',
  answerBy: answerBy,
  expiredWaitingFor: expiredWaitingFor,
);

class _FakeOrders extends StoreOrderService {
  _FakeOrders(this.orders);

  final List<StoreOrderItem> orders;

  @override
  Future<StoreOrderItem> one(String token, String id) async =>
      orders.firstWhere((o) => o.id == id);

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async {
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
    return StoreOrderList(
      orders: orders.where(onTab).toList(),
      pending: orders.where((o) => o.status == StoreOrderStatus.pending).length,
      priced: orders.where((o) => o.status == StoreOrderStatus.priced).length,
      preparing: 0,
    );
  }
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
    home: home,
  ),
);

void _tallView(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  testWidgets('the customer sees the time left for the store, counting down', (
    tester,
  ) async {
    _tallView(tester);
    final answerBy = DateTime.now().add(const Duration(minutes: 7));
    await tester.pumpWidget(
      _app(
        StoreOrderScreen(
          token: 't',
          orderId: 'a',
          service: _FakeOrders([
            _order('a', StoreOrderStatus.pending, answerBy: answerBy),
          ]),
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrderCountdown')), findsOneWidget);
    expect(find.textContaining('باقي لرد المتجر 6:'), findsOneWidget);
  });

  testWidgets('the customer has the price to agree to, with its time', (
    tester,
  ) async {
    _tallView(tester);
    await tester.pumpWidget(
      _app(
        StoreOrderScreen(
          token: 't',
          orderId: 'a',
          service: _FakeOrders([
            _order(
              'a',
              StoreOrderStatus.priced,
              answerBy: DateTime.now().add(const Duration(minutes: 25)),
            ),
          ]),
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.textContaining('باقي لك للموافقة على السعر 24:'),
      findsOneWidget,
    );
  });

  testWidgets('time up: it says so until the order ends', (tester) async {
    _tallView(tester);
    await tester.pumpWidget(
      _app(
        StoreOrderScreen(
          token: 't',
          orderId: 'a',
          service: _FakeOrders([
            _order(
              'a',
              StoreOrderStatus.pending,
              answerBy: DateTime.now().subtract(const Duration(seconds: 5)),
            ),
          ]),
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.textContaining('انتهت المهلة، يتم إلغاء الطلب'),
      findsOneWidget,
    );
  });

  testWidgets('an expired order says who did not answer, with no countdown', (
    tester,
  ) async {
    _tallView(tester);
    await tester.pumpWidget(
      _app(
        StoreOrderScreen(
          token: 't',
          orderId: 'a',
          service: _FakeOrders([
            _order('a', StoreOrderStatus.expired, expiredWaitingFor: 'store'),
          ]),
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('انتهت مهلة الطلب'), findsOneWidget);
    expect(find.textContaining('لم يرد المتجر خلال 10 دقائق'), findsOneWidget);
    expect(find.byKey(const Key('storeOrderCountdown')), findsNothing);
    expect(find.byKey(const Key('storeOrderCancel')), findsNothing);
    expect(find.byKey(const Key('storeOrderAgree')), findsNothing);
  });

  testWidgets(
    'the store sees its time on new orders and the expired ones in the past',
    (tester) async {
      _tallView(tester);
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            service: _FakeOrders([
              _order(
                'n',
                StoreOrderStatus.pending,
                answerBy: DateTime.now().add(const Duration(minutes: 9)),
              ),
              _order(
                'p',
                StoreOrderStatus.priced,
                answerBy: DateTime.now().add(const Duration(minutes: 20)),
              ),
              _order(
                'e',
                StoreOrderStatus.expired,
                expiredWaitingFor: 'customer',
              ),
            ]),
            chatService: _NoChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('باقي لك للرد على الطلب 8:'), findsOneWidget);
      expect(find.textContaining('باقي لموافقة الزبون 19:'), findsOneWidget);

      // With the «استلام من المحل» tab it can lie outside the view.
      await tester.ensureVisible(find.byKey(const Key('storeOrdersTab-past')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOrdersTab-past')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeOrder-e')), findsOneWidget);
      expect(
        find.textContaining('لم يوافق الزبون خلال 30 دقيقة'),
        findsOneWidget,
      );
      expect(find.byKey(const Key('storeOrderCountdown-e')), findsNothing);
    },
  );

  testWidgets('an expired order names the minutes it had', (tester) async {
    final order = StoreOrderItem.fromJson({
      'id': 'a',
      'status': 'expired',
      'description': 'شاورما',
      'expiredWaitingFor': 'store',
      'storeAnswerMinutes': 25,
      'customerAnswerMinutes': 45,
    });
    await tester.pumpWidget(
      _app(
        StoreOrderScreen(
          token: 't',
          orderId: 'a',
          service: _FakeOrders([order]),
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('لم يرد المتجر خلال 25 دقيقة'), findsOneWidget);
  });

  test('the timeout notifications open the right page', () {
    expect(
      NotificationRouter.storeOrderTabs['store_order_expired_store'],
      StoreOrderTab.past,
    );
    expect(
      NotificationRouter.pageFor(
        type: 'store_order_expired',
        orderId: 'a',
        token: 't',
      ),
      isA<StoreOrderScreen>(),
    );
  });

  test('the answer carries the deadline and who did not answer', () {
    final order = StoreOrderItem.fromJson({
      'id': 'a',
      'status': 'expired',
      'description': 'x',
      'answerBy': null,
      'expiredWaitingFor': 'customer',
    });
    expect(order.status, StoreOrderStatus.expired);
    expect(order.isActive, isFalse);
    expect(order.canCancel, isFalse);
    expect(order.expiredWaitingFor, 'customer');
    final pending = StoreOrderItem.fromJson({
      'id': 'b',
      'status': 'pending',
      'description': 'x',
      'answerBy': '2026-12-07T10:10:00.000Z',
    });
    expect(pending.answerBy, DateTime.utc(2026, 12, 7, 10, 10).toLocal());
  });
}

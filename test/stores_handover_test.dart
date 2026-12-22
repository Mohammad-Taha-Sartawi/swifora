// The hand-over between the store, the driver and the customer
// (docs/stores/requirements.md, the owner's choices of 2026-12-07): the
// store's "مع السائق" tab with the delivery's stage and the hand-over code,
// the goods coming back, the driver typing the code, the customer giving a
// reason to cancel a prepared order, and where the notifications open.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/handover_code_dialog.dart';
import 'package:swifora/widgets/ui/cancel_order_reason_dialog.dart';

StoreOrderItem _ready(
  String id,
  String stage, {
  String code = '',
  String reason = '',
}) => StoreOrderItem.fromJson({
  'id': id,
  'status': 'ready',
  'description': 'طلبية $id',
  'goodsPrice': 20,
  'orderId': 'order-$id',
  'customer': {'name': 'سامي'},
  'delivery': {
    'stage': stage,
    'handoverCode': code,
    'cancelReason': reason,
    'noDriverAlertAt': null,
  },
});

class _FakeOrders extends StoreOrderService {
  _FakeOrders(this.orders);

  final Map<StoreOrderTab, List<StoreOrderItem>> orders;
  final List<String> returnedIds = [];

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      StoreOrderList(
        orders: orders[tab] ?? const [],
        withDriver: orders[StoreOrderTab.withDriver]?.length ?? 0,
      );

  @override
  Future<StoreOrderItem> returned(String token, String id) async {
    returnedIds.add(id);
    final back = _ready(id, 'returned');
    orders[StoreOrderTab.withDriver] = [
      for (final o in orders[StoreOrderTab.withDriver] ?? <StoreOrderItem>[])
        if (o.id != id) o,
    ];
    orders[StoreOrderTab.past] = [back, ...?orders[StoreOrderTab.past]];
    return back;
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
    home: Scaffold(body: home),
  ),
);

void _tallView(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  test(
    'a ready order reads its delivery stage; the code only for the store',
    () {
      final order = _ready('a', 'driver_on_way', code: '0427');
      expect(order.deliveryStage, StoreDeliveryStage.driverOnWay);
      expect(order.handoverCode, '0427');
      final customerView = StoreOrderItem.fromJson({
        'id': 'b',
        'status': 'ready',
        'description': 'x',
        'delivery': {'stage': 'picked_up'},
      });
      expect(customerView.deliveryStage, StoreDeliveryStage.pickedUp);
      expect(customerView.handoverCode, '');
      final before = StoreOrderItem.fromJson({
        'id': 'c',
        'status': 'preparing',
        'description': 'x',
        'delivery': null,
      });
      expect(before.deliveryStage, isNull);
    },
  );

  testWidgets(
    'the store\'s "مع السائق" tab: the stage, the code, the goods back',
    (tester) async {
      _tallView(tester);
      final service = _FakeOrders({
        StoreOrderTab.withDriver: [
          _ready('a', 'driver_on_way', code: '0427'),
          _ready('b', 'returning'),
        ],
        StoreOrderTab.past: [_ready('c', 'cancelled', reason: 'changed_mind')],
      });
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            initialTab: StoreOrderTab.withDriver,
            service: service,
            chatService: _NoChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('مع السائق (2)'), findsOneWidget);
      expect(find.text('السائق في الطريق إليك'), findsOneWidget);
      expect(find.byKey(const Key('storeOrderHandoverCode-a')), findsOneWidget);
      expect(find.text('0427'), findsOneWidget);
      // The goods coming back: no code, a button to confirm them.
      expect(find.text('السائق يعيد البضاعة إليك'), findsOneWidget);
      expect(find.byKey(const Key('storeOrderHandoverCode-b')), findsNothing);
      await tester.tap(find.byKey(const Key('storeOrderReturned-b')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('استلمت البضاعة المرتجعة').last);
      await tester.pumpAndSettle();
      expect(service.returnedIds, ['b']);
      expect(find.byKey(const Key('storeOrderReturned-b')), findsNothing);

      // The past tab: a cancelled delivery with the customer's reason.
      // With the «استلام من المحل» tab it can lie outside the view.
      await tester.ensureVisible(find.byKey(const Key('storeOrdersTab-past')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOrdersTab-past')));
      await tester.pumpAndSettle();
      expect(find.text('أُلغي التوصيل'), findsOneWidget);
      expect(find.textContaining('غيّرت رأيي'), findsOneWidget);
      expect(find.byKey(const Key('storeOrder-c')), findsOneWidget);
    },
  );

  testWidgets('the driver types the 4-digit code (Arabic digits too)', (
    tester,
  ) async {
    String? typed = 'none';
    await tester.pumpWidget(
      _app(
        Builder(
          builder: (context) => ElevatedButton(
            onPressed: () async {
              typed = await showHandoverCodeDialog(
                context,
                order: {
                  '_id': 'o1',
                  'storeOrderId': 's1',
                  'goodsPrice': 35.5,
                  'store': {'name': 'مطعم الزيتون'},
                },
              );
            },
            child: const Text('open'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.textContaining('مطعم الزيتون'), findsOneWidget);
    expect(find.textContaining('35.50'), findsOneWidget);

    ElevatedButton send() => tester.widget<ElevatedButton>(
      find.byKey(const Key('handoverCodeSend')),
    );
    await tester.enterText(find.byKey(const Key('handoverCodeField')), '٠٤٢');
    await tester.pump();
    expect(send().onPressed, isNull, reason: 'three digits are not enough');
    await tester.enterText(find.byKey(const Key('handoverCodeField')), '٠٤٢٧');
    await tester.pump();
    await tester.tap(find.byKey(const Key('handoverCodeSend')));
    await tester.pumpAndSettle();
    expect(typed, '0427');
  });

  testWidgets('cancelling an order a store prepared says the store is told', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        Builder(
          builder: (context) => ElevatedButton(
            onPressed: () =>
                showCancelOrderReasonDialog(context, fromStore: true),
            child: const Text('open'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('cancelOrderStoreNote')), findsOneWidget);
  });

  test('the hand-over notifications open the right page', () {
    expect(
      NotificationRouter.storeOrderTabs['store_driver_accepted'],
      StoreOrderTab.withDriver,
    );
    expect(
      NotificationRouter.storeOrderTabs['store_goods_returning'],
      StoreOrderTab.withDriver,
    );
    expect(
      NotificationRouter.storeOrderTabs['store_order_picked_up'],
      StoreOrderTab.past,
    );
    expect(
      NotificationRouter.storeOrderTabs['store_order_delivered'],
      StoreOrderTab.past,
    );
    expect(
      NotificationRouter.customerOrderTypes,
      contains('store_order_waiting_driver'),
    );
  });
}

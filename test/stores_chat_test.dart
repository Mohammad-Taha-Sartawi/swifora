// The chat between the customer and the store about a store order
// (docs/stores/requirements.md, item 6): a button with the unread count on
// the customer's order and on the store's order card, open until the store
// presses "جاهز للتسليم", read-only afterwards; a push opens it.
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/order_chat_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/theme_service.dart';

StoreOrderItem _order(String id, StoreOrderStatus status) => StoreOrderItem(
  id: id,
  status: status,
  description: 'شاورما عدد 2',
  location: 'البيرة، قرب الدوار',
  goodsPrice: status == StoreOrderStatus.pending ? null : 20,
  orderId: status == StoreOrderStatus.ready ? 'o-$id' : null,
  storeName: 'مطعم الزيتون',
  customerName: 'أحمد',
  customerArea: 'Al-Bireh',
);

class _FakeOrders extends StoreOrderService {
  _FakeOrders(List<StoreOrderItem> orders)
    : _orders = {for (final o in orders) o.id: o};

  final Map<String, StoreOrderItem> _orders;

  @override
  Future<StoreOrderItem> one(String token, String id) async => _orders[id]!;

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
    return StoreOrderList(
      orders: all.where(onTab).toList(),
      pending: all.where((o) => o.status == StoreOrderStatus.pending).length,
      priced: all.where((o) => o.status == StoreOrderStatus.priced).length,
      preparing: all
          .where((o) => o.status == StoreOrderStatus.preparing)
          .length,
    );
  }
}

/// The store order chat in memory: what was sent, and what the server says.
class _FakeChat extends OrderChatService {
  _FakeChat({
    required this.role,
    this.open = true,
    Map<String, ({int total, int unread})>? summary,
    List<Map<String, dynamic>>? messages,
  }) : _summary = summary ?? const {},
       messages = messages ?? [],
       super.store('t');

  final String role;
  final bool open;
  final Map<String, ({int total, int unread})> _summary;
  final List<Map<String, dynamic>> messages;
  final List<String> sent = [];
  int summaryCalls = 0;

  @override
  Future<Map<String, dynamic>> getChat(String orderId) async => {
    'open': open,
    'role': role,
    'status': open ? 'preparing' : 'ready',
    'messages': messages,
  };

  @override
  Future<Map<String, dynamic>> send(
    String orderId, {
    String text = '',
    Uint8List? imageBytes,
    String imageName = 'picture.jpg',
  }) async {
    sent.add('$orderId $text');
    final message = {
      '_id': 'm${messages.length + 1}',
      'sender': role,
      'text': text,
      'createdAt': '2026-12-05T10:00:00.000Z',
    };
    messages.add(message);
    return message;
  }

  @override
  Future<Map<String, ({int total, int unread})>> summary() async {
    summaryCalls++;
    return _summary;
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

void _tallView(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  // The fake chat is built on the real one (never asked: all overridden).
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  testWidgets(
    'the customer: unread messages on the order open the store chat',
    (tester) async {
      _tallView(tester);
      final chat = _FakeChat(
        role: 'customer',
        summary: {'a': (total: 2, unread: 2)},
        messages: [
          {
            '_id': 'm1',
            'sender': 'store',
            'text': 'هل تريدها بدون بصل؟',
            'createdAt': '2026-12-05T09:58:00.000Z',
          },
        ],
      );
      await tester.pumpWidget(
        _app(
          StoreOrderScreen(
            token: 't',
            orderId: 'a',
            service: _FakeOrders([_order('a', StoreOrderStatus.preparing)]),
            chatService: chat,
          ),
        ),
      );
      await tester.pumpAndSettle();

      final button = find.byKey(const Key('storeOrderChat'));
      expect(button, findsOneWidget);
      expect(find.textContaining('رسائل جديدة: 2'), findsOneWidget);

      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.byType(OrderChatScreen), findsOneWidget);
      expect(find.text('محادثة المتجر'), findsOneWidget);
      expect(find.text('هل تريدها بدون بصل؟'), findsOneWidget);
      // The customer's suggestions for a store, not for a driver.
      expect(
        find.byKey(const Key('quickReply:qr_store_no_substitute')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('quickReply:qr_coming_now')), findsNothing);

      await tester.enterText(find.byKey(const Key('chatInput')), 'بدون بصل');
      await tester.tap(find.byKey(const Key('chatSend')));
      await tester.pumpAndSettle();
      expect(chat.sent, ['a بدون بصل']);
      expect(find.text('بدون بصل'), findsOneWidget);

      // Back on the order, the count is asked for again.
      final before = chat.summaryCalls;
      Navigator.of(tester.element(find.byType(OrderChatScreen))).pop();
      await tester.pumpAndSettle();
      expect(chat.summaryCalls, greaterThan(before));
    },
  );

  testWidgets(
    'the customer: a ready order without messages has no chat button',
    (tester) async {
      _tallView(tester);
      await tester.pumpWidget(
        _app(
          StoreOrderScreen(
            token: 't',
            orderId: 'a',
            service: _FakeOrders([_order('a', StoreOrderStatus.ready)]),
            chatService: _FakeChat(role: 'customer'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeOrderChat')), findsNothing);
    },
  );

  testWidgets(
    'the store: chat with the customer on open orders; past ones only read',
    (tester) async {
      _tallView(tester);
      final chat = _FakeChat(
        role: 'store',
        summary: {'a': (total: 1, unread: 1), 'r': (total: 3, unread: 0)},
      );
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            service: _FakeOrders([
              _order('a', StoreOrderStatus.pending),
              _order('r', StoreOrderStatus.ready),
              _order('x', StoreOrderStatus.cancelled),
            ]),
            chatService: chat,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeOrderChat-a')), findsOneWidget);
      expect(find.textContaining('محادثة الزبون'), findsOneWidget);

      // With the «استلام من المحل» tab it can lie outside the view.
      await tester.ensureVisible(find.byKey(const Key('storeOrdersTab-past')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOrdersTab-past')));
      await tester.pumpAndSettle();
      // A past order with messages: read only. Without messages: no button.
      expect(find.byKey(const Key('storeOrderChat-r')), findsOneWidget);
      expect(find.textContaining('قراءة المحادثة'), findsOneWidget);
      expect(find.byKey(const Key('storeOrderChat-x')), findsNothing);
    },
  );

  testWidgets(
    'the store chat: a message arrives live; the store\'s suggestions',
    (tester) async {
      _tallView(tester);
      final chat = _FakeChat(role: 'store');
      await tester.pumpWidget(
        _app(
          OrderChatScreen(token: 't', orderId: 'a', store: true, service: chat),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('محادثة الزبون'), findsOneWidget);
      expect(
        find.byKey(const Key('quickReply:qr_store_item_unavailable')),
        findsOneWidget,
      );

      // Another order's message, and a delivery order's chat: not here.
      SocketService.instance.debugReceiveStoreOrderChatMessage({
        'orderId': 'other',
        'message': {'_id': 'z', 'sender': 'customer', 'text': 'ليس هنا'},
      });
      SocketService.instance.debugReceiveOrderChatMessage({
        'orderId': 'a',
        'message': {'_id': 'y', 'sender': 'customer', 'text': 'من السائق'},
      });
      final live = {
        '_id': 'n1',
        'sender': 'customer',
        'text': 'أي بديل مناسب',
        'createdAt': '2026-12-05T10:01:00.000Z',
      };
      // On the server too: the screen reads the chat again to mark it read.
      chat.messages.add(live);
      SocketService.instance.debugReceiveStoreOrderChatMessage({
        'orderId': 'a',
        'message': live,
      });
      await tester.pumpAndSettle();
      expect(find.text('أي بديل مناسب'), findsOneWidget);
      expect(find.text('ليس هنا'), findsNothing);
      expect(find.text('من السائق'), findsNothing);
    },
  );

  testWidgets('after "جاهز للتسليم" the store chat is read only', (
    tester,
  ) async {
    _tallView(tester);
    await tester.pumpWidget(
      _app(
        OrderChatScreen(
          token: 't',
          orderId: 'a',
          store: true,
          service: _FakeChat(
            role: 'customer',
            open: false,
            messages: [
              {
                '_id': 'm1',
                'sender': 'store',
                'text': 'طلبك جاهز',
                'createdAt': '2026-12-05T10:00:00.000Z',
              },
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('طلبك جاهز'), findsOneWidget);
    expect(find.textContaining('انتهت محادثة المتجر'), findsOneWidget);
    expect(find.byKey(const Key('chatInput')), findsNothing);
  });

  test('a store chat push opens that store order\'s chat', () {
    final page = NotificationRouter.pageFor(
      type: 'store_order_chat',
      orderId: 'a',
      token: 't',
    );
    expect(page, isA<OrderChatScreen>());
    final chat = page! as OrderChatScreen;
    expect(chat.store, isTrue);
    expect(chat.orderId, 'a');
  });
}

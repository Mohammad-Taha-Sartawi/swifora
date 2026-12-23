// One open order per store, and the store's price change (the owner,
// 2026-12-08): a customer with an order from a store that is not delivered
// yet sees it (and its chat) instead of "اطلب"; the store changes its price
// until "جاهز للتسليم", and after the customer agreed the new price waits
// for their yes, with "جاهز للتسليم" waiting too. Since 2026-12-10 the
// customer accepts it or talks it over in the chat, where it stays pinned
// with "موافق" and "إلغاء الطلب".
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/order_chat_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/screens/store_order_form_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

StoreOrderItem _order(
  String id,
  StoreOrderStatus status, {
  double? price,
  double? previous,
  String note = '',
  StorePriceChange? change,
}) => StoreOrderItem(
  id: id,
  status: status,
  description: 'شاورما عدد 2',
  location: 'البيرة',
  goodsPrice: price,
  previousGoodsPrice: previous,
  priceNote: note,
  priceChange: change,
  storeName: 'مطعم الزيتون',
  customerName: 'أحمد',
);

StorePriceChange _change(double price, {String note = ''}) => StorePriceChange(
  goodsPrice: price,
  note: note,
  expiresAt: DateTime.now().add(const Duration(minutes: 29)),
);

class _FakeOrders extends StoreOrderService {
  _FakeOrders(List<StoreOrderItem> orders)
    : _orders = {for (final o in orders) o.id: o};

  final Map<String, StoreOrderItem> _orders;
  final List<String> calls = [];
  StoreRequestException? failPlace;

  @override
  Future<StoreOrderItem> one(String token, String id) async => _orders[id]!;

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async {
    bool onTab(StoreOrderItem o) => switch (tab) {
      StoreOrderTab.newOrders =>
        o.status == StoreOrderStatus.pending ||
            o.status == StoreOrderStatus.priced,
      StoreOrderTab.preparing => o.status == StoreOrderStatus.preparing,
      _ => false,
    };
    return StoreOrderList(orders: _orders.values.where(onTab).toList());
  }

  @override
  Future<StoreOrderItem> changePrice(
    String token,
    String id,
    double goodsPrice, {
    String note = '',
  }) async {
    calls.add('change $id $goodsPrice $note');
    final old = _orders[id]!;
    return _orders[id] = old.status == StoreOrderStatus.priced
        ? _order(
            id,
            old.status,
            price: goodsPrice,
            previous: old.goodsPrice,
            note: note,
          )
        : _order(
            id,
            old.status,
            price: old.goodsPrice,
            change: _change(goodsPrice, note: note),
          );
  }

  @override
  Future<StoreOrderItem> answerPriceChange(
    String token,
    String id, {
    required bool accept,
    double? seenPrice,
  }) async {
    calls.add('${accept ? 'accept' : 'refuse'} $id $seenPrice');
    final old = _orders[id]!;
    return _orders[id] = accept
        ? _order(
            id,
            old.status,
            price: old.priceChange!.goodsPrice,
            previous: old.goodsPrice,
            note: old.priceChange!.note,
          )
        : _order(id, old.status, price: old.goodsPrice);
  }

  @override
  Future<StoreOrderItem> cancelOverPriceChange(String token, String id) async {
    calls.add('cancel $id');
    final old = _orders[id]!;
    return _orders[id] = _order(
      id,
      StoreOrderStatus.cancelled,
      price: old.goodsPrice,
    );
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
    throw failPlace!;
  }
}

class _FakeStores extends StoreService {
  _FakeStores(this.shop);
  final ShopStore shop;

  @override
  Future<ShopStore> store(String token, String id) async => shop;
}

class _FakeChat extends OrderChatService {
  _FakeChat() : super.store('t');

  @override
  Future<Map<String, dynamic>> getChat(String orderId) async => {
    'open': true,
    'role': 'store',
    'status': 'preparing',
    'messages': const <Map<String, dynamic>>[],
  };

  @override
  Future<Map<String, dynamic>> send(
    String orderId, {
    String text = '',
    Uint8List? imageBytes,
    String imageName = 'picture.jpg',
  }) async => const {};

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
  tester.view.physicalSize = const Size(800, 2000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  group('reading the server', () {
    test('a price change, the old price and the open order', () {
      final order = StoreOrderItem.fromJson({
        'id': 'a',
        'status': 'preparing',
        'description': 'x',
        'goodsPrice': 50,
        'previousGoodsPrice': 40,
        'priceNote': 'زدت بيبسي',
        'priceChange': {
          'goodsPrice': 55.5,
          'note': 'زدت كولا',
          'expiresAt': '2026-12-08T10:30:00.000Z',
        },
      });
      expect(order.previousGoodsPrice, 40);
      expect(order.priceNote, 'زدت بيبسي');
      expect(order.priceChange?.goodsPrice, 55.5);
      expect(order.priceChange?.note, 'زدت كولا');
      expect(order.priceChange?.expiresAt, isNotNull);
      expect(order.canChangePrice, isTrue);

      final plain = StoreOrderItem.fromJson({
        'id': 'b',
        'status': 'ready',
        'priceChange': null,
      });
      expect(plain.priceChange, isNull);
      expect(plain.previousGoodsPrice, isNull);
      expect(plain.canChangePrice, isFalse);

      expect(
        ShopStore.fromJson({
          'id': 's',
          'name': 'n',
          'openOrderId': 'o1',
        }).openOrderId,
        'o1',
      );
      expect(
        ShopStore.fromJson({
          'id': 's',
          'name': 'n',
          'openOrderId': null,
        }).openOrderId,
        isNull,
      );
    });
  });

  group('one open order per store', () {
    testWidgets('the store page shows the open order instead of "اطلب"', (
      tester,
    ) async {
      _tallView(tester);
      const shop = ShopStore(
        id: 's1',
        name: 'مطعم الزيتون',
        open: true,
        openOrderId: 'a',
      );
      final orders = _FakeOrders([
        _order('a', StoreOrderStatus.preparing, price: 40),
      ]);
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(
            token: 't',
            store: shop,
            service: _FakeStores(shop),
            orderService: orders,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('shopStoreOpenOrder')), findsOneWidget);
      expect(find.text('عندك طلب مفتوح من هذا المتجر'), findsOneWidget);
      expect(find.byKey(const Key('shopStoreOrderButton')), findsNothing);
      expect(find.byKey(const Key('shopStoreOpenOrderChat')), findsOneWidget);

      await tester.tap(find.byKey(const Key('shopStoreOpenOrderView')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreOrderScreen), findsOneWidget);
    });

    testWidgets('the notice says when a new order is possible, either way', (
      tester,
    ) async {
      _tallView(tester);
      Future<String> body(ShopStore shop) async {
        await tester.pumpWidget(const SizedBox());
        await tester.pumpWidget(
          _app(
            ShopStoreScreen(
              token: 't',
              store: shop,
              service: _FakeStores(shop),
              orderService: _FakeOrders([
                _order('a', StoreOrderStatus.ready, price: 40),
              ]),
            ),
          ),
        );
        await tester.pumpAndSettle();
        return tester
            .widget<Text>(find.byKey(const Key('shopStoreOpenOrderBody')))
            .data!;
      }

      // A store that offers «استلام من المحل»: the open order may be one
      // the customer collects, so the words do not promise a delivery only.
      expect(
        await body(
          const ShopStore(
            id: 's1',
            name: 'مطعم الزيتون',
            open: true,
            openOrderId: 'a',
            pickup: true,
          ),
        ),
        'إن نسيت شيئاً اكتبه للمتجر في محادثة الطلب، وسيعدّل السعر إن لزم. تقدر تطلب من جديد بعد توصيل طلبك أو استلامه.',
      );
      // No pickup there (the feature off, an older server): as it was.
      expect(
        await body(
          const ShopStore(
            id: 's1',
            name: 'مطعم الزيتون',
            open: true,
            openOrderId: 'a',
          ),
        ),
        'إن نسيت شيئاً اكتبه للمتجر في محادثة الطلب، وسيعدّل السعر إن لزم. تقدر تطلب من جديد بعد توصيل طلبك.',
      );
    });

    testWidgets('without one, the order button is there', (tester) async {
      _tallView(tester);
      const shop = ShopStore(id: 's1', name: 'مطعم الزيتون', open: true);
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(
            token: 't',
            store: shop,
            service: _FakeStores(shop),
            orderService: _FakeOrders(const []),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopStoreOpenOrder')), findsNothing);
      expect(find.byKey(const Key('shopStoreOrderButton')), findsOneWidget);
    });

    testWidgets('a refused new order opens the open one', (tester) async {
      _tallView(tester);
      final orders =
          _FakeOrders([_order('a', StoreOrderStatus.preparing, price: 40)])
            ..failPlace = const StoreRequestException(
              'لديك طلب مفتوح من هذا المتجر.',
              code: 'STORE_ORDER_OPEN',
              storeOrderId: 'a',
            );
      await tester.pumpWidget(
        _app(
          StoreOrderFormScreen(
            token: 't',
            store: const ShopStore(id: 's1', name: 'مطعم الزيتون', open: true),
            phone: '0599111222',
            service: orders,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('storeOrderDescription')),
        'شاورما عدد 2 وبيبسي',
      );
      await tester.enterText(
        find.byKey(const Key('storeOrderLocation')),
        'البيرة قرب الدوار',
      );
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();

      expect(orders.calls, ['place']);
      expect(find.byType(StoreOrderScreen), findsOneWidget);
      expect(find.byType(StoreOrderFormScreen), findsNothing);
    });
  });

  group('the store changes its price', () {
    testWidgets('before the customer agreed: it replaces the price', (
      tester,
    ) async {
      _tallView(tester);
      final orders = _FakeOrders([
        _order('a', StoreOrderStatus.priced, price: 40),
      ]);
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            service: orders,
            chatService: _FakeChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('storeOrderChangePrice-a')));
      await tester.pumpAndSettle();
      expect(find.text('السعر الحالي: 40.00 ₪'), findsOneWidget);

      // The same price is not a change.
      await tester.enterText(find.byKey(const Key('priceChangeField')), '40');
      await tester.tap(find.byKey(const Key('priceChangeSend')));
      await tester.pumpAndSettle();
      expect(find.text('هذا هو السعر الحالي. اكتب السعر الجديد.'), findsOne);
      expect(orders.calls, isEmpty);

      await tester.enterText(find.byKey(const Key('priceChangeField')), '٤٥');
      await tester.enterText(
        find.byKey(const Key('priceChangeNote')),
        'زدت بيبسي',
      );
      await tester.tap(find.byKey(const Key('priceChangeSend')));
      await tester.pumpAndSettle();

      expect(orders.calls, ['change a 45.0 زدت بيبسي']);
      expect(find.textContaining('45.00 ₪'), findsWidgets);
      expect(find.byKey(const Key('storeOrderPriceChanged-a')), findsOne);
    });

    testWidgets('after the customer agreed: "جاهز" waits for their answer', (
      tester,
    ) async {
      _tallView(tester);
      final orders = _FakeOrders([
        _order('a', StoreOrderStatus.preparing, price: 40),
      ]);
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            initialTab: StoreOrderTab.preparing,
            service: orders,
            chatService: _FakeChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      ElevatedButton ready() => tester.widget<ElevatedButton>(
        find.byKey(const Key('storeOrderReady-a')),
      );
      expect(ready().onPressed, isNotNull);

      await tester.tap(find.byKey(const Key('storeOrderChangePrice-a')));
      await tester.pumpAndSettle();
      expect(find.text('أرسل للزبون'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('priceChangeField')), '48');
      await tester.tap(find.byKey(const Key('priceChangeSend')));
      await tester.pumpAndSettle();

      expect(orders.calls, ['change a 48.0 ']);
      expect(
        find.byKey(const Key('storeOrderPriceChangePending-a')),
        findsOneWidget,
      );
      expect(ready().onPressed, isNull);
    });

    testWidgets('the chat has "تعديل السعر" too', (tester) async {
      _tallView(tester);
      final orders = _FakeOrders([
        _order('a', StoreOrderStatus.preparing, price: 40),
      ]);
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            initialTab: StoreOrderTab.preparing,
            service: orders,
            chatService: _FakeChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOrderChat-a')));
      await tester.pumpAndSettle();
      expect(find.byType(OrderChatScreen), findsOneWidget);

      await tester.tap(find.byKey(const Key('orderChatChangePrice')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('priceChangeField')), '52');
      await tester.tap(find.byKey(const Key('priceChangeSend')));
      await tester.pumpAndSettle();
      expect(orders.calls, ['change a 52.0 ']);
    });
  });

  group('the customer answers a new price', () {
    testWidgets('the question shows by itself; "موافق" takes it', (
      tester,
    ) async {
      _tallView(tester);
      final orders = _FakeOrders([
        _order(
          'a',
          StoreOrderStatus.preparing,
          price: 40,
          change: _change(46, note: 'زدت ٢ بيبسي'),
        ),
      ]);
      await tester.pumpWidget(
        _app(
          StoreOrderScreen(
            token: 't',
            orderId: 'a',
            service: orders,
            chatService: _FakeChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final dialog = find.byKey(const Key('storePriceChangeDialog'));
      expect(dialog, findsOneWidget);
      expect(
        find.descendant(of: dialog, matching: find.text('40.00 ₪')),
        findsOne,
      );
      expect(
        find.descendant(of: dialog, matching: find.text('46.00 ₪')),
        findsOne,
      );
      expect(
        find.descendant(of: dialog, matching: find.text('السبب: زدت ٢ بيبسي')),
        findsOne,
      );

      expect(
        find.descendant(
          of: dialog,
          matching: find.text('غيّر المتجر السعر مرة أخرى'),
        ),
        findsOne,
      );
      await tester.tap(find.byKey(const Key('storePriceChangeAccept')));
      await tester.pumpAndSettle();

      expect(orders.calls, ['accept a 46.0']);
      expect(dialog, findsNothing);
      expect(find.byKey(const Key('storeOrderPriceChange')), findsNothing);
      expect(find.text('46.00 ₪'), findsOneWidget);
      expect(find.byKey(const Key('storeOrderPriceChanged')), findsOneWidget);
    });

    testWidgets(
      '"ناقش السعر" opens the chat with the new price pinned; "موافق" there takes it',
      (tester) async {
        _tallView(tester);
        final orders = _FakeOrders([
          _order(
            'a',
            StoreOrderStatus.preparing,
            price: 40,
            change: _change(46, note: 'غلي'),
          ),
        ]);
        await tester.pumpWidget(
          _app(
            StoreOrderScreen(
              token: 't',
              orderId: 'a',
              service: orders,
              chatService: _FakeChat(),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('storePriceChangeDiscuss')));
        await tester.pumpAndSettle();

        expect(orders.calls, isEmpty);
        expect(find.byType(OrderChatScreen), findsOneWidget);
        final pinned = find.byKey(const Key('storeChatPinnedPrice'));
        expect(pinned, findsOneWidget);
        expect(
          find.descendant(
            of: pinned,
            matching: find.text('من 40.00 ₪ إلى 46.00 ₪'),
          ),
          findsOne,
        );
        expect(
          find.descendant(of: pinned, matching: find.text('السبب: غلي')),
          findsOne,
        );

        await tester.tap(find.byKey(const Key('storeChatPinnedAccept')));
        await tester.pumpAndSettle();
        expect(orders.calls, ['accept a 46.0']);
        // Answered: the pinned price goes, the chat stays.
        expect(pinned, findsNothing);
        expect(find.byType(OrderChatScreen), findsOneWidget);
      },
    );

    testWidgets(
      '"خلّيه على السعر القديم" from the popup, the card or the chat keeps the agreed price',
      (tester) async {
        _tallView(tester);
        Future<_FakeOrders> open() async {
          final orders = _FakeOrders([
            _order(
              'a',
              StoreOrderStatus.preparing,
              price: 40,
              change: _change(46),
            ),
          ]);
          await tester.pumpWidget(
            _app(
              StoreOrderScreen(
                key: UniqueKey(),
                token: 't',
                orderId: 'a',
                service: orders,
                chatService: _FakeChat(),
              ),
            ),
          );
          await tester.pumpAndSettle();
          return orders;
        }

        // The popup.
        var orders = await open();
        expect(find.text('خلّيه على السعر القديم'), findsWidgets);
        await tester.tap(find.byKey(const Key('storePriceChangeKeep')));
        await tester.pumpAndSettle();
        expect(orders.calls, ['refuse a 46.0']);
        expect(find.text('40.00 ₪'), findsOneWidget);
        expect(find.byKey(const Key('storeOrderPriceChange')), findsNothing);

        // The card, after closing the popup.
        orders = await open();
        await tester.tapAt(const Offset(5, 5));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('storeOrderPriceChangeKeep')));
        await tester.pumpAndSettle();
        expect(orders.calls, ['refuse a 46.0']);

        // The chat's pinned price.
        orders = await open();
        await tester.tap(find.byKey(const Key('storePriceChangeDiscuss')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('storeChatPinnedKeep')));
        await tester.pumpAndSettle();
        expect(orders.calls, ['refuse a 46.0']);
        expect(find.byKey(const Key('storeChatPinnedPrice')), findsNothing);
      },
    );

    testWidgets(
      '"إلغاء الطلب" in the chat asks first, then cancels and goes back to the order',
      (tester) async {
        _tallView(tester);
        final orders = _FakeOrders([
          _order(
            'a',
            StoreOrderStatus.preparing,
            price: 40,
            change: _change(46),
          ),
        ]);
        await tester.pumpWidget(
          _app(
            StoreOrderScreen(
              token: 't',
              orderId: 'a',
              service: orders,
              chatService: _FakeChat(),
            ),
          ),
        );
        await tester.pumpAndSettle();
        // Closed without an answer; the card on the order opens the chat too.
        await tester.tapAt(const Offset(5, 5));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('storeOrderPriceChangeDiscuss')));
        await tester.pumpAndSettle();

        await tester.tap(find.byKey(const Key('storeChatPinnedCancel')));
        await tester.pumpAndSettle();
        expect(find.text('إلغاء الطلب؟'), findsOneWidget);
        // Backing out changes nothing.
        await tester.tap(find.widgetWithText(TextButton, 'إلغاء'));
        await tester.pumpAndSettle();
        expect(orders.calls, isEmpty);

        await tester.tap(find.byKey(const Key('storeChatPinnedCancel')));
        await tester.pumpAndSettle();
        await tester.tap(
          find.descendant(
            of: find.byType(AlertDialog),
            matching: find.byType(ElevatedButton),
          ),
        );
        await tester.pumpAndSettle();
        expect(orders.calls, ['cancel a']);
        expect(find.byType(OrderChatScreen), findsNothing);
        expect(find.byKey(const Key('storeOrderPriceChange')), findsNothing);
      },
    );

    testWidgets('closed without an answer, the card still asks (once)', (
      tester,
    ) async {
      _tallView(tester);
      final orders = _FakeOrders([
        _order('a', StoreOrderStatus.preparing, price: 40, change: _change(46)),
      ]);
      await tester.pumpWidget(
        _app(
          StoreOrderScreen(
            token: 't',
            orderId: 'a',
            service: orders,
            chatService: _FakeChat(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storePriceChangeDialog')), findsNothing);
      expect(find.byKey(const Key('storeOrderPriceChange')), findsOneWidget);

      // Reloading does not ask again for the same change.
      await tester.drag(find.byType(ListView).first, const Offset(0, 400));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storePriceChangeDialog')), findsNothing);

      await tester.tap(find.byKey(const Key('storeOrderPriceChangeAccept')));
      await tester.pumpAndSettle();
      expect(orders.calls, ['accept a 46.0']);
    });
  });
}

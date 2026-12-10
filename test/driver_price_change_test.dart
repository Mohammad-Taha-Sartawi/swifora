// The driver changes the delivery price (the owner, 2026-12-08). After the
// customer accepted the offer the new price waits for the customer's answer
// on its own screen, which opens by itself when the driver asks
// (notification "order_price_change"). Since 2026-12-10: "موافق على السعر
// الجديد", "خلّيه على السعر القديم", or the chat, where the price stays
// pinned with those two, "اختيار سائق آخر" and "إلغاء الطلب".
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/order_price_change_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/offer_service.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/order_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/price_change.dart';

Map<String, dynamic> _order({Map<String, dynamic>? change}) => {
  '_id': 'o1',
  'status': 'accepted',
  'price': 20,
  'priceChange': change,
};

Map<String, dynamic> _change(num price, {String note = ''}) => {
  'price': price,
  'note': note,
  'expiresAt': DateTime.now()
      .toUtc()
      .add(const Duration(minutes: 29))
      .toIso8601String(),
};

class _FakeOrders extends OrderService {
  _FakeOrders(this.order);

  Map<String, dynamic> order;
  final List<String> calls = [];
  Object? failAnswer;

  @override
  Future<Map<String, dynamic>> getOrder(String token, String orderId) async {
    calls.add('get:$orderId');
    return order;
  }

  @override
  Future<Map<String, dynamic>> answerPriceChange(
    String token,
    String orderId, {
    required bool accept,
    double? seenPrice,
  }) async {
    calls.add('answer:$orderId:$accept:$seenPrice');
    final failure = failAnswer;
    if (failure != null) throw failure;
    final change = order['priceChange'] as Map<String, dynamic>;
    order = {
      ...order,
      if (accept) 'price': change['price'],
      if (accept) 'previousPrice': order['price'],
      'priceChange': null,
    };
    return order;
  }
}

class _FakeOffers extends OfferService {
  final List<String> calls = [];

  @override
  Future<void> revokeAcceptance(String token, String orderId) async {
    calls.add('revoke:$orderId');
  }

  @override
  Future<void> cancelOrder(
    String token,
    String orderId, {
    String? reason,
  }) async {
    calls.add('cancel:$orderId:$reason');
  }
}

class _FakeChat extends OrderChatService {
  _FakeChat() : super('t');

  @override
  Future<Map<String, dynamic>> getChat(String orderId) async => {
    'open': true,
    'role': 'customer',
    'status': 'accepted',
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

/// A page with a button that opens the answer screen, as the live event
/// does: it must close itself after the answer.
Widget _host(_FakeOrders service, [_FakeOffers? offers]) => _app(
  Builder(
    builder: (context) => Scaffold(
      body: Center(
        child: ElevatedButton(
          key: const Key('openPriceChange'),
          onPressed: () => Navigator.of(context).push(
            MaterialPageRoute(
              builder: (_) => OrderPriceChangeScreen(
                token: 't',
                orderId: 'o1',
                service: service,
                offerService: offers ?? _FakeOffers(),
                chatService: _FakeChat(),
              ),
            ),
          ),
          child: const Text('open'),
        ),
      ),
    ),
  ),
);

Future<void> _open(
  WidgetTester tester,
  _FakeOrders service, [
  _FakeOffers? offers,
]) async {
  tester.view.physicalSize = const Size(800, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(_host(service, offers));
  await tester.tap(find.byKey(const Key('openPriceChange')));
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  group('the customer answers the driver\'s new price', () {
    testWidgets('it shows both prices and why; "موافق" takes it and closes', (
      tester,
    ) async {
      final service = _FakeOrders(
        _order(change: _change(30, note: 'الطريق أبعد')),
      );
      await _open(tester, service);

      expect(find.byKey(const Key('orderPriceChange')), findsOneWidget);
      expect(find.textContaining('الطريق أبعد'), findsOneWidget);
      expect(find.textContaining('30'), findsWidgets);
      expect(find.textContaining('20'), findsWidgets);

      await tester.tap(find.byKey(const Key('orderPriceChangeAccept')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('answer:o1:true:30.0'));
      expect(find.byType(OrderPriceChangeScreen), findsNothing);
      expect(find.byKey(const Key('openPriceChange')), findsOneWidget);
    });

    testWidgets('"خلّيه على السعر القديم" keeps the accepted price', (
      tester,
    ) async {
      final service = _FakeOrders(_order(change: _change(25)));
      await _open(tester, service);

      expect(find.text('خلّيه على السعر القديم'), findsOneWidget);
      await tester.tap(find.byKey(const Key('orderPriceChangeRefuse')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('answer:o1:false:25.0'));
      expect(service.order['price'], 20);
      expect(find.byType(OrderPriceChangeScreen), findsNothing);
    });

    testWidgets('a failed answer stays on the screen and reloads it', (
      tester,
    ) async {
      final service = _FakeOrders(_order(change: _change(25)))
        ..failAnswer = Exception('لم يعد هناك سعر جديد بانتظار ردك.');
      await _open(tester, service);

      await tester.tap(find.byKey(const Key('orderPriceChangeAccept')));
      await tester.pumpAndSettle();
      expect(find.byType(OrderPriceChangeScreen), findsOneWidget);
      expect(service.calls.where((c) => c == 'get:o1').length, 2);
    });

    testWidgets('the chat keeps the new price pinned; "موافق" there takes it', (
      tester,
    ) async {
      final service = _FakeOrders(_order(change: _change(30, note: 'زحمة')));
      await _open(tester, service);

      await tester.tap(find.byKey(const Key('orderPriceChangeDiscuss')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('orderChatPinnedPrice')), findsOneWidget);
      expect(find.textContaining('زحمة'), findsOneWidget);
      expect(
        find.byKey(const Key('orderChatPinnedOtherDriver')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('orderChatPinnedCancel')), findsOneWidget);

      await tester.tap(find.byKey(const Key('orderChatPinnedAccept')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('answer:o1:true:30.0'));
      // The answer is in: the pin goes, the chat stays open.
      expect(find.byKey(const Key('orderChatPinnedPrice')), findsNothing);
    });

    testWidgets('"خلّيه على السعر القديم" in the chat keeps the price', (
      tester,
    ) async {
      final service = _FakeOrders(_order(change: _change(30)));
      await _open(tester, service);
      await tester.tap(find.byKey(const Key('orderPriceChangeDiscuss')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('orderChatPinnedKeep')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('answer:o1:false:30.0'));
      expect(service.order['price'], 20);
      expect(find.byKey(const Key('orderChatPinnedPrice')), findsNothing);
    });

    testWidgets('"اختيار سائق آخر" asks first, then goes back to the orders', (
      tester,
    ) async {
      final service = _FakeOrders(_order(change: _change(30)));
      final offers = _FakeOffers();
      await _open(tester, service, offers);
      await tester.tap(find.byKey(const Key('orderPriceChangeDiscuss')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('orderChatPinnedOtherDriver')));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
      await tester.tap(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.text('اختيار سائق آخر'),
        ),
      );
      await tester.pumpAndSettle();
      expect(offers.calls, ['revoke:o1']);
      expect(find.byType(OrderPriceChangeScreen), findsNothing);
      expect(find.byKey(const Key('openPriceChange')), findsOneWidget);
    });

    testWidgets('"إلغاء الطلب" in the chat asks why, then cancels', (
      tester,
    ) async {
      final service = _FakeOrders(_order(change: _change(30)));
      final offers = _FakeOffers();
      await _open(tester, service, offers);
      await tester.tap(find.byKey(const Key('orderPriceChangeDiscuss')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('orderChatPinnedCancel')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('cancelOrderReasonDialog')), findsOneWidget);
      // Backing out cancels nothing.
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      expect(offers.calls, isEmpty);
      expect(find.byKey(const Key('orderChatPinnedPrice')), findsOneWidget);
    });

    testWidgets('with nothing waiting it says so, without buttons', (
      tester,
    ) async {
      await _open(tester, _FakeOrders(_order()));
      expect(find.byKey(const Key('orderPriceChangeNone')), findsOneWidget);
      expect(find.byKey(const Key('orderPriceChangeAccept')), findsNothing);
    });
  });

  group('the router', () {
    test('order_price_change opens the answer screen, once', () {
      final page = NotificationRouter.pageFor(
        type: 'order_price_change',
        orderId: 'o1',
        token: 't',
      );
      expect(page, isA<OrderPriceChangeScreen>());
      expect((page as OrderPriceChangeScreen).orderId, 'o1');
      expect(
        NotificationRouter.liveTagFor('order_price_change', 'o1'),
        'order_price:o1',
      );
      expect(
        NotificationRouter.customerLiveTypes,
        contains('order_price_change'),
      );
    });

    test('a changed offer opens the offers of its order', () {
      expect(
        NotificationRouter.customerOrderTypes,
        contains('offer_price_changed'),
      );
      expect(
        NotificationRouter.liveTagFor('offer_price_changed', 'o1'),
        'offers:o1',
      );
    });

    test('the driver hears the answer on the order', () {
      expect(
        NotificationRouter.providerOrderTypes,
        containsAll(['order_price_accepted', 'order_price_refused']),
      );
    });
  });

  group('the price field', () {
    test('Arabic digits, the driver\'s minimum and maximum', () {
      expect(parsePriceInput('٢٥', min: 9, max: 100000), 25);
      expect(parsePriceInput('12٫5', min: 9, max: 100000), 12.5);
      expect(parsePriceInput('8', min: 9, max: 100000), isNull);
      expect(parsePriceInput('100001', min: 9, max: 100000), isNull);
      expect(parsePriceInput('abc', max: 100000), isNull);
    });
  });
}

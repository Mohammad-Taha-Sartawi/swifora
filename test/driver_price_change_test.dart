// The driver changes the delivery price (the owner, 2026-12-08). After the
// customer accepted the offer the new price waits for the customer's
// "موافق" / "لا، خليه" on its own screen, which opens by itself when the
// driver asks (notification "order_price_change").
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/order_price_change_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/notification_router.dart';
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
  }) async {
    calls.add('answer:$orderId:$accept');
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
Widget _host(_FakeOrders service) => _app(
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
              ),
            ),
          ),
          child: const Text('open'),
        ),
      ),
    ),
  ),
);

Future<void> _open(WidgetTester tester, _FakeOrders service) async {
  tester.view.physicalSize = const Size(800, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(_host(service));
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
      expect(service.calls, contains('answer:o1:true'));
      expect(find.byType(OrderPriceChangeScreen), findsNothing);
      expect(find.byKey(const Key('openPriceChange')), findsOneWidget);
    });

    testWidgets('"لا، خليه" keeps the accepted price', (tester) async {
      final service = _FakeOrders(_order(change: _change(25)));
      await _open(tester, service);

      await tester.tap(find.byKey(const Key('orderPriceChangeRefuse')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('answer:o1:false'));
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

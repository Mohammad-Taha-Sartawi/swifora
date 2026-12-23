// Every order card reads the same (the owner, 2026-12-08): what it is,
// the way from pick-up to delivery, what was asked for, the goods price to
// collect, and the person. The store's map link is not in the text any
// more; its card opens the way.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/order_card_parts.dart';

const _storeOrder = <String, dynamic>{
  '_id': 'o1',
  'type': 'product',
  'storeOrderId': 's1',
  'storeName': 'nimer',
  'storeItems': 'ثصقثصق',
  'description': 'طلبية من متجر «nimer» (بيت لحم):\nثصقثصق\nثمن البضاعة 350 ₪',
  'goodsPrice': 350,
  'area': 'Bethlehem',
  'location': 'قرب البلدية',
  'store': {
    'name': 'nimer',
    'phone': '0569571995',
    'area': 'Bethlehem',
    'publicId': '2767081944',
    'verified': true,
    'location': {'lat': 31.90143, 'lng': 35.19502},
  },
  'customerId': {
    'fullName': 'remo',
    'publicId': '3530889202',
    'accountVerified': false,
  },
};

const _plainOrder = <String, dynamic>{
  '_id': 'o2',
  'type': 'goods',
  'description': 'كرتونة كتب',
  'area': 'Al-Bireh',
  'location': 'شارع القدس',
};

Widget _app(Widget child) => BlocProvider(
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
    home: Scaffold(body: SingleChildScrollView(child: child)),
  ),
);

Widget _card(Map<String, dynamic> order, {bool forDriver = true}) => Builder(
  builder: (context) => Column(
    children: [
      OrderCardHeader(order: order),
      OrderRoute(order: order, storeActions: forDriver),
      OrderItemsBox(order: order),
      GoodsPriceStrip(order: order, forDriver: forDriver),
      if (forDriver) OrderPersonRow.customerOf(context, order),
    ],
  ),
);

void main() {
  testWidgets('a store order for its driver: from the store to the customer', (
    tester,
  ) async {
    await tester.pumpWidget(_app(_card(_storeOrder)));

    expect(find.text('طلبية من متجر'), findsOneWidget);
    expect(find.text('الاستلام من'), findsOneWidget);
    expect(find.text('التوصيل إلى'), findsOneWidget);
    expect(find.text('قرب البلدية'), findsOneWidget);
    expect(find.byKey(const Key('storeContactCall')), findsOneWidget);
    expect(find.byKey(const Key('directionsToStore')), findsOneWidget);

    // Only what the customer asked for, apart from the store and price.
    expect(find.text('الطلبية'), findsOneWidget);
    expect(find.text('ثصقثصق'), findsOneWidget);
    expect(find.textContaining('ثمن البضاعة 350.00 ₪'), findsOneWidget);
    expect(
      find.text('تدفعه للمتجر، وتأخذه من الزبون مع أجرتك'),
      findsOneWidget,
    );

    // The pick-up stop comes before the delivery stop.
    final pickup = tester.getTopLeft(find.text('الاستلام من')).dy;
    final delivery = tester.getTopLeft(find.text('التوصيل إلى')).dy;
    expect(pickup, lessThan(delivery));

    expect(find.text('remo'), findsOneWidget);
    expect(find.text('ID 3530889202'), findsOneWidget);
  });

  testWidgets('the customer sees the store without its buttons', (
    tester,
  ) async {
    final order = Map<String, dynamic>.from(_storeOrder)..remove('store');
    await tester.pumpWidget(_app(_card(order, forDriver: false)));

    expect(find.text('nimer'), findsOneWidget);
    expect(find.byKey(const Key('storeContactCall')), findsNothing);
    expect(find.byKey(const Key('directionsToStore')), findsNothing);
    expect(find.text('تدفعه للسائق مع أجرة التوصيل'), findsOneWidget);
  });

  testWidgets('an order not from a store: no pick-up stop, no goods price', (
    tester,
  ) async {
    await tester.pumpWidget(_app(_card(_plainOrder)));

    expect(find.text('الاستلام من'), findsNothing);
    expect(find.text('التوصيل إلى'), findsOneWidget);
    expect(find.text('شارع القدس'), findsOneWidget);
    expect(find.text('كرتونة كتب'), findsOneWidget);
    expect(find.byKey(const Key('goodsPrice:o2')), findsNothing);
  });

  test('an older store order without its items shows the description', () {
    final older = Map<String, dynamic>.from(_storeOrder)
      ..remove('storeItems')
      ..['description'] =
          'طلبية من متجر «nimer» (بيت لحم):\nكيلو لبنة\nربطة خبز\n'
          'ثمن البضاعة 350 ₪: يدفعه السائق للمتجر عند الاستلام.\n'
          'موقع المتجر: https://www.google.com/maps/search/?api=1&query=1,2';
    expect(OrderCardParts.itemsOf(older), 'كيلو لبنة\nربطة خبز');
    expect(OrderCardParts.itemsOf(_plainOrder), 'كرتونة كتب');
    expect(OrderCardParts.goodsPriceOf(_plainOrder), isNull);
    expect(OrderCardParts.goodsPriceOf(_storeOrder), 350);
  });
}

// The new order form, one per type (the owner, 2026-12-18): a product asks
// what and from which shop; a ride asks from where, to where and how many;
// goods ask from where, to where, what, how big and whether loading help is
// wanted. Drivers on older apps read it all in the description.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/create_order_screen.dart';
import 'package:swifora/services/order_form.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/order_card_parts.dart';

import 'ux03_screen_harness.dart';

Widget _cardApp(Widget child) => BlocProvider(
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

void main() {
  group('the answers', () {
    test('a ride is written out for older drivers, and sent apart', () {
      const form = OrderForm(
        type: 'people',
        details: 'شنطتين',
        location: 'رام الله، المنارة',
        pickup: 'البيرة، شارع القدس',
        pickupPoint: {'lat': 31.9, 'lng': 35.2},
        passengers: 4,
        vehicleKind: 'public',
      );
      expect(
        form.description,
        'من: البيرة، شارع القدس\nإلى: رام الله، المنارة\n'
        'عدد الركاب: 4 أو أكثر\nنوع المركبة: مركبة عمومية\nملاحظة: شنطتين',
      );
      expect(form.fields, {
        'details': 'شنطتين',
        'pickup': 'البيرة، شارع القدس',
        'pickupPoint': {'lat': 31.9, 'lng': 35.2},
        'passengers': 4,
        'vehicleKind': 'public',
      });
    });

    test('goods: what, how big, loading help', () {
      const form = OrderForm(
        type: 'goods',
        details: 'ثلاجة',
        location: 'نابلس',
        pickup: 'جنين',
        goodsSize: 'large',
        loadingHelp: true,
      );
      expect(form.description, contains('البضاعة: ثلاجة'));
      expect(form.description, contains('الحجم: كبيرة (بدها سيارة كبيرة)'));
      expect(form.description, contains('بدّه مساعدة بالتحميل'));
      expect(form.fields['goodsSize'], 'large');
      expect(form.fields['loadingHelp'], isTrue);
      expect(form.fields.containsKey('passengers'), isFalse);
      expect(form.fields.containsKey('pickupPoint'), isFalse);
    });

    test('a product: the words, then the shop', () {
      const form = OrderForm(
        type: 'product',
        details: 'دوا للرشح',
        location: 'الطيرة',
        shopName: 'صيدلية الشفاء',
      );
      expect(form.description, 'دوا للرشح\nمن محل: صيدلية الشفاء');
      expect(form.fields, {
        'details': 'دوا للرشح',
        'shopName': 'صيدلية الشفاء',
      });
    });
  });

  group('the form', () {
    late Ux03Harness harness;

    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
    });
    tearDown(() => harness.dispose());

    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    Future<void> open(WidgetTester tester) async {
      await tester.pumpWidget(
        harness.app(
          CreateOrderScreen(user: Ux03Harness.customer, token: 't'),
          themeMode: ThemeMode.light,
          locale: const Locale('ar'),
        ),
      );
      await settle(tester);
    }

    Future<void> tapOn(WidgetTester tester, Finder finder) async {
      await tester.ensureVisible(finder);
      await settle(tester);
      await tester.tap(finder);
      await settle(tester);
    }

    Future<void> type(WidgetTester tester, String key, String text) async {
      final field = find.byKey(Key(key));
      await tester.ensureVisible(field);
      await tester.enterText(field, text);
      await settle(tester);
    }

    Future<void> send(WidgetTester tester) async {
      final button = find.byKey(const Key('submitOrderButton'));
      await tester.ensureVisible(button);
      await settle(tester);
      ScaffoldMessenger.of(tester.element(button)).clearSnackBars();
      await settle(tester);
      await tester.tap(button);
      await settle(tester);
    }

    testWidgets('a ride asks from where, to where and how many', (
      tester,
    ) async {
      await open(tester);
      await tapOn(tester, find.text('طلب توصيل أشخاص'));

      expect(find.text('من وين بدك تطلع؟ *'), findsOneWidget);
      expect(find.text('لوين رايح؟ *'), findsOneWidget);
      expect(find.text('كم راكب؟ *'), findsOneWidget);
      expect(find.byKey(const Key('pickupPinCard')), findsOneWidget);
      expect(find.byKey(const Key('dropoffPinCard')), findsOneWidget);
      // Nothing about bringing things.
      expect(find.byKey(const Key('orderShopField')), findsNothing);
      expect(find.byKey(const Key('frequentItemsSection')), findsNothing);

      await type(tester, 'orderPickupField', 'البيرة، شارع القدس');
      await type(tester, 'orderLocationField', 'رام الله، المنارة');
      await type(tester, 'orderPhoneField', '0599123456');

      // Not sent before how many ride is chosen.
      await send(tester);
      expect(harness.api.createdOrders, isEmpty);
      expect(find.text('اختار كم راكب.'), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('orderPassengers:2')));
      await type(tester, 'orderDescriptionField', 'شنطتين');

      // Nor before the kind of car (the owner, 2026-12-21).
      expect(find.text('شو نوع المركبة؟ *'), findsOneWidget);
      await send(tester);
      expect(harness.api.createdOrders, isEmpty);
      expect(find.text('اختار نوع المركبة.'), findsOneWidget);
      expect(find.text('الاثنين معاً'), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('orderVehicleKind:any')));
      await send(tester);

      final sent = harness.api.createdOrders.single;
      expect(sent['vehicleKind'], 'any');
      expect(sent['description'], contains('نوع المركبة: عمومية أو خاصة'));
      expect(sent['type'], 'people');
      expect(sent['pickup'], 'البيرة، شارع القدس');
      expect(sent['location'], 'رام الله، المنارة');
      expect(sent['passengers'], 2);
      expect(sent['details'], 'شنطتين');
      expect(sent['description'], startsWith('من: البيرة، شارع القدس'));
      expect(sent.containsKey('goodsSize'), isFalse);
    });

    testWidgets('goods ask what, how big and loading help', (tester) async {
      await open(tester);
      await tapOn(tester, find.text('طلب نقل بضاعة'));

      expect(find.text('من وين نحمّل؟ *'), findsOneWidget);
      expect(find.text('لوين نوصّلها؟ *'), findsOneWidget);
      expect(find.text('شو البضاعة؟ *'), findsOneWidget);

      await type(tester, 'orderPickupField', 'جنين');
      await type(tester, 'orderLocationField', 'نابلس');
      await type(tester, 'orderDescriptionField', 'ثلاجة');
      await type(tester, 'orderPhoneField', '0599123456');
      await send(tester);
      expect(harness.api.createdOrders, isEmpty);
      expect(find.text('اختار حجم البضاعة.'), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('orderGoodsSize:large')));
      await tapOn(tester, find.byKey(const Key('orderLoadingHelp')));
      await send(tester);

      final sent = harness.api.createdOrders.single;
      expect(sent['type'], 'goods');
      expect(sent['goodsSize'], 'large');
      expect(sent['loadingHelp'], isTrue);
      expect(sent.containsKey('vehicleKind'), isFalse);
      expect(sent['details'], 'ثلاجة');
      expect(sent['pickup'], 'جنين');
    });

    testWidgets('a product asks what, and the shop is optional', (
      tester,
    ) async {
      await open(tester);
      await tapOn(tester, find.text('طلب منتج'));

      expect(find.text('شو بدك نجيبلك؟ *'), findsOneWidget);
      expect(find.text('من أي محل؟ (اختياري)'), findsOneWidget);
      expect(find.text('لوين نوصّله؟ *'), findsOneWidget);
      expect(find.byKey(const Key('orderPickupField')), findsNothing);
      expect(find.byKey(const Key('pickupPinCard')), findsNothing);

      await type(tester, 'orderDescriptionField', 'دوا للرشح');
      await type(tester, 'orderShopField', 'صيدلية الشفاء');
      await type(tester, 'orderLocationField', 'الطيرة');
      await type(tester, 'orderPhoneField', '0599123456');
      await send(tester);

      final sent = harness.api.createdOrders.single;
      expect(sent['shopName'], 'صيدلية الشفاء');
      expect(sent['description'], 'دوا للرشح\nمن محل: صيدلية الشفاء');
      expect(sent.containsKey('pickup'), isFalse);
    });
  });

  group('the order card', () {
    const ride = <String, dynamic>{
      '_id': 'r1',
      'type': 'people',
      'description': 'من: البيرة\nإلى: رام الله\nعدد الركاب: 3',
      'details': '',
      'pickup': 'البيرة، شارع القدس',
      'passengers': 3,
      'area': 'Ramallah',
      'location': 'رام الله، المنارة',
    };

    testWidgets('a driver pricing a ride sees from, to and how many', (
      tester,
    ) async {
      await tester.pumpWidget(
        _cardApp(
          const Column(
            children: [
              OrderRoute(order: ride, storeActions: true),
              OrderItemsBox(order: ride),
            ],
          ),
        ),
      );
      expect(find.text('الاستلام من'), findsOneWidget);
      expect(find.text('البيرة، شارع القدس'), findsOneWidget);
      expect(find.text('رام الله، المنارة'), findsOneWidget);
      expect(find.text('الركاب: 3'), findsOneWidget);
      // The written-out text is for older apps only.
      expect(find.textContaining('من: البيرة'), findsNothing);
      // No exact point before the offer is accepted: no way there.
      expect(find.byKey(const Key('directionsToPickup')), findsNothing);

      final pickup = tester.getTopLeft(find.text('الاستلام من')).dy;
      final delivery = tester.getTopLeft(find.text('التوصيل إلى')).dy;
      expect(pickup, lessThan(delivery));
    });

    testWidgets('its driver gets the way to the pick-up', (tester) async {
      final order = {
        ...ride,
        'pickupPoint': {'lat': 31.9, 'lng': 35.21},
      };
      await tester.pumpWidget(
        _cardApp(OrderRoute(order: order, storeActions: true)),
      );
      expect(find.byKey(const Key('directionsToPickup')), findsOneWidget);
      expect(find.text('الطريق لمكان الاستلام'), findsOneWidget);
    });

    testWidgets('goods show the size and loading help', (tester) async {
      await tester.pumpWidget(
        _cardApp(
          const OrderItemsBox(
            order: {
              '_id': 'g1',
              'type': 'goods',
              'description': 'من: جنين\nإلى: نابلس\nالبضاعة: ثلاجة',
              'details': 'ثلاجة',
              'goodsSize': 'medium',
              'loadingHelp': true,
            },
          ),
        ),
      );
      expect(find.text('الحجم: وسط'), findsOneWidget);
      expect(find.text('بدّه مساعدة بالتحميل'), findsOneWidget);
      expect(find.text('ثلاجة'), findsOneWidget);
    });

    testWidgets('an order from an older app reads as before', (tester) async {
      await tester.pumpWidget(
        _cardApp(
          const OrderItemsBox(
            order: {'_id': 'p1', 'type': 'product', 'description': 'خبز'},
          ),
        ),
      );
      expect(find.text('خبز'), findsOneWidget);
      expect(find.byKey(const Key('orderFacts:p1')), findsNothing);
    });
  });
}

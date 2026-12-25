// «عدّل الطلب» (the owner, 2026-12-20): after sending, the customer opens
// the order, sees it, and changes what it asks for until someone answers:
// a drivers' order until the first price offer, a store order until the
// store answers. The address stays. Drivers pricing it see the change at
// once; the store sees «الزبون عدّل طلبه».
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/offer/offer_bloc.dart';
import 'package:swifora/screens/order_edit_screen.dart';
import 'package:swifora/screens/order_offers_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/submit_offer_screen.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_cart_parts.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _driverOrder(
  String status, {
  Map<String, dynamic>? more,
}) => {
  '_id': 'order-1',
  'type': 'product',
  'status': status,
  'description': 'Bread\nمن محل: Abu Ali',
  'details': 'Bread',
  'shopName': 'Abu Ali',
  'location': 'Main street',
  'createdAt': DateTime.now().toIso8601String(),
  ...?more,
};

Map<String, dynamic> _offer(String id) => {
  '_id': id,
  'orderId': 'order-1',
  'providerId': {'_id': 'driver-$id', 'fullName': 'Driver $id'},
  'price': 20,
  'estimatedTime': 15,
  'status': 'pending',
  'createdAt': DateTime.now().toIso8601String(),
  'expiresAt': DateTime.now().add(const Duration(minutes: 3)).toIso8601String(),
};

const _shawarma = StoreCartLine(
  itemId: 'i1',
  name: 'شاورما دجاج',
  unitPrice: 20,
  quantity: 1,
  lineTotal: 20,
);
const _cola = StoreCartLine(
  itemId: 'i2',
  name: 'كولا',
  unitPrice: 4,
  quantity: 2,
  lineTotal: 8,
);

StoreOrderItem _storeOrder({
  StoreOrderStatus status = StoreOrderStatus.pending,
  bool cart = true,
  String description = '1 × شاورما دجاج\n2 × كولا',
  double total = 28,
  DateTime? customerEditedAt,
}) => StoreOrderItem(
  id: 'so1',
  status: status,
  description: description,
  location: 'البيرة',
  storeId: 's1',
  storeName: 'مطعم الزيتون',
  customerName: 'أحمد',
  isCart: cart,
  cartLines: cart ? const [_shawarma, _cola] : const [],
  listTotal: cart ? total : null,
  customerTotal: cart ? total : null,
  customerEditedAt: customerEditedAt,
);

class _FakeStoreOrders extends StoreOrderService {
  _FakeStoreOrders(this.order);

  StoreOrderItem order;
  final List<Map<String, Object?>> edits = [];

  @override
  Future<StoreOrderItem> one(String token, String id) async => order;

  @override
  Future<StoreOrderItem> editMine(
    String token,
    String id, {
    Map<int, double>? keep,
    Map<String, double> add = const {},
    double? seenTotal,
    String? description,
  }) async {
    edits.add({
      'keep': keep,
      'add': add,
      'seenTotal': seenTotal,
      'description': description,
    });
    return order = _storeOrder(
      cart: order.isCart,
      description: description ?? order.description,
      total: 44,
      customerEditedAt: DateTime.now(),
    );
  }
}

class _FakeMenu extends StoreCatalogService {
  @override
  Future<List<StoreCatalogCategory>> menu(
    String token,
    String storeId,
  ) async => const [
    StoreCatalogCategory(
      id: 'c1',
      name: 'وجبات',
      items: [
        StoreCatalogItem(id: 'i2', categoryId: 'c1', name: 'كولا', price: 4),
        StoreCatalogItem(
          id: 'i3',
          categoryId: 'c1',
          name: 'فلافل',
          price: 6,
          status: StoreItemStatus.soldOut,
        ),
      ],
    ),
  ];
}

Widget _storeApp(Widget home) => BlocProvider(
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

void main() {
  group('a drivers\' order', () {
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

    Future<void> openOffers(WidgetTester tester) async {
      await tester.pumpWidget(
        harness.app(
          Builder(
            builder: (context) => Scaffold(
              body: Center(
                child: ElevatedButton(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const OrderOffersScreen(
                        token: 'test-token',
                        orderId: 'order-1',
                      ),
                    ),
                  ),
                  child: const Text('home'),
                ),
              ),
            ),
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.tap(find.text('home'));
      await settle(tester);
    }

    Future<void> leave(WidgetTester tester) async {
      while (find.byType(OrderOffersScreen).evaluate().isNotEmpty) {
        tester.state<NavigatorState>(find.byType(Navigator).first).pop();
        await settle(tester);
      }
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 1));
    }

    testWidgets('is edited before any offer; the address stays', (
      tester,
    ) async {
      harness.api.customerOrders = [_driverOrder('pending')];
      harness.api.offersByOrder = {'order-1': []};
      await openOffers(tester);

      expect(find.byKey(const Key('offersEditOrder')), findsOneWidget);
      expect(find.byKey(const Key('offersCancelOrder')), findsOneWidget);
      await tester.tap(find.byKey(const Key('offersEditOrder')));
      await settle(tester);
      expect(find.byType(OrderEditScreen), findsOneWidget);
      expect(find.text('To: Main street'), findsOneWidget);

      // Nothing written: not sent.
      await tester.enterText(find.byKey(const Key('orderEditDetails')), ' ');
      await tester.tap(find.byKey(const Key('orderEditSave')));
      await settle(tester);
      expect(harness.api.editedOrders, isEmpty);

      await tester.enterText(
        find.byKey(const Key('orderEditDetails')),
        'Bread and milk',
      );
      await tester.enterText(find.byKey(const Key('orderEditShop')), 'Saada');
      await tester.tap(find.byKey(const Key('orderEditSave')));
      await settle(tester);

      expect(harness.api.editedOrders, hasLength(1));
      final sent = harness.api.editedOrders.single;
      expect(sent['orderId'], 'order-1');
      expect(sent['description'], 'Bread and milk\nمن محل: Saada');
      expect(sent['details'], 'Bread and milk');
      expect(sent['shopName'], 'Saada');
      expect(
        sent.containsKey('location'),
        isFalse,
        reason: 'the address stays',
      );
      expect(sent.containsKey('pickup'), isFalse);
      // Back on the order, the new words shown.
      expect(find.byType(OrderEditScreen), findsNothing);
      final summary = find.byKey(const Key('offersOrderSummary'));
      expect(
        find.descendant(
          of: summary,
          matching: find.textContaining('Bread and milk'),
        ),
        findsWidgets,
      );
      await leave(tester);
    });

    testWidgets('a ride keeps from where; how many ride changes', (
      tester,
    ) async {
      harness.api.customerOrders = [
        _driverOrder(
          'pending',
          more: {
            'type': 'people',
            'details': '',
            'shopName': '',
            'pickup': 'Roundabout',
            'passengers': 1,
            'vehicleKind': 'public',
            'description': 'من: Roundabout\nإلى: Main street\nعدد الركاب: 1',
          },
        ),
      ];
      harness.api.offersByOrder = {'order-1': []};
      await openOffers(tester);
      await tester.tap(find.byKey(const Key('offersEditOrder')));
      await settle(tester);
      expect(find.byKey(const Key('orderEditShop')), findsNothing);
      await tester.tap(find.byKey(const Key('orderEditPassengers:3')));
      await settle(tester);
      // The kind of car may change too (the owner, 2026-12-21).
      await tester.ensureVisible(
        find.byKey(const Key('orderEditVehicleKind:private')),
      );
      await tester.tap(find.byKey(const Key('orderEditVehicleKind:private')));
      await settle(tester);
      await tester.tap(find.byKey(const Key('orderEditSave')));
      await settle(tester);
      final sent = harness.api.editedOrders.single;
      expect(sent['passengers'], 3);
      expect(sent['vehicleKind'], 'private');
      expect(
        sent['description'],
        'من: Roundabout\nإلى: Main street\nعدد الركاب: 3\nنوع المركبة: مركبة خاصة',
      );
      expect(sent.containsKey('pickup'), isFalse);
      await leave(tester);
    });

    testWidgets('no edit once an offer came, nor for a store\'s order', (
      tester,
    ) async {
      harness.api.customerOrders = [_driverOrder('offered')];
      harness.api.offersByOrder = {
        'order-1': [_offer('of-1')],
      };
      await openOffers(tester);
      expect(find.text('Driver of-1'), findsOneWidget);
      expect(find.byKey(const Key('offersEditOrder')), findsNothing);
      expect(find.byKey(const Key('offersCancelOrder')), findsOneWidget);
      await leave(tester);

      harness.api.customerOrders = [
        _driverOrder('pending', more: {'storeOrderId': 'so1'}),
      ];
      harness.api.offersByOrder = {'order-1': []};
      await openOffers(tester);
      expect(find.byKey(const Key('offersOrderSummary')), findsOneWidget);
      expect(find.byKey(const Key('offersEditOrder')), findsNothing);
      await leave(tester);
    });

    testWidgets('a driver pricing it sees the change at once', (tester) async {
      await tester.pumpWidget(
        harness.app(
          BlocProvider(
            create: (_) => OfferBloc(),
            child: SubmitOfferScreen(
              token: 'test-token',
              orderId: 'order-1',
              order: _driverOrder('pending'),
            ),
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await settle(tester);
      expect(find.textContaining('Bread'), findsWidgets);
      expect(find.textContaining('Bread and milk'), findsNothing);

      // Another order's edit changes nothing here.
      SocketService.instance.debugReceiveNewOrder({
        '_id': 'order-2',
        'edited': true,
        'description': 'Something else',
        'details': 'Something else',
      });
      await settle(tester);
      expect(find.textContaining('Something else'), findsNothing);

      SocketService.instance.debugReceiveNewOrder({
        '_id': 'order-1',
        'edited': true,
        'type': 'product',
        'description': 'Bread and milk\nمن محل: Saada',
        'details': 'Bread and milk',
        'shopName': 'Saada',
        'location': 'Main street',
      });
      await settle(tester);
      expect(find.textContaining('Bread and milk'), findsWidgets);
      expect(
        find.text('The customer edited the order; read it again.'),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 5));
    });
  });

  group('a store order', () {
    testWidgets('a list order goes back to its lines; the store is told', (
      tester,
    ) async {
      final service = _FakeStoreOrders(_storeOrder());
      await tester.pumpWidget(
        _storeApp(
          StoreOrderScreen(
            token: 't',
            orderId: 'so1',
            service: service,
            catalogService: _FakeMenu(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final edit = find.byKey(const Key('storeOrderEdit'));
      await tester.scrollUntilVisible(
        edit,
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.ensureVisible(edit);
      await tester.pumpAndSettle();
      await tester.tap(edit);
      await tester.pumpAndSettle();

      expect(find.byType(StoreCartEditSheet), findsOneWidget);
      expect(find.text('عدّل طلبك'), findsOneWidget);
      // Only what can be ordered now is offered to add.
      expect(find.byKey(const Key('storeCartEditAdd-i2')), findsOneWidget);
      expect(find.byKey(const Key('storeCartEditAdd-i3')), findsNothing);

      // One more shawarma, no cola.
      final shawarma = find.byKey(const Key('storeCartEditLine-0'));
      final cola = find.byKey(const Key('storeCartEditLine-1'));
      await tester.tap(
        find.descendant(
          of: shawarma,
          matching: find.byIcon(Icons.add_circle_outline),
        ),
      );
      for (var i = 0; i < 2; i++) {
        await tester.tap(
          find.descendant(
            of: cola,
            matching: find.byIcon(Icons.remove_circle_outline),
          ),
        );
        await tester.pump();
      }
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCartEditAbove')), findsNothing);
      await tester.tap(find.byKey(const Key('storeCartEditSend')));
      await tester.pumpAndSettle();

      expect(service.edits, hasLength(1));
      expect(service.edits.single['keep'], {0: 2.0});
      expect(service.edits.single['seenTotal'], 28);
      expect(find.text('تم تعديل طلبك'), findsOneWidget);
    });

    testWidgets('a written order changes its words', (tester) async {
      final service = _FakeStoreOrders(
        _storeOrder(cart: false, description: 'كولا'),
      );
      await tester.pumpWidget(
        _storeApp(
          StoreOrderScreen(token: 't', orderId: 'so1', service: service),
        ),
      );
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const Key('storeOrderEdit')),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.tap(find.byKey(const Key('storeOrderEdit')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('storeOrderEditText')),
        'كولا وشيبس',
      );
      await tester.pump();
      await tester.tap(find.byKey(const Key('storeOrderEditSave')));
      await tester.pumpAndSettle();
      expect(service.edits.single['description'], 'كولا وشيبس');
      expect(service.edits.single['keep'], isNull);
      expect(find.text('كولا وشيبس'), findsOneWidget);
    });

    testWidgets('no edit once the store answered', (tester) async {
      final service = _FakeStoreOrders(
        _storeOrder(status: StoreOrderStatus.preparing),
      );
      await tester.pumpWidget(
        _storeApp(
          StoreOrderScreen(token: 't', orderId: 'so1', service: service),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeOrderEdit')), findsNothing);
    });
  });
}

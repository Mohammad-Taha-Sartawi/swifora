// «سلة محفوظة لكل متجر» (the owner, 2026-12-23): the customer's cart at a
// store is still there when they come back, also after the app was closed;
// what the store changed meanwhile is fixed and said; an order sent,
// «إفراغ السلة» and signing out forget it.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/services/insurance_service.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_cart.dart';
import 'package:swifora/services/store_cart_storage.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';

import 'ux03_screen_harness.dart';

String _tokenOf(String id) {
  String part(Object value) =>
      base64Url.encode(utf8.encode(jsonEncode(value))).replaceAll('=', '');
  return '${part({'alg': 'none'})}.${part({'id': id, 'role': 'customer'})}.x';
}

const _extras = StoreOptionGroup(
  id: 'g1',
  name: 'Extras',
  max: 2,
  options: [
    StoreItemOption(id: 'cheese', name: 'Cheese', price: 2),
    StoreItemOption(id: 'fries', name: 'Fries', price: 3),
  ],
);

StoreCatalogItem _item(
  String id,
  String name,
  double price, {
  bool byWeight = false,
  bool soldOut = false,
  List<StoreOptionGroup> groups = const [],
  StoreItemDeal? deal,
}) => StoreCatalogItem(
  id: id,
  categoryId: 'c1',
  name: name,
  price: price,
  byWeight: byWeight,
  status: soldOut ? StoreItemStatus.soldOut : StoreItemStatus.available,
  optionGroups: groups,
  deal: deal,
);

class _Catalog extends StoreCatalogService {
  List<StoreCatalogItem> items = [];
  bool offline = false;

  @override
  Future<List<StoreCatalogCategory>> menu(String token, String storeId) async {
    if (offline) throw const StoreRequestException('no internet');
    return [StoreCatalogCategory(id: 'c1', name: 'Food', items: items)];
  }
}

class _Stores extends StoreService {
  final Map<String, ShopStore> stores;
  _Stores(this.stores);

  @override
  Future<ShopStore> store(String token, String id) async => stores[id]!;
}

class _NoInsurance extends InsuranceService {
  @override
  Future<InsuranceWallet> mine(String token) async => const InsuranceWallet();
}

class _Orders extends StoreOrderService {
  int sent = 0;

  @override
  Future<StoreOrderItem> placeCart({
    required String token,
    required String storeId,
    required List<Map<String, dynamic>> items,
    required String note,
    required double seenTotal,
    required String phone,
    required String location,
    String? requestId,
    Map<String, double>? dropoff,
    String? governorate,
    String? area,
    double? insuranceDebtPayment,
    String? fulfillment,
  }) async {
    sent++;
    return const StoreOrderItem(
      id: 'so1',
      status: StoreOrderStatus.pending,
      description: '1 x Shawarma',
    );
  }

  @override
  Future<StoreOrderItem> one(String token, String id) async =>
      const StoreOrderItem(
        id: 'so1',
        status: StoreOrderStatus.pending,
        description: '1 x Shawarma',
      );
}

class _NoVault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) async {}
}

ShopStore _shop(String id, {bool open = true}) => ShopStore(
  id: id,
  name: 'Store $id',
  sectionName: 'Food',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  open: open,
  hasCatalog: true,
);

void main() {
  late Ux03Harness harness;
  late _Catalog catalog;
  late _Orders orders;
  final token = _tokenOf('c1');

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    harness = Ux03Harness();
    catalog = _Catalog()
      ..items = [
        _item('i1', 'Shawarma', 10),
        _item('i2', 'Burger', 12, groups: const [_extras]),
        _item('i3', 'Cheese by the kilo', 40, byWeight: true),
      ];
    orders = _Orders();
  });
  tearDown(() => harness.dispose());

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 80));
    }
  }

  /// The store's page, opened new (as after the app was closed).
  Future<void> openStore(
    WidgetTester tester, {
    String id = 's1',
    String? as,
    bool open = true,
  }) async {
    tester.view.physicalSize = const Size(400, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(
      harness.app(
        ShopStoreScreen(
          token: as ?? token,
          store: _shop(id, open: open),
          service: _Stores({id: _shop(id, open: open)}),
          orderService: orders,
          catalogService: catalog,
          insuranceService: _NoInsurance(),
          customerPhone: '0599111222',
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
  }

  Future<void> addOne(WidgetTester tester, String itemId) async {
    await tester.tap(find.byKey(Key('storeMenuItem-$itemId')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('storeItemAdd')));
    await settle(tester);
  }

  Finder bar(String text) => find.descendant(
    of: find.byKey(const Key('shopStoreCartBar')),
    matching: find.text(text),
  );

  testWidgets('back, or the app closed: the cart is there, each store its '
      'own, and no one else\'s', (tester) async {
    await openStore(tester);
    await addOne(tester, 'i1');
    await addOne(tester, 'i1');
    expect(bar('2'), findsOneWidget);

    await openStore(tester, id: 's2');
    expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);
    await addOne(tester, 'i1');
    expect(bar('1'), findsOneWidget);

    await openStore(tester);
    expect(bar('2'), findsOneWidget);

    // Another account on the same phone.
    await openStore(tester, as: _tokenOf('c2'));
    expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);
  });

  testWidgets('without internet the kept cart still shows', (tester) async {
    await openStore(tester);
    await addOne(tester, 'i1');
    catalog.offline = true;
    await openStore(tester);
    expect(bar('1'), findsOneWidget);
  });

  testWidgets('closed when they come back: kept until it opens', (
    tester,
  ) async {
    await openStore(tester);
    await addOne(tester, 'i1');
    await openStore(tester, open: false);
    expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);
    await openStore(tester);
    expect(bar('1'), findsOneWidget);
  });

  testWidgets('sold out and a new price: fixed, and the customer is told', (
    tester,
  ) async {
    await openStore(tester);
    await addOne(tester, 'i1');
    await addOne(tester, 'i2');
    catalog.items = [
      _item('i1', 'Shawarma', 11.5),
      _item('i2', 'Burger', 12, soldOut: true),
    ];
    await openStore(tester);
    expect(bar('1'), findsOneWidget);
    expect(
      find.textContaining('Some items are no longer available'),
      findsOneWidget,
    );
    expect(
      find.textContaining('The store changed the price of: Shawarma'),
      findsOneWidget,
    );
    // Said once: the cart is kept as it is now.
    await openStore(tester);
    expect(find.textContaining('The store changed'), findsNothing);
  });

  testWidgets('«Empty the cart» and an order sent forget it', (tester) async {
    await openStore(tester);
    await addOne(tester, 'i1');
    await tester.tap(find.byKey(const Key('shopStoreCartBar')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('storeCartClear')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('storeCartRemoveOk')));
    await settle(tester);
    await openStore(tester);
    expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);

    await addOne(tester, 'i1');
    await tester.tap(find.byKey(const Key('shopStoreCartBar')));
    await settle(tester);
    await tester.enterText(
      find.byKey(const Key('storeOrderLocation')),
      'Al-Bireh',
    );
    await tester.ensureVisible(find.byKey(const Key('storeOrderSend')));
    await tester.tap(find.byKey(const Key('storeOrderSend')));
    await settle(tester);
    expect(orders.sent, 1);
    expect(await StoreCartStorage.load('c1', 's1'), isNull);
    await openStore(tester);
    expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);
  });

  test('signing out forgets every cart on the phone', () async {
    final cart = StoreCart()
      ..add(StoreCartEntry(item: _item('i1', 'Shawarma', 10)));
    await StoreCartStorage.save('c1', 's1', cart);
    await StoreCartStorage.save('c1', 's2', cart);
    await SessionStorage(vault: _NoVault()).clear();
    expect(await StoreCartStorage.load('c1', 's1'), isNull);
    expect(await StoreCartStorage.load('c1', 's2'), isNull);
  });

  test('options, notes, kilos and «بمبلغ» come back as they were', () async {
    final cheese = _item('i3', 'Cheese', 40, byWeight: true);
    final cart = StoreCart()
      ..add(
        StoreCartEntry(
          item: _item('i2', 'Burger', 12, groups: const [_extras]),
          options: [_extras.options[0]],
          quantity: 3,
          note: 'no onion',
        ),
      )
      ..add(StoreCartEntry(item: cheese, quantity: 1.25))
      ..add(StoreCartEntry(item: cheese, amount: 20, note: 'thin'))
      ..note = 'call first';
    await StoreCartStorage.save('c1', 's1', cart);
    final back = StoreCart()
      ..restore((await StoreCartStorage.load('c1', 's1'))!);
    expect(
      [for (final line in back.lines) line.toJson()],
      [for (final line in cart.lines) line.toJson()],
    );
    expect(back.total, cart.total);
    expect(back.note, 'call first');
  });

  test('an ended offer is a new price; a chosen option gone, or sold '
      'another way now, leaves the cart', () {
    final cart = StoreCart()
      ..add(
        StoreCartEntry(
          item: _item(
            'i1',
            'Shawarma',
            8,
            deal: StoreItemDeal(
              price: 8,
              listPrice: 10,
              percent: 20,
              endsAt: DateTime(2026, 12, 23),
            ),
          ),
        ),
      )
      ..add(
        StoreCartEntry(
          item: _item('i2', 'Burger', 12, groups: const [_extras]),
          options: [_extras.options[0]],
        ),
      )
      ..add(StoreCartEntry(item: _item('i3', 'Cheese', 40), quantity: 2));
    final changes = cart.refresh([
      _item('i1', 'Shawarma', 10),
      _item('i2', 'Burger', 12),
      _item('i3', 'Cheese', 40, byWeight: true),
    ]);
    expect(changes.removed, 2);
    expect(changes.repriced, ['Shawarma']);
    expect(cart.total, 10);
  });

  test('something unreadable on the phone is no cart, not a crash', () async {
    SharedPreferences.setMockInitialValues({
      StoreCartStorage.keyFor('c1', 's1'): '{"lines": [{"item": 5}, 7]}',
      StoreCartStorage.keyFor('c1', 's2'): 'not json',
    });
    expect(await StoreCartStorage.load('c1', 's1'), isNull);
    expect(await StoreCartStorage.load('c1', 's2'), isNull);
  });
}

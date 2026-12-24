// The official store, the customer's side (owner 2026-12-15): the store's
// list on its page («نفد» faded), an item's page with its choices, quantity
// and note, «عرض السلة», the cart with the insurance on top and the
// delivery apart, sent once and fixed when the store's list moved; the
// order shows its lines and the store's discount. «اكتب طلبك» stays.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/screens/store_order_form_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/insurance_service.dart';
import 'package:swifora/services/report_service.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_cart.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_cart_remove.dart';
import 'package:swifora/widgets/store_menu_parts.dart';

// ------------------------------------------------------------------
// Data and fakes
// ------------------------------------------------------------------

const _official = ShopStore(
  id: 's1',
  name: 'مطعم الزيتون',
  sectionName: 'مطاعم',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  open: true,
  hasCatalog: true,
);

const _size = StoreOptionGroup(
  id: 'g1',
  name: 'الحجم',
  min: 1,
  max: 1,
  options: [
    StoreItemOption(id: 'small', name: 'صغير', price: 0),
    StoreItemOption(id: 'big', name: 'كبير', price: 4),
  ],
);

const _extras = StoreOptionGroup(
  id: 'g2',
  name: 'إضافات',
  min: 0,
  max: 2,
  options: [
    StoreItemOption(id: 'cheese', name: 'جبنة', price: 2),
    StoreItemOption(id: 'fries', name: 'بطاطا', price: 3),
    StoreItemOption(id: 'sauce', name: 'صوص', price: 1),
  ],
);

StoreCatalogItem _item(
  String id,
  String name,
  double price, {
  StoreItemStatus status = StoreItemStatus.available,
  List<StoreOptionGroup> groups = const [],
}) => StoreCatalogItem(
  id: id,
  categoryId: 'c1',
  name: name,
  price: price,
  status: status,
  optionGroups: groups,
);

List<StoreCatalogCategory> _menu() => [
  StoreCatalogCategory(
    id: 'c1',
    name: 'سندويشات',
    items: [
      _item('i1', 'شاورما', 10),
      _item('i2', 'برغر', 12, groups: const [_size, _extras]),
      _item('i3', 'فلافل', 5, status: StoreItemStatus.soldOut),
    ],
  ),
  StoreCatalogCategory(
    id: 'c2',
    name: 'مشروبات',
    items: [_item('i4', 'بيبسي', 3)],
  ),
];

class _FakeCatalog extends StoreCatalogService {
  _FakeCatalog(this.categories);

  List<StoreCatalogCategory> categories;
  int reads = 0;

  @override
  Future<List<StoreCatalogCategory>> menu(String token, String storeId) async {
    reads++;
    return categories;
  }
}

class _FakeStores extends StoreService {
  _FakeStores(this.shop);

  ShopStore shop;

  @override
  Future<ShopStore> store(String token, String id) async => shop;
}

class _FakeInsurance extends InsuranceService {
  @override
  Future<InsuranceWallet> mine(String token) async =>
      const InsuranceWallet(enabled: true, fee: 1);
}

class _FakeOrders extends StoreOrderService {
  final List<Map<String, dynamic>> sent = [];
  StoreOrderItem? last;

  /// The answer the next send gets instead of succeeding.
  StoreRequestException? failNext;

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
    sent.add({
      'storeId': storeId,
      'items': items,
      'note': note,
      'seenTotal': seenTotal,
      'phone': phone,
      'location': location,
      'requestId': requestId,
    });
    final fail = failNext;
    if (fail != null) {
      failNext = null;
      throw fail;
    }
    return last = StoreOrderItem(
      id: 'so1',
      status: StoreOrderStatus.pending,
      description: '1 × شاورما',
      location: location,
      storeName: 'مطعم الزيتون',
      isCart: true,
      cartLines: const [
        StoreCartLine(
          itemId: 'i1',
          name: 'شاورما',
          unitPrice: 10,
          quantity: 1,
          lineTotal: 10,
        ),
      ],
      listTotal: seenTotal,
      customerTotal: seenTotal,
    );
  }

  @override
  Future<StoreOrderItem> one(String token, String id) async => last!;
}

class _NoVault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) async {}
}

class _NoGateway implements AuthGateway {
  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnimplementedError();
}

Widget _app(Widget home) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(create: (_) => NotificationBloc()),
    BlocProvider(
      create: (_) => AuthBloc(
        authService: _NoGateway(),
        sessionStorage: SessionStorage(vault: _NoVault()),
        checkOnStart: false,
      ),
    ),
  ],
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

/// Scrolls [finder] into view (building it first when further down), with
/// the keyboard closed and no message over it.
Future<void> _reveal(WidgetTester tester, Finder finder) async {
  FocusManager.instance.primaryFocus?.unfocus();
  await tester.pumpAndSettle();
  if (finder.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      finder,
      200,
      scrollable: find.byType(Scrollable).first,
    );
  }
  ScaffoldMessenger.maybeOf(tester.element(finder))?.removeCurrentSnackBar();
  await Scrollable.ensureVisible(tester.element(finder), alignment: 0.5);
  await tester.pumpAndSettle();
}

class _Page {
  final _FakeCatalog catalog;
  final _FakeOrders orders;

  _Page(this.catalog, this.orders);
}

Future<_Page> _openStore(
  WidgetTester tester, {
  ShopStore store = _official,
  ReportService? reports,
  List<StoreCatalogCategory>? menu,
}) async {
  // A phone's width (the cover keeps its 1640×624 shape across it, the
  // owner 2026-12-16), tall enough for the list under the store's profile.
  tester.view.physicalSize = const Size(400, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final catalog = _FakeCatalog(menu ?? _menu());
  final orders = _FakeOrders();
  await tester.pumpWidget(
    _app(
      ShopStoreScreen(
        token: 't',
        store: store,
        service: _FakeStores(store),
        orderService: orders,
        catalogService: catalog,
        insuranceService: _FakeInsurance(),
        customerPhone: '0599111222',
        reportService: reports,
      ),
    ),
  );
  await tester.pumpAndSettle();
  return _Page(catalog, orders);
}

Future<void> _addPlain(WidgetTester tester, String id) async {
  await _reveal(tester, find.byKey(Key('storeMenuItem-$id')));
  await tester.tap(find.byKey(Key('storeMenuItem-$id')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('storeItemAdd')));
  await tester.pumpAndSettle();
}

/// Keeps «بلّغ» reports instead of sending them.
class _Reports extends ReportService {
  final List<Map<String, Object>> sent = [];

  @override
  Future<List<Map<String, dynamic>>> getMyReports(String token) async => [];

  @override
  Future<Map<String, dynamic>> submitReport({
    required String token,
    required String reportedPublicId,
    required String reportType,
    required String content,
    Map<String, String> about = const {},
  }) async {
    sent.add({'id': reportedPublicId, 'type': reportType, 'about': about});
    return {'success': true};
  }
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));
  // Each test starts with «لا تسألني مرة ثانية» not chosen.
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('the store page', () {
    testWidgets(
      '«بلّغ عن المتجر» and «بلّغ عن هالصنف» need no ID (2026-12-18)',
      (tester) async {
        final reports = _Reports();
        await _openStore(tester, reports: reports);

        // The store, from the flag at the top.
        await tester.tap(find.byKey(const Key('shopStoreReport')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('reportAbout')), findsOneWidget);
        expect(find.textContaining('مطعم الزيتون'), findsWidgets);
        expect(find.byKey(const Key('pasteReportedId')), findsNothing);
        await tester.enterText(find.byType(TextFormField), 'الطلب وصل بارد');
        await tester.tap(find.text('إرسال البلاغ'));
        await tester.pumpAndSettle();
        expect(reports.sent.single['about'], {'storeId': 's1'});
        expect(reports.sent.single['type'], 'store');
        expect(
          find.byKey(const Key('reportAbout')),
          findsNothing,
          reason: 'back on the store',
        );

        // An item, from its sheet.
        await _reveal(tester, find.byKey(const Key('storeMenuItem-i1')));
        await tester.tap(find.byKey(const Key('storeMenuItem-i1')));
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.byKey(const Key('storeItemReport')));
        await tester.tap(find.byKey(const Key('storeItemReport')));
        await tester.pumpAndSettle();
        expect(find.textContaining('شاورما · مطعم الزيتون'), findsOneWidget);
        await tester.enterText(find.byType(TextFormField), 'اللحمة نيّة');
        await tester.tap(find.text('إرسال البلاغ'));
        await tester.pumpAndSettle();
        expect(reports.sent.last['about'], {'itemId': 'i1'});
      },
    );

    testWidgets('shows the list by section; «نفد» cannot be ordered', (
      tester,
    ) async {
      final page = await _openStore(tester);
      expect(page.catalog.reads, 1);

      expect(find.text('شاورما'), findsOneWidget);
      // A choice changes the burger's price: «من 12 ₪».
      expect(find.text('من 12.00 ₪'), findsOneWidget);
      // The other section waits behind its chip.
      expect(find.text('بيبسي'), findsNothing);

      // «نفد»: shown, faded, and a tap opens nothing.
      expect(find.text('نفد'), findsOneWidget);
      await _reveal(tester, find.byKey(const Key('storeMenuItem-i3')));
      await tester.tap(find.byKey(const Key('storeMenuItem-i3')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreItemSheet), findsNothing);

      // What is not on the list: «اكتب طلبك», the free-text order.
      await _reveal(tester, find.byKey(const Key('shopStoreWriteOrder')));
      expect(find.text('بدك إشي مش بالقائمة؟'), findsOneWidget);
      // No old big order button for an official store.
      expect(find.byKey(const Key('shopStoreOrderButton')), findsNothing);
      await tester.tap(find.byKey(const Key('shopStoreWriteOrder')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreOrderFormScreen), findsOneWidget);
      expect(find.byKey(const Key('storeOrderDescription')), findsOneWidget);
    });

    testWidgets('another section at one tap', (tester) async {
      await _openStore(tester);
      await tester.tap(find.byKey(const Key('shopMenuCategory-c2')));
      await tester.pumpAndSettle();
      expect(find.text('بيبسي'), findsOneWidget);
      expect(find.text('شاورما'), findsNothing);
    });

    testWidgets('an item is added; «عرض السلة» counts it', (tester) async {
      await _openStore(tester);
      expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);

      await _addPlain(tester, 'i1');
      final bar = find.byKey(const Key('shopStoreCartBar'));
      expect(bar, findsOneWidget);
      expect(
        find.descendant(of: bar, matching: find.text('عرض السلة')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: bar, matching: find.text('10.00 ₪')),
        findsOneWidget,
      );
      // A plain piece shows its count with − and + on the list.
      expect(
        tester.widget<Text>(find.byKey(const Key('storeMenuCount-i1'))).data,
        '1',
      );

      // The same again: one line, two of it.
      await _addPlain(tester, 'i1');
      expect(
        find.descendant(of: bar, matching: find.text('2')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: bar, matching: find.text('20.00 ₪')),
        findsOneWidget,
      );
    });

    testWidgets('a closed store shows its list but takes no order', (
      tester,
    ) async {
      const closed = ShopStore(
        id: 's1',
        name: 'مطعم الزيتون',
        open: false,
        hasCatalog: true,
      );
      await _openStore(tester, store: closed);
      expect(find.text('شاورما'), findsOneWidget);
      expect(find.byKey(const Key('shopStoreOrderNote')), findsOneWidget);
      expect(find.byKey(const Key('shopStoreWriteOrder')), findsNothing);
      await tester.tap(find.byKey(const Key('storeMenuItem-i1')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeItemAdd')), findsNothing);
    });

    testWidgets('a store without a list keeps the written order', (
      tester,
    ) async {
      const plain = ShopStore(id: 's1', name: 'بقالة', open: true);
      final page = await _openStore(tester, store: plain);
      expect(page.catalog.reads, 0);
      expect(find.byKey(const Key('shopStoreOrderButton')), findsOneWidget);
      expect(find.byKey(const Key('shopStoreWriteOrder')), findsNothing);
    });
  });

  group('an item\'s page', () {
    testWidgets('a required choice starts chosen; extras up to their limit; '
        'the price follows', (tester) async {
      // A tall phone: every choice in view.
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await _openStore(tester);
      await tester.tap(find.byKey(const Key('storeMenuItem-i2')));
      await tester.pumpAndSettle();

      expect(find.text('إجباري'), findsOneWidget);
      expect(find.text('اختار لحد 2'), findsOneWidget);
      expect(find.text('أضف للسلة • 12.00 ₪'), findsOneWidget);

      await tester.tap(find.byKey(const Key('storeItemOption-big')));
      await tester.pumpAndSettle();
      expect(find.text('أضف للسلة • 16.00 ₪'), findsOneWidget);

      await tester.tap(find.byKey(const Key('storeItemOption-cheese')));
      await tester.tap(find.byKey(const Key('storeItemOption-fries')));
      await tester.pumpAndSettle();
      expect(find.text('أضف للسلة • 21.00 ₪'), findsOneWidget);
      // Two chosen of two: the third waits.
      await tester.tap(find.byKey(const Key('storeItemOption-sauce')));
      await tester.pumpAndSettle();
      expect(find.text('أضف للسلة • 21.00 ₪'), findsOneWidget);

      await tester.tap(find.byKey(const Key('storeItemMore')));
      await tester.pumpAndSettle();
      expect(find.text('أضف للسلة • 42.00 ₪'), findsOneWidget);

      final note = find.byKey(const Key('storeItemNote'));
      await tester.scrollUntilVisible(
        note,
        200,
        scrollable: find
            .descendant(
              of: find.byType(StoreItemSheet),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.enterText(note, 'بدون بصل');
      await tester.tap(find.byKey(const Key('storeItemAdd')));
      await tester.pumpAndSettle();

      final bar = find.byKey(const Key('shopStoreCartBar'));
      expect(
        find.descendant(of: bar, matching: find.text('42.00 ₪')),
        findsOneWidget,
      );
    });
  });

  group('the cart', () {
    // The owner, 2026-12-24: the wallet says 1 ₪, this store is left out.
    testWidgets('no insurance line at a store left out of it', (tester) async {
      await _openStore(
        tester,
        store: const ShopStore(
          id: 's1',
          name: 'مطعم الزيتون',
          open: true,
          hasCatalog: true,
          insuranceFee: 0,
        ),
      );
      await _addPlain(tester, 'i1');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      await _reveal(tester, find.byKey(const Key('storeCartSum')));
      expect(find.byKey(const Key('storeCartInsurance')), findsNothing);
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartSum'))).data,
        '10.00 ₪',
      );
      expect(ShopStore.fromJson({'id': 's1'}).insuranceFee, isNull);
      expect(
        ShopStore.fromJson({'id': 's1', 'insuranceFee': 1}).insuranceFee,
        1,
      );
    });

    testWidgets('items and the insurance; delivery apart; sent once', (
      tester,
    ) async {
      final page = await _openStore(tester);
      await _addPlain(tester, 'i1');
      await tester.tap(find.byKey(const Key('storeMenuItem-i2')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeItemOption-cheese')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeItemAdd')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      expect(find.text('سلتك'), findsOneWidget);
      expect(find.byKey(const Key('storeCartLine-0')), findsOneWidget);
      expect(find.byKey(const Key('storeCartLine-1')), findsOneWidget);
      // No text to write: the list is the order.
      expect(find.byKey(const Key('storeOrderDescription')), findsNothing);

      // One more shawarma: 2 × 10 + 14.
      await tester.tap(find.byKey(const Key('storeCartMore-0')));
      await tester.pumpAndSettle();
      await _reveal(tester, find.byKey(const Key('storeCartSum')));
      expect(find.byKey(const Key('storeCartInsurance')), findsOneWidget);
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartSum'))).data,
        '35.00 ₪',
      );
      expect(find.textContaining('سعر التوصيل منفصل'), findsOneWidget);

      await _reveal(tester, find.byKey(const Key('storeCartNote')));
      await tester.enterText(
        find.byKey(const Key('storeCartNote')),
        'الباب الخلفي',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderLocation')));
      await tester.enterText(
        find.byKey(const Key('storeOrderLocation')),
        'البيرة، قرب الدوار',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      expect(find.text('أرسل الطلب للمتجر'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();

      expect(page.orders.sent, hasLength(1));
      final sent = page.orders.sent.single;
      expect(sent['storeId'], 's1');
      expect(sent['seenTotal'], 34);
      expect(sent['note'], 'الباب الخلفي');
      expect(sent['phone'], '0599111222');
      expect(sent['requestId'], isNotEmpty);
      expect(sent['items'], [
        {'itemId': 'i1', 'quantity': 2, 'optionIds': <String>[]},
        {
          'itemId': 'i2',
          'quantity': 1,
          'optionIds': ['small', 'cheese'],
        },
      ]);
      // Its page, with its lines; the store's page has an empty cart.
      expect(find.byType(StoreOrderScreen), findsOneWidget);
      expect(find.byKey(const Key('storeCartLines-so1')), findsOneWidget);
      expect(
        find.text('وصل طلبك للمتجر، وسيؤكده بنفس الأسعار أو بخصم لك.'),
        findsOneWidget,
      );
      Navigator.of(tester.element(find.byType(StoreOrderScreen))).pop();
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);
    });

    testWidgets('minus stops at one: taking it out is the bin\'s job', (
      tester,
    ) async {
      await _openStore(tester);
      await _addPlain(tester, 'i1');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartLess-0')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreOrderFormScreen), findsOneWidget);
      expect(find.byKey(const Key('storeCartLine-0')), findsOneWidget);
    });

    testWidgets('the bin asks; «إلغاء» keeps the item', (tester) async {
      await _openStore(tester);
      await _addPlain(tester, 'i1');
      await _addPlain(tester, 'i2');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemove-0')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCartRemoveDialog')), findsOneWidget);
      expect(find.textContaining('من السلة؟'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeCartRemoveCancel')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCartLine-1')), findsOneWidget);
    });

    testWidgets('the bin takes one item out with all its quantity', (
      tester,
    ) async {
      await _openStore(tester);
      await _addPlain(tester, 'i1');
      await _addPlain(tester, 'i1');
      await _addPlain(tester, 'i2');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemove-0')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemoveOk')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCartLine-0')), findsOneWidget);
      expect(find.byKey(const Key('storeCartLine-1')), findsNothing);
      expect(find.byType(StoreOrderFormScreen), findsOneWidget);
    });

    testWidgets('the last item out: back to the store, no cart bar', (
      tester,
    ) async {
      await _openStore(tester);
      await _addPlain(tester, 'i1');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemove-0')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemoveOk')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreOrderFormScreen), findsNothing);
      expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);
    });

    testWidgets('«إفراغ السلة» empties it all and goes back', (tester) async {
      await _openStore(tester);
      await _addPlain(tester, 'i1');
      await _addPlain(tester, 'i2');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartClear')));
      await tester.pumpAndSettle();
      expect(find.text('تفرّغ السلة كلها؟'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeCartRemoveOk')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreOrderFormScreen), findsNothing);
      expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);
    });

    testWidgets('«لا تسألني مرة ثانية»: kept, and no question after', (
      tester,
    ) async {
      await _openStore(tester);
      await _addPlain(tester, 'i1');
      await _addPlain(tester, 'i2');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemove-0')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemoveNoAsk')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemoveOk')));
      await tester.pumpAndSettle();
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool(StoreCartRemovePreference.storageKey), isTrue);
      // The next item goes at once, and the cart empty goes back.
      await tester.tap(find.byKey(const Key('storeCartRemove-0')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCartRemoveDialog')), findsNothing);
      expect(find.byType(StoreOrderFormScreen), findsNothing);
    });

    testWidgets('«إلغاء» never keeps «لا تسألني مرة ثانية»', (tester) async {
      await _openStore(tester);
      await _addPlain(tester, 'i1');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartClear')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemoveNoAsk')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCartRemoveCancel')));
      await tester.pumpAndSettle();
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool(StoreCartRemovePreference.storageKey), isNull);
      expect(find.byKey(const Key('storeCartLine-0')), findsOneWidget);
    });

    testWidgets('an item the store no longer has leaves the cart', (
      tester,
    ) async {
      final page = await _openStore(tester);
      await _addPlain(tester, 'i1');
      await _addPlain(tester, 'i1');
      await tester.tap(find.byKey(const Key('shopMenuCategory-c2')));
      await tester.pumpAndSettle();
      await _addPlain(tester, 'i4');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCartLine-1')), findsOneWidget);

      page.orders.failNext = const StoreRequestException(
        '«بيبسي» نفد من المتجر.',
        code: 'ITEM_UNAVAILABLE',
        itemId: 'i4',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderLocation')));
      await tester.enterText(
        find.byKey(const Key('storeOrderLocation')),
        'البيرة',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();

      expect(find.text('«بيبسي» نفد من المتجر.'), findsOneWidget);
      expect(find.byKey(const Key('storeCartLine-1')), findsNothing);
      expect(find.byKey(const Key('storeCartLine-0')), findsOneWidget);
      expect(find.byType(StoreOrderFormScreen), findsOneWidget);

      // Sent again with what is left.
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();
      expect(page.orders.sent, hasLength(2));
      expect(page.orders.sent.last['items'], [
        {'itemId': 'i1', 'quantity': 2, 'optionIds': <String>[]},
      ]);
    });

    testWidgets('new prices: the list is read again and the cart repriced', (
      tester,
    ) async {
      final page = await _openStore(tester);
      await _addPlain(tester, 'i1');
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();

      page.catalog.categories = [
        StoreCatalogCategory(
          id: 'c1',
          name: 'سندويشات',
          items: [_item('i1', 'شاورما', 11)],
        ),
      ];
      page.orders.failNext = const StoreRequestException(
        'تغيّرت الأسعار، راجع سلتك.',
        code: 'PRICES_CHANGED',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderLocation')));
      await tester.enterText(
        find.byKey(const Key('storeOrderLocation')),
        'البيرة',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();

      expect(page.catalog.reads, 2);
      await _reveal(tester, find.byKey(const Key('storeCartSum')));
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartSum'))).data,
        '12.00 ₪',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();
      expect(page.orders.sent.last['seenTotal'], 11);
    });
  });

  group('the customer\'s order', () {
    testWidgets('its lines and the store\'s discount', (tester) async {
      final orders = _FakeOrders()
        ..last = const StoreOrderItem(
          id: 'so2',
          status: StoreOrderStatus.preparing,
          description: '2 × شاورما',
          location: 'البيرة',
          storeName: 'مطعم الزيتون',
          goodsPrice: 15,
          insuranceFee: 1,
          isCart: true,
          cartLines: [
            StoreCartLine(
              itemId: 'i1',
              name: 'شاورما',
              unitPrice: 10,
              quantity: 2,
              lineTotal: 20,
            ),
          ],
          listTotal: 20,
          customerTotal: 20,
          discount: 5,
        );
      await tester.pumpWidget(
        _app(StoreOrderScreen(token: 't', orderId: 'so2', service: orders)),
      );
      await tester.pumpAndSettle();
      expect(find.text('المتجر عطاك خصم 5.00 ₪'), findsOneWidget);
      expect(find.text('16.00 ₪'), findsOneWidget);
      await _reveal(tester, find.byKey(const Key('storeCartLines-so2')));
      expect(find.byKey(const Key('storeCartLines-so2')), findsOneWidget);
      // No earlier debt on this order: no debt line.
      expect(find.byKey(const Key('storeOrderDebt')), findsNothing);
    });

    // The owner, 2026-12-18: the earlier debt the customer agreed to pay
    // when ordering shows on its own line.
    testWidgets('the earlier debt agreed to on ordering', (tester) async {
      final orders = _FakeOrders()
        ..last = StoreOrderItem.fromJson({
          'id': 'so3',
          'status': 'preparing',
          'description': 'عرايس مشوي',
          'location': 'البيرة',
          'storeName': 'مشاوي يافا',
          'goodsPrice': 2.5,
          'insuranceFee': 1,
          'debtCharge': 3,
        });
      await tester.pumpWidget(
        _app(StoreOrderScreen(token: 't', orderId: 'so3', service: orders)),
      );
      await tester.pumpAndSettle();
      final debt = find.byKey(const Key('storeOrderDebt'));
      await _reveal(tester, debt);
      expect(debt, findsOneWidget);
      expect(find.text('دين تأمين سابق عليك'), findsOneWidget);
      expect(
        find.text('وافقت تدفعه لما طلبت. بتدفعه للسائق مع التوصيل.'),
        findsOneWidget,
      );
      expect(find.text('3.00 ₪'), findsOneWidget);
      // The goods card keeps its own figure.
      expect(find.text('3.50 ₪'), findsOneWidget);
    });
  });

  group('one tap, and by the kilo (the owner, 2026-12-18)', () {
    const butcher = ShopStore(
      id: 's2',
      name: 'ملحمة الخليل',
      sectionName: 'لحوم ودواجن',
      governorate: 'Ramallah',
      area: 'Al-Bireh',
      open: true,
      hasCatalog: true,
    );
    List<StoreCatalogCategory> meat() => [
      const StoreCatalogCategory(
        id: 'c1',
        name: 'لحوم',
        items: [
          StoreCatalogItem(
            id: 'm1',
            categoryId: 'c1',
            name: 'لحم عجل',
            price: 60,
            unit: 'كيلو',
            byWeight: true,
          ),
          StoreCatalogItem(id: 'm2', categoryId: 'c1', name: 'كولا', price: 3),
        ],
      ),
    ];

    testWidgets('«+» adds a plain piece at once; «−» takes it back', (
      tester,
    ) async {
      await _openStore(tester);
      // An item with choices has no quick «+»: its page opens. Its «+» has
      // the same color as a plain piece's, with «اختار» under it.
      expect(find.byKey(const Key('storeMenuAddOne-i2')), findsNothing);
      final choose = find.byKey(const Key('storeMenuChoose-i2'));
      expect(choose, findsOneWidget);
      expect(
        find.descendant(of: choose, matching: find.text('اختار')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('storeMenuChoose-i1')), findsNothing);
      final circle = tester.widget<Container>(
        find.descendant(of: choose, matching: find.byType(Container)).first,
      );
      final primary = Theme.of(tester.element(choose)).colorScheme.primary;
      expect((circle.decoration! as BoxDecoration).color, primary);
      expect(
        tester
            .widget<IconButton>(find.byKey(const Key('storeMenuAddOne-i1')))
            .style,
        isNull,
        reason: 'IconButton.filled paints with colorScheme.primary',
      );
      await _reveal(tester, find.byKey(const Key('storeMenuAddOne-i1')));
      await tester.tap(find.byKey(const Key('storeMenuAddOne-i1')));
      await tester.pumpAndSettle();
      // No page opened.
      expect(find.byKey(const Key('storeItemAdd')), findsNothing);
      expect(
        tester.widget<Text>(find.byKey(const Key('storeMenuCount-i1'))).data,
        '1',
      );
      await tester.tap(find.byKey(const Key('storeMenuMore-i1')));
      await tester.pumpAndSettle();
      expect(
        tester.widget<Text>(find.byKey(const Key('storeMenuCount-i1'))).data,
        '2',
      );
      expect(
        find.descendant(
          of: find.byKey(const Key('shopStoreCartBar')),
          matching: find.text('20.00 ₪'),
        ),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const Key('storeMenuLess-i1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeMenuLess-i1')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeMenuAddOne-i1')), findsOneWidget);
      expect(find.byKey(const Key('shopStoreCartBar')), findsNothing);
    });

    testWidgets('meat by the kilo: ready weights, quarters, the price', (
      tester,
    ) async {
      final page = await _openStore(tester, store: butcher, menu: meat());
      expect(find.text('60.00 ₪ للكيلو'), findsOneWidget);
      // Sold by weight: no quick «+», «اختار» instead; its page asks how much.
      expect(find.byKey(const Key('storeMenuAddOne-m1')), findsNothing);
      expect(find.byKey(const Key('storeMenuChoose-m1')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeMenuItem-m1')));
      await tester.pumpAndSettle();
      expect(find.text('كم بدك؟'), findsOneWidget);
      // Half a kilo to start: 30 ₪.
      expect(
        tester.widget<Text>(find.byKey(const Key('storeItemQuantity'))).data,
        '0.5 كغ',
      );
      expect(find.textContaining('30.00 ₪'), findsWidgets);
      await tester.tap(find.byKey(const Key('storeItemWeight-1')));
      await tester.pumpAndSettle();
      await _reveal(tester, find.byKey(const Key('storeItemMore')));
      await tester.tap(find.byKey(const Key('storeItemMore')));
      await tester.tap(find.byKey(const Key('storeItemMore')));
      await tester.pumpAndSettle();
      expect(
        tester.widget<Text>(find.byKey(const Key('storeItemQuantity'))).data,
        '1.5 كغ',
      );
      expect(find.textContaining('90.00 ₪'), findsWidgets);
      // The note's example fits a butcher.
      expect(find.textContaining('قطّعها'), findsWidgets);
      await tester.tap(find.byKey(const Key('storeItemAdd')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeMenuInCart-m1')), findsOneWidget);

      // The cart: a quarter at a time, never under a quarter.
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartAmount-0'))).data,
        '1.5 كغ',
      );
      for (var i = 0; i < 5; i++) {
        await tester.tap(find.byKey(const Key('storeCartLess-0')));
        await tester.pumpAndSettle();
      }
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartAmount-0'))).data,
        '0.25 كغ',
      );
      expect(
        tester
            .widget<IconButton>(find.byKey(const Key('storeCartLess-0')))
            .onPressed,
        isNull,
      );
      expect(page.orders.sent, isEmpty);
    });

    // «بمبلغ» (the owner, 2026-12-19): «بدي بـ20» instead of a weight.
    testWidgets('meat for an amount: «بدي بـ20», about how much, 5 ₪ steps', (
      tester,
    ) async {
      final page = await _openStore(tester, store: butcher, menu: meat());
      await tester.tap(find.byKey(const Key('storeMenuItem-m1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeItemByAmount')));
      await tester.pumpAndSettle();
      expect(find.text('بكم شيكل بدك؟'), findsOneWidget);
      // 20 ₪ of 60 a kilo: about 333 grams.
      expect(
        tester.widget<Text>(find.byKey(const Key('storeItemQuantity'))).data,
        '20.00 ₪',
      );
      expect(find.textContaining('حوالي 333 غرام'), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('storeItemAdd')),
          matching: find.textContaining('20'),
        ),
        findsOneWidget,
      );

      // Under 5 ₪: nothing to add until it is fixed.
      await tester.enterText(
        find.byKey(const Key('storeItemAmountField')),
        '3',
      );
      await tester.pumpAndSettle();
      expect(find.text('المبلغ من 5.00 ₪ فما فوق.'), findsOneWidget);
      expect(
        tester
            .widget<ElevatedButton>(find.byKey(const Key('storeItemAdd')))
            .onPressed,
        isNull,
      );
      // Arabic digits are read too.
      await tester.enterText(
        find.byKey(const Key('storeItemAmountField')),
        '٢٥',
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('حوالي 417 غرام'), findsOneWidget);
      await _reveal(tester, find.byKey(const Key('storeItemAdd')));
      await tester.tap(find.byKey(const Key('storeItemAdd')));
      await tester.pumpAndSettle();

      // The cart: the amount, 5 ₪ at a time, never under 5.
      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartAmount-0'))).data,
        '25.00 ₪',
      );
      expect(find.byKey(const Key('storeCartAboutWeight-0')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeCartMore-0')));
      await tester.pumpAndSettle();
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartAmount-0'))).data,
        '30.00 ₪',
      );
      for (var i = 0; i < 6; i++) {
        await tester.tap(find.byKey(const Key('storeCartLess-0')));
        await tester.pumpAndSettle();
      }
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartAmount-0'))).data,
        '5.00 ₪',
      );
      expect(
        tester
            .widget<IconButton>(find.byKey(const Key('storeCartLess-0')))
            .onPressed,
        isNull,
      );
      expect(page.orders.sent, isEmpty);
    });
  });

  // The owner, 2026-12-20: «ملاحظة للمتجر» under the weights: it reaches the
  // cart and the store, for a weight and for an amount.
  group('the note under the weights', () {
    const butcher = ShopStore(
      id: 's2',
      name: 'ملحمة الخليل',
      sectionName: 'لحوم ودواجن',
      governorate: 'Ramallah',
      area: 'Al-Bireh',
      open: true,
      hasCatalog: true,
    );
    List<StoreCatalogCategory> meat() => [
      const StoreCatalogCategory(
        id: 'c1',
        name: 'لحوم',
        items: [
          StoreCatalogItem(
            id: 'm1',
            categoryId: 'c1',
            name: 'لحم عجل',
            price: 60,
            unit: 'كيلو',
            byWeight: true,
          ),
        ],
      ),
    ];

    testWidgets('a weight and an amount, each with its note, all the way', (
      tester,
    ) async {
      final page = await _openStore(tester, store: butcher, menu: meat());
      final scroll = find
          .descendant(
            of: find.byType(StoreItemSheet),
            matching: find.byType(Scrollable),
          )
          .first;
      Future<void> addWithNote(String note, {bool byAmount = false}) async {
        await tester.tap(find.byKey(const Key('storeMenuItem-m1')));
        await tester.pumpAndSettle();
        if (byAmount) {
          await tester.tap(find.byKey(const Key('storeItemByAmount')));
        } else {
          await tester.tap(find.byKey(const Key('storeItemWeight-0.25')));
        }
        await tester.pumpAndSettle();
        final field = find.byKey(const Key('storeItemNote'));
        await tester.scrollUntilVisible(field, 200, scrollable: scroll);
        await tester.enterText(field, note);
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('storeItemAdd')));
        await tester.pumpAndSettle();
      }

      await addWithNote('قطّعها شقف');
      await addWithNote('مفروم ناعم', byAmount: true);

      await tester.tap(find.byKey(const Key('shopStoreCartBar')));
      await tester.pumpAndSettle();
      expect(find.text('«قطّعها شقف»'), findsOneWidget);
      expect(find.text('«مفروم ناعم»'), findsOneWidget);

      await _reveal(tester, find.byKey(const Key('storeOrderLocation')));
      await tester.enterText(
        find.byKey(const Key('storeOrderLocation')),
        'البيرة، قرب الدوار',
      );
      await _reveal(tester, find.byKey(const Key('storeOrderSend')));
      await tester.tap(find.byKey(const Key('storeOrderSend')));
      await tester.pumpAndSettle();

      expect(page.orders.sent.single['items'], [
        {
          'itemId': 'm1',
          'quantity': 0.25,
          'optionIds': <String>[],
          'note': 'قطّعها شقف',
        },
        {
          'itemId': 'm1',
          'amount': 20.0,
          'optionIds': <String>[],
          'note': 'مفروم ناعم',
        },
      ]);
    });

    testWidgets('the note keeps 200 letters at most', (tester) async {
      await _openStore(tester, store: butcher, menu: meat());
      await tester.tap(find.byKey(const Key('storeMenuItem-m1')));
      await tester.pumpAndSettle();
      final field = find.byKey(const Key('storeItemNote'));
      await tester.scrollUntilVisible(
        field,
        200,
        scrollable: find
            .descendant(
              of: find.byType(StoreItemSheet),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.enterText(field, 'ل' * 250);
      await tester.pumpAndSettle();
      expect(
        tester.widget<TextField>(field).controller!.text.length,
        StoreCart.maxLineNoteLength,
      );
      expect(find.text('200/200'), findsOneWidget);
    });
  });

  group('the cart, alone', () {
    test('an amount line: its total is the amount; it sends the amount', () {
      final cart = StoreCart();
      const chicken = StoreCatalogItem(
        id: 'm2',
        categoryId: 'c1',
        name: 'فخاد دجاج مسحب',
        price: 70,
        byWeight: true,
      );
      cart.add(const StoreCartEntry(item: chicken, amount: 20));
      expect(cart.total, 20);
      expect(cart.lines.single.kilos, 0.286);
      expect(cart.quantityOf('m2'), 0.286);
      expect(cart.lines.single.toJson(), {
        'itemId': 'm2',
        'amount': 20.0,
        'optionIds': <String>[],
      });
      // Another 10 ₪ adds to it; a weight of the same item is its own line.
      cart.add(const StoreCartEntry(item: chicken, amount: 10));
      expect(cart.lines.single.amount, 30);
      cart.add(const StoreCartEntry(item: chicken, quantity: 0.5));
      expect(cart.lines, hasLength(2));
      expect(cart.total, 65);
      // Under 5 ₪ and over 50 kilos' worth are brought back.
      cart.step(0, more: false);
      expect(cart.lines.first.amount, 25);
      cart.add(const StoreCartEntry(item: chicken, amount: 9999));
      expect(cart.lines.first.amount, 3500);
    });

    test('a weight line: quarters only; it sends kilos', () {
      final cart = StoreCart();
      const lamb = StoreCatalogItem(
        id: 'm1',
        categoryId: 'c1',
        name: 'لحم خروف',
        price: 70,
        byWeight: true,
      );
      cart.add(const StoreCartEntry(item: lamb, quantity: 0.6));
      expect(cart.lines.single.quantity, 0.5);
      expect(cart.total, 35);
      // One line however much it weighs.
      expect(cart.count, 1);
      cart.step(0, more: true);
      expect(cart.quantityOf('m1'), 0.75);
      expect(cart.lines.single.toJson()['quantity'], 0.75);
      final cola = _item('i4', 'بيبسي', 3);
      cart.addOne(cola);
      cart.addOne(cola);
      expect(cart.lines.last.toJson()['quantity'], 2);
      expect(cart.lines.last.toJson()['quantity'], isA<int>());
      cart.removeOne(cola);
      cart.removeOne(cola);
      expect(cart.lines, hasLength(1));
    });

    test('the same line adds up; another note is another line', () {
      final cart = StoreCart();
      final burger = _item('i2', 'برغر', 12, groups: const [_size]);
      cart.add(StoreCartEntry(item: burger, options: [_size.options[1]]));
      cart.add(StoreCartEntry(item: burger, options: [_size.options[1]]));
      cart.add(
        StoreCartEntry(item: burger, options: [_size.options[1]], note: 'حار'),
      );
      expect(cart.lines, hasLength(2));
      expect(cart.count, 3);
      expect(cart.total, 48);
      expect(cart.quantityOf('i2'), 3);
      cart.setQuantity(0, 0);
      expect(cart.lines, hasLength(1));
    });

    test('read again: new prices kept, gone and sold-out items out', () {
      final cart = StoreCart()
        ..add(StoreCartEntry(item: _item('i1', 'شاورما', 10)))
        ..add(StoreCartEntry(item: _item('i3', 'فلافل', 5)))
        ..add(StoreCartEntry(item: _item('i9', 'قديم', 7)))
        ..add(
          StoreCartEntry(
            item: _item('i2', 'برغر', 12, groups: const [_size]),
            options: const [StoreItemOption(id: 'gone', name: 'وسط')],
          ),
        );
      final changes = cart.refresh([
        _item('i1', 'شاورما', 11),
        _item('i3', 'فلافل', 5, status: StoreItemStatus.soldOut),
        _item('i2', 'برغر', 12, groups: const [_size]),
      ]);
      expect(changes.removed, 3);
      expect(changes.repriced, ['شاورما']);
      expect(cart.lines.single.item.id, 'i1');
      expect(cart.total, 11);
    });

    test('a store and an item from the server', () {
      final store = ShopStore.fromJson({
        'id': 's1',
        'name': 'مطعم',
        'hasCatalog': true,
        'logoUrl': '/uploads/stores/logo.jpg',
        'coverUrl': '',
      });
      expect(store.hasCatalog, isTrue);
      expect(store.logoUrl, endsWith('/uploads/stores/logo.jpg'));
      expect(store.coverUrl, isEmpty);

      final item = StoreCatalogItem.fromCustomerJson({
        'id': 'i2',
        'name': 'برغر',
        'price': 12,
        'available': false,
        'imageUrl': '',
        'optionGroups': [
          {
            'id': 'g1',
            'name': 'الحجم',
            'min': 1,
            'max': 1,
            'options': [
              {'id': 'a', 'name': 'كبير', 'price': 4},
              {'id': 'b', 'name': 'وسط', 'price': 2},
            ],
          },
        ],
      });
      expect(item.status, StoreItemStatus.soldOut);
      expect(item.fromPrice, 14);
      expect(item.hasPricedOptions, isTrue);
    });
  });
}

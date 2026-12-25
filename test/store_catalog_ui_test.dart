// The official store, the store's side (owner 2026-12-15): «قائمتي» with
// متوفر / نفد / مخفي at one tap and «نفد أو مخفي» with its search; «صنف
// جديد» with choices and a picture for review; an order from the list
// confirmed with «هل تود خصم للزبون؟» (three round amounts, one written,
// or none) or edited first; this month on the store's home.
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/store_catalog_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_option_examples.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

// ------------------------------------------------------------------
// Fakes
// ------------------------------------------------------------------

StoreCatalogItem _item(
  String id,
  String name,
  double price, {
  String categoryId = 'c1',
  StoreItemStatus status = StoreItemStatus.available,
  StoreReviewedImage image = const StoreReviewedImage(),
  bool adminHidden = false,
  List<StoreOptionGroup> groups = const [],
}) => StoreCatalogItem(
  id: id,
  categoryId: categoryId,
  name: name,
  price: price,
  status: status,
  image: image,
  adminHidden: adminHidden,
  adminHiddenReason: adminHidden ? 'صورة مخالفة' : '',
  optionGroups: groups,
);

class _FakeCatalog extends StoreCatalogService {
  _FakeCatalog(this.categories);

  List<StoreCatalogCategory> categories;
  final List<String> calls = [];
  final List<StoreItemDraft> drafts = [];

  Iterable<StoreCatalogItem> get _all =>
      categories.expand((category) => category.items);

  void _replace(StoreCatalogItem item) {
    categories = [
      for (final category in categories)
        StoreCatalogCategory(
          id: category.id,
          name: category.name,
          items: [
            for (final entry in category.items)
              entry.id == item.id ? item : entry,
          ],
        ),
    ];
  }

  @override
  Future<StoreCatalog> catalog(String token) async =>
      StoreCatalog(categories: categories);

  @override
  Future<List<StoreCatalogItem>> findItems(
    String token, {
    bool unavailable = false,
    String query = '',
  }) async {
    calls.add('find $unavailable "$query"');
    return _all
        .where(
          (item) =>
              (!unavailable || item.status != StoreItemStatus.available) &&
              item.name.contains(query.trim()),
        )
        .toList();
  }

  @override
  Future<StoreCatalogItem> setStatus(
    String token,
    String id,
    StoreItemStatus status,
  ) async {
    calls.add('status $id ${status.name}');
    final old = _all.firstWhere((item) => item.id == id);
    final item = _item(
      old.id,
      old.name,
      old.price,
      categoryId: old.categoryId,
      status: status,
    );
    _replace(item);
    return item;
  }

  @override
  Future<void> addCategory(String token, String name) async {
    calls.add('category $name');
    categories = [
      ...categories,
      StoreCatalogCategory(id: 'c${categories.length + 1}', name: name),
    ];
  }

  @override
  Future<void> deleteItem(String token, String id) async {
    calls.add('delete $id');
    categories = [
      for (final category in categories)
        StoreCatalogCategory(
          id: category.id,
          name: category.name,
          items: [
            for (final entry in category.items)
              if (entry.id != id) entry,
          ],
        ),
    ];
  }

  @override
  Future<StoreCatalogItem> editItem(
    String token,
    String id,
    StoreItemDraft draft,
  ) async {
    calls.add('edit $id ${draft.categoryId}');
    drafts.add(draft);
    final old = _all.firstWhere((item) => item.id == id);
    final moved = _item(
      old.id,
      draft.name,
      draft.price,
      categoryId: draft.categoryId,
      status: old.status,
    );
    categories = [
      for (final category in categories)
        StoreCatalogCategory(
          id: category.id,
          name: category.name,
          items: [
            for (final entry in category.items)
              if (entry.id != id) entry,
            if (category.id == draft.categoryId) moved,
          ],
        ),
    ];
    return moved;
  }

  @override
  Future<StoreCatalogItem> addItem(String token, StoreItemDraft draft) async {
    calls.add('add ${draft.name}');
    drafts.add(draft);
    return _item('new', draft.name, draft.price);
  }

  @override
  Future<StoreCatalogItem> setItemImage(
    String token,
    String id,
    StorePickedImage picture, {
    int slot = 0,
  }) async {
    calls.add('image $id ${picture.name}');
    return _item(
      id,
      'x',
      1,
      image: const StoreReviewedImage(pendingUrl: 'http://x/p.jpg'),
    );
  }

  @override
  Future<StoreReviewedImage> setBrandImage(
    String token,
    String kind,
    StorePickedImage picture,
  ) async {
    calls.add('brand $kind ${picture.name}');
    return const StoreReviewedImage(pendingUrl: 'http://x/p.jpg');
  }
}

StoreOrderItem _cartOrder({
  StoreOrderStatus status = StoreOrderStatus.pending,
  double? goodsPrice,
  double discount = 0,
}) => StoreOrderItem(
  id: 'o1',
  status: status,
  description: '12 × كولا',
  customerName: 'أحمد',
  goodsPrice: goodsPrice,
  discount: discount,
  isCart: true,
  cartLines: const [
    StoreCartLine(
      itemId: 'i1',
      name: 'فطيرة جبنة',
      unitPrice: 5,
      quantity: 2,
      options: ['صغيرة', 'زعتر'],
      note: 'بدون بصل',
      lineTotal: 10,
    ),
    StoreCartLine(
      itemId: 'i2',
      name: 'كولا',
      unitPrice: 4,
      quantity: 2,
      lineTotal: 8,
    ),
  ],
  cartNote: 'الباب الخلفي',
  listTotal: 18,
  customerTotal: 18,
  discountOptions: const [15, 10, 5],
);

class _FakeOrders extends StoreOrderService {
  /// The preparation time sent with the last confirm.
  int? lastPrep;

  _FakeOrders(this.order);

  StoreOrderItem order;
  final List<String> calls = [];
  StoreOrderList? counts;

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      counts ??
      StoreOrderList(
        orders:
            tab == StoreOrderTab.newOrders &&
                order.status == StoreOrderStatus.pending
            ? [order]
            : tab == StoreOrderTab.preparing &&
                  order.status == StoreOrderStatus.preparing
            ? [order]
            : const [],
      );

  @override
  Future<StoreOrderItem> confirm(
    String token,
    String id,
    double goodsPrice, {
    double? seenTotal,
    int? prepMinutes,
    double? storeDeliveryFee,
  }) async {
    calls.add('confirm $id $goodsPrice $seenTotal');
    lastPrep = prepMinutes;
    return order = _cartOrder(
      status: StoreOrderStatus.preparing,
      goodsPrice: goodsPrice,
      discount: 18 - goodsPrice,
    );
  }

  @override
  Future<StoreOrderItem> editCart(
    String token,
    String id, {
    required Map<int, double> keep,
    Map<String, double> add = const {},
    double? seenTotal,
  }) async {
    calls.add('edit $id $keep $add $seenTotal');
    return order;
  }
}

class _FakeStoreService extends StoreService {
  @override
  Future<StoreProfile> me(String token) async => const StoreProfile(
    id: 's1',
    name: 'مخبز الياسمين',
    sectionName: 'مخابز',
    description: '',
    phone: '0599123456',
    governorate: 'Ramallah',
    area: 'Al-Bireh',
    lat: 31.9,
    lng: 35.2,
    ownerName: 'محمد أحمد',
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

void _tallView(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

final _picture = (bytes: Uint8List.fromList([0xff, 0xd8, 0xff]), name: 'p.jpg');

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  group('reading the server', () {
    test('the list, its pictures (full addresses) and states', () {
      final catalog = StoreCatalog.fromJson({
        'categories': [
          {
            'id': 'c1',
            'name': 'معجنات',
            'items': [
              {
                'id': 'i1',
                'categoryId': 'c1',
                'name': 'فطيرة جبنة',
                'price': 4,
                'unit': 'حبة',
                'status': 'sold_out',
                'optionGroups': [
                  {
                    'id': 'g1',
                    'name': 'الحجم',
                    'min': 1,
                    'max': 1,
                    'options': [
                      {'id': 'o1', 'name': 'كبيرة', 'price': 3},
                    ],
                  },
                ],
                'image': {
                  'url': '/uploads/stores/a.jpg',
                  'pendingUrl': '/uploads/stores/b.jpg',
                  'rejectReason': '',
                },
                'adminHidden': false,
              },
            ],
          },
        ],
        'logo': {'url': '', 'pendingUrl': '', 'rejectReason': 'غير واضحة'},
        'cover': null,
      });
      final item = catalog.items.single;
      expect(item.status, StoreItemStatus.soldOut);
      expect(item.unit, 'حبة');
      expect(item.optionGroups.single.required, isTrue);
      expect(item.optionGroups.single.options.single.price, 3);
      expect(item.image.url, 'http://127.0.0.1:1/uploads/stores/a.jpg');
      // The store sees the picture waiting for review.
      expect(item.image.shown, 'http://127.0.0.1:1/uploads/stores/b.jpg');
      expect(catalog.logo.rejectReason, 'غير واضحة');
      expect(catalog.cover.isEmpty, isTrue);
      expect(storeItemStatusName(StoreItemStatus.soldOut), 'sold_out');
    });

    test('an order from the list: its lines, totals and discount', () {
      final order = StoreOrderItem.fromJson({
        'id': 'o1',
        'status': 'pending',
        'description': '2 × فطيرة جبنة (كبيرة)',
        'kind': 'cart',
        'items': [
          {
            'itemId': 'i1',
            'name': 'فطيرة جبنة',
            'unitPrice': 7,
            'quantity': 2,
            'options': [
              {'group': 'الحجم', 'name': 'كبيرة', 'price': 3},
            ],
            'note': 'بدون بصل',
            'lineTotal': 14,
          },
        ],
        'cartNote': 'الباب الخلفي',
        'listTotal': 14,
        'customerTotal': 14,
        'discount': 0,
        'discountOptions': [10, 5],
      });
      expect(order.isCart, isTrue);
      expect(order.cartLines.single.options, ['كبيرة']);
      expect(order.cartLines.single.lineTotal, 14);
      expect(order.discountOptions, [10, 5]);
      // A free-text order, as before.
      final text = StoreOrderItem.fromJson({
        'id': 'o2',
        'status': 'pending',
        'description': 'x',
      });
      expect(text.isCart, isFalse);
      expect(text.cartLines, isEmpty);
    });

    test('a rejected picture opens «قائمتي»; confirmed / edited the order', () {
      expect(
        NotificationRouter.pageFor(
          type: 'store_catalog',
          orderId: '',
          token: 't',
        ),
        isA<StoreCatalogScreen>(),
      );
      expect(
        NotificationRouter.customerStoreOrderTypes,
        containsAll(['store_order_confirmed', 'store_order_edited']),
      );
    });
  });

  group('«قائمتي»', () {
    testWidgets('sections, items, picture notes; «نفد» at one tap', (
      tester,
    ) async {
      _tallView(tester);
      final service = _FakeCatalog([
        StoreCatalogCategory(
          id: 'c1',
          name: 'معجنات',
          items: [
            _item(
              'i1',
              'فطيرة جبنة',
              4,
              image: const StoreReviewedImage(pendingUrl: 'http://x/a.jpg'),
            ),
            _item(
              'i2',
              'صفيحة',
              5,
              image: const StoreReviewedImage(rejectReason: 'غير واضحة'),
            ),
            _item('i3', 'مناقيش', 3, adminHidden: true),
          ],
        ),
        StoreCatalogCategory(
          id: 'c2',
          name: 'كعك',
          items: [_item('i4', 'كعك بالسمسم', 2, categoryId: 'c2')],
        ),
      ]);
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: service)),
      );
      await tester.pumpAndSettle();

      // The top card: how many items and sections; one section at a time.
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCatalogCount'))).data,
        '4 أصناف · قسمين',
      );
      expect(find.text('فطيرة جبنة'), findsOneWidget);
      expect(find.text('4.00 ₪'), findsOneWidget);
      expect(find.text('الصورة بانتظار المراجعة'), findsOneWidget);
      expect(find.text('لم تُقبل الصورة: غير واضحة'), findsOneWidget);
      expect(find.text('أخفاه فريق سويفورا: صورة مخالفة'), findsOneWidget);
      expect(find.text('كعك بالسمسم'), findsNothing);
      await tester.tap(find.byKey(const Key('storeCatalogTab-c2')));
      await tester.pumpAndSettle();
      expect(find.text('كعك بالسمسم'), findsOneWidget);
      expect(find.text('فطيرة جبنة'), findsNothing);
      expect(find.byKey(const Key('storeCatalogSection-c2')), findsOneWidget);

      // «بدها انتباهك»: a picture waiting, two the team spoke about; no
      // «نفد» yet.
      expect(find.byKey(const Key('storeCatalogNeed-review')), findsOneWidget);
      expect(find.byKey(const Key('storeCatalogNeed-team')), findsOneWidget);
      expect(find.byKey(const Key('storeCatalogNeed-soldOut')), findsNothing);

      // «نفد» from the state's tag: one window, each state told what it
      // means, with the item's other actions.
      await tester.tap(find.byKey(const Key('storeCatalogStatusButton-i4')));
      await tester.pumpAndSettle();
      expect(find.text('بيبيّن «نفد»'), findsOneWidget);
      expect(find.text('ما بيبيّن أبداً'), findsOneWidget);
      expect(find.byKey(const Key('storeItemAction-edit')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeCatalogStatus-i4-soldOut')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('status i4 soldOut'));
      expect(find.byKey(const Key('storeCatalogNeed-soldOut')), findsOneWidget);

      // The tile shows just those, from every section, «رجّعه متوفر» at
      // one tap; with none left, the sections come back.
      await tester.tap(find.byKey(const Key('storeCatalogNeed-soldOut')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCatalogNeedBanner')), findsOneWidget);
      expect(find.text('أصناف نفدت · 1'), findsOneWidget);
      expect(find.text('بقسم: كعك'), findsOneWidget);
      expect(find.text('فطيرة جبنة'), findsNothing);
      await tester.tap(find.byKey(const Key('storeCatalogQuick-i4')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('status i4 available'));
      expect(find.text('رجع «كعك بالسمسم» متوفراً'), findsOneWidget);
      expect(find.byKey(const Key('storeCatalogNeedBanner')), findsNothing);
      expect(find.byKey(const Key('storeCatalogTabs')), findsOneWidget);
    });

    testWidgets('a tile\'s list: «× الكل» and the back button return to the '
        'sections; a hidden item «أظهره»', (tester) async {
      _tallView(tester);
      final service = _FakeCatalog([
        StoreCatalogCategory(
          id: 'c1',
          name: 'معجنات',
          items: [
            _item('i1', 'فطيرة جبنة', 4, status: StoreItemStatus.hidden),
            _item('i2', 'صفيحة', 5),
          ],
        ),
      ]);
      await tester.pumpWidget(
        _app(
          StoreCatalogScreen(
            token: 't',
            service: service,
            storeName: 'فرن الشام',
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('فرن الشام'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeCatalogNeed-hidden')));
      await tester.pumpAndSettle();
      expect(find.text('أصناف مخفية · 1'), findsOneWidget);
      expect(find.text('صفيحة'), findsNothing);
      expect(find.byKey(const Key('storeCatalogItemMenu-i1')), findsNothing);
      expect(find.text('أظهره'), findsOneWidget);

      await tester.tap(find.byKey(const Key('storeCatalogNeedClose')));
      await tester.pumpAndSettle();
      expect(find.text('صفيحة'), findsOneWidget);

      // Back closes the tile's list, not the page.
      await tester.tap(find.byKey(const Key('storeCatalogNeed-hidden')));
      await tester.pumpAndSettle();
      final back = tester.state<NavigatorState>(find.byType(Navigator).first);
      await back.maybePop();
      await tester.pumpAndSettle();
      expect(find.byType(StoreCatalogScreen), findsOneWidget);
      expect(find.byKey(const Key('storeCatalogNeedBanner')), findsNothing);
      expect(find.text('صفيحة'), findsOneWidget);
    });

    testWidgets('«نفد أو مخفي»: found by name, back to متوفر', (tester) async {
      _tallView(tester);
      final service = _FakeCatalog([
        StoreCatalogCategory(
          id: 'c1',
          name: 'معجنات',
          items: [
            _item('i1', 'فطيرة جبنة', 4, status: StoreItemStatus.soldOut),
            _item('i2', 'صفيحة', 5, status: StoreItemStatus.hidden),
            _item('i3', 'مناقيش', 3),
          ],
        ),
      ]);
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: service)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCatalogSearch')));
      await tester.pumpAndSettle();
      expect(find.text('فطيرة جبنة'), findsOneWidget);
      expect(find.text('صفيحة'), findsOneWidget);
      expect(find.text('مناقيش'), findsNothing);

      await tester.enterText(
        find.byKey(const Key('storeUnavailableSearch')),
        'صفي',
      );
      await tester.pumpAndSettle();
      expect(service.calls, contains('find true "صفي"'));
      expect(find.text('فطيرة جبنة'), findsNothing);

      await tester.tap(
        find.byKey(const Key('storeCatalogStatus-i2-available')),
      );
      await tester.pumpAndSettle();
      expect(service.calls, contains('status i2 available'));
      expect(find.text('رجع «صفيحة» متوفراً'), findsOneWidget);
      expect(find.text('لا صنف بهذا الاسم'), findsOneWidget);
    });

    testWidgets('an empty list starts with a section', (tester) async {
      _tallView(tester);
      final service = _FakeCatalog([]);
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: service)),
      );
      await tester.pumpAndSettle();
      expect(find.text('قائمتك فاضية'), findsOneWidget);
      expect(find.byKey(const Key('storeCatalogNewItem')), findsNothing);
      await tester.tap(find.byKey(const Key('storeCatalogFirstCategory')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('storeNameField')), 'معجنات');
      await tester.tap(find.byKey(const Key('storeNameSave')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('category معجنات'));
      expect(find.byKey(const Key('storeCatalogNewItem')), findsOneWidget);
    });

    testWidgets('the logo goes for review', (tester) async {
      _tallView(tester);
      final service = _FakeCatalog([
        const StoreCatalogCategory(id: 'c1', name: 'معجنات'),
      ]);
      await tester.pumpWidget(
        _app(
          StoreCatalogScreen(
            token: 't',
            service: service,
            pickImage: (source) async => _picture,
          ),
        ),
      );
      await tester.pumpAndSettle();
      // The pictures sit in one row; it opens their card.
      expect(find.byKey(const Key('storeCatalogBrand-logo')), findsNothing);
      await tester.tap(find.byKey(const Key('storeCatalogBrandRow')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCatalogBrand-logo')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storePictureGallery')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('brand logo p.jpg'));
      expect(
        find.text('أُرسلت الصورة للمراجعة. تظهر للزبائن بعد قبولها.'),
        findsOneWidget,
      );
    });

    testWidgets(
      'the page as customers see it, with the usual sizes; the cover',
      (tester) async {
        _tallView(tester);
        final service = _FakeCatalog([
          const StoreCatalogCategory(id: 'c1', name: 'معجنات'),
        ]);
        await tester.pumpWidget(
          _app(
            StoreCatalogScreen(
              token: 't',
              service: service,
              pickImage: (source) async => _picture,
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('storeCatalogBrandRow')));
        await tester.pumpAndSettle();
        expect(find.text('صفحتك كما يراها الزبون'), findsOneWidget);
        expect(find.textContaining('الصورة الشخصية'), findsWidgets);
        expect(find.textContaining('720×720'), findsOneWidget);
        expect(find.textContaining('1640×624'), findsWidgets);
        // Tapping the cover in the preview changes the cover.
        await tester.tap(
          find.byKey(const Key('storeCatalogBrandPreview-cover')),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('storePictureGallery')));
        await tester.pumpAndSettle();
        expect(service.calls, contains('brand cover p.jpg'));
      },
    );
  });

  group('«قائمتي», layout «أ»', () {
    _FakeCatalog twoSections() => _FakeCatalog([
      StoreCatalogCategory(
        id: 'c1',
        name: 'معجنات',
        items: [_item('i1', 'فطيرة جبنة', 4), _item('i2', 'صفيحة', 5)],
      ),
      StoreCatalogCategory(
        id: 'c2',
        name: 'كعك',
        items: [_item('i3', 'كعك بالسمسم', 2, categoryId: 'c2')],
      ),
    ]);

    testWidgets('⋮ → حذف asks first, and says «نفد» or «مخفي» instead', (
      tester,
    ) async {
      _tallView(tester);
      final service = twoSections();
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: service)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCatalogItemMenu-i2')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeItemAction-edit')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeItemAction-delete')));
      await tester.pumpAndSettle();
      expect(find.textContaining('اختر «نفد» أو «مخفي»'), findsOneWidget);
      // Cancelled: nothing deleted.
      await tester.tap(find.text('إلغاء'));
      await tester.pumpAndSettle();
      expect(service.calls.where((c) => c.startsWith('delete')), isEmpty);

      await tester.tap(find.byKey(const Key('storeCatalogItemMenu-i2')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeItemAction-delete')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('حذف').last);
      await tester.pumpAndSettle();
      expect(service.calls, contains('delete i2'));
      expect(find.text('صفيحة'), findsNothing);
    });

    testWidgets('⋮ → نقل لقسم آخر keeps the item and moves it', (tester) async {
      _tallView(tester);
      final service = twoSections();
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: service)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCatalogItemMenu-i1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeItemAction-move')));
      await tester.pumpAndSettle();
      // Only the other sections are offered.
      expect(find.byKey(const Key('storeItemMove-c1')), findsNothing);
      await tester.tap(find.byKey(const Key('storeItemMove-c2')));
      await tester.pumpAndSettle();
      expect(service.calls, contains('edit i1 c2'));
      expect(service.drafts.last.name, 'فطيرة جبنة');
      expect(service.drafts.last.price, 4);
      await tester.tap(find.byKey(const Key('storeCatalogTab-c2')));
      await tester.pumpAndSettle();
      expect(
        find.descendant(
          of: find.byKey(const Key('storeCatalogSection-c2')),
          matching: find.text('فطيرة جبنة'),
        ),
        findsOneWidget,
      );
    });

    testWidgets('the hint shows until closed, then stays closed here', (
      tester,
    ) async {
      _tallView(tester);
      SharedPreferences.setMockInitialValues({});
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: twoSections())),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCatalogHint')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeCatalogHintClose')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCatalogHint')), findsNothing);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool('store_catalog_hint_seen'), isTrue);

      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: twoSections())),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCatalogHint')), findsNothing);
    });

    testWidgets('«+ صنف» in a section starts the item in that section', (
      tester,
    ) async {
      _tallView(tester);
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: twoSections())),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCatalogTab-c2')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCatalogAddItem-c1')), findsNothing);
      await tester.tap(find.byKey(const Key('storeCatalogAddItem-c2')));
      await tester.pumpAndSettle();
      expect(find.text('كعك'), findsWidgets);
      expect(find.byKey(const Key('storeCatalogNewItem')), findsNothing);
    });
  });

  group('«صنف جديد»', () {
    testWidgets('name, price, a required size; the picture after saving', (
      tester,
    ) async {
      _tallView(tester);
      final service = _FakeCatalog([
        const StoreCatalogCategory(id: 'c1', name: 'معجنات'),
        const StoreCatalogCategory(id: 'c2', name: 'كعك'),
      ]);
      ImageSource? asked;
      await tester.pumpWidget(
        _app(
          StoreCatalogScreen(
            token: 't',
            service: service,
            pickImage: (source) async {
              asked = source;
              return _picture;
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCatalogNewItem')));
      await tester.pumpAndSettle();

      // Not without a name and a price.
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      expect(find.text('اكتب اسم الصنف'), findsOneWidget);
      expect(service.drafts, isEmpty);

      await tester.tap(find.byKey(const Key('storeItemPhotoAdd')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storePictureCamera')));
      await tester.pumpAndSettle();
      expect(asked, ImageSource.camera);
      expect(find.text('تُرسل للمراجعة عند الحفظ'), findsOneWidget);

      await tester.enterText(
        find.byKey(const Key('storeItemName')),
        'فطيرة جبنة',
      );
      await tester.enterText(find.byKey(const Key('storeItemPrice')), '4.5');
      await tester.enterText(find.byKey(const Key('storeItemUnit')), 'حبة');
      await tester.tap(find.byKey(const Key('storeItemAddGroup')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('storeItemGroupName-0')),
        'الحجم',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionName-0-0')),
        'صغيرة',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionName-0-1')),
        'كبيرة',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionPrice-0-1')),
        '3',
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('storeItemSave')));
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();

      final draft = service.drafts.single;
      expect(draft.name, 'فطيرة جبنة');
      expect(draft.price, 4.5);
      expect(draft.unit, 'حبة');
      expect(draft.categoryId, 'c1');
      final group = draft.optionGroups.single;
      expect(group.name, 'الحجم');
      expect(group.min, 0);
      expect(group.max, 1);
      expect(group.options.map((option) => option.name), ['صغيرة', 'كبيرة']);
      expect(group.options.last.price, 3);
      // Saved first, then the picture goes for review.
      expect(
        service.calls,
        containsAllInOrder(['add فطيرة جبنة', 'image new p.jpg']),
      );
      expect(find.text('حُفظ الصنف، والصورة بانتظار المراجعة'), findsOneWidget);
    });

    testWidgets('two options with the same name are refused', (tester) async {
      _tallView(tester);
      final service = _FakeCatalog([
        const StoreCatalogCategory(id: 'c1', name: 'معجنات'),
      ]);
      await tester.pumpWidget(
        _app(StoreCatalogScreen(token: 't', service: service)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCatalogNewItem')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('storeItemName')), 'شاي');
      await tester.enterText(find.byKey(const Key('storeItemPrice')), '3');
      await tester.tap(find.byKey(const Key('storeItemAddGroup')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('storeItemGroupName-0')),
        'إضافات',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionName-0-0')),
        'نعنع',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionName-0-1')),
        'نعنع',
      );
      await tester.ensureVisible(find.byKey(const Key('storeItemSave')));
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      expect(find.text('في «إضافات» جوابان بنفس الاسم'), findsOneWidget);
      expect(service.drafts, isEmpty);
    });
  });

  group('the choices, with examples by what the store sells', () {
    test('a section brings its own examples, general ones otherwise', () {
      String kind(String section) => storeOptionExamplesFor(section).id;
      expect(kind('ملابس وأحذية'), 'clothes');
      expect(kind('مخابز ومعجنات'), 'bakery');
      expect(kind('مطاعم'), 'restaurant');
      expect(kind('حلويات'), 'sweets');
      expect(kind('قهوة وكافيهات'), 'coffee');
      expect(kind('عصائر ومشروبات'), 'juice');
      expect(kind('لحوم ودواجن'), 'meat');
      expect(kind('صيدليات'), 'pharmacy');
      expect(kind('سوبرماركت وبقالة'), 'grocery');
      expect(kind('مياه وغاز'), 'water_gas');
      expect(kind('إلكترونيات وجوالات'), 'electronics');
      expect(kind('عطور وتجميل'), 'perfume');
      expect(kind('متفرقات'), 'general');
      // The server's word wins: staff picked the form in the dashboard.
      expect(storeOptionExamplesFor('متفرقات', kind: 'gifts').id, 'gifts');
      expect(kind(''), 'general');
    });

    Future<_FakeCatalog> openNewItem(
      WidgetTester tester,
      String sectionName,
    ) async {
      _tallView(tester);
      final service = _FakeCatalog([
        const StoreCatalogCategory(id: 'c1', name: 'قسم'),
      ]);
      await tester.pumpWidget(
        _app(
          StoreCatalogScreen(
            token: 't',
            service: service,
            sectionName: sectionName,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeCatalogNewItem')));
      await tester.pumpAndSettle();
      return service;
    }

    testWidgets('a butcher sells by the kilo; a perfume shop never does', (
      tester,
    ) async {
      final service = await openNewItem(tester, 'لحوم ودواجن');
      // «كيف بتبيعه؟»: by weight to start, the price per kilo, no unit.
      expect(find.byKey(const Key('storeItemSellBy')), findsOneWidget);
      expect(find.byKey(const Key('storeItemWeightNote')), findsOneWidget);
      expect(find.byKey(const Key('storeItemUnit')), findsNothing);
      expect(find.text('سعر الكيلو'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('storeItemName')), 'لحم عجل');
      await tester.enterText(find.byKey(const Key('storeItemPrice')), '60');
      await tester.ensureVisible(find.byKey(const Key('storeItemSave')));
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      expect(service.drafts.last.byWeight, isTrue);
      expect(service.drafts.last.toJson()['sellBy'], 'weight');

      await openNewItem(tester, 'عطور وتجميل');
      expect(find.byKey(const Key('storeItemSellBy')), findsNothing);
      expect(find.byKey(const Key('storeItemUnit')), findsOneWidget);
      // Its own examples, nothing about meat.
      expect(find.textContaining('كيلو'), findsNothing);
    });

    testWidgets('a clothes shop: «+ مقاسات» comes ready, examples inside', (
      tester,
    ) async {
      final service = await openNewItem(tester, 'ملابس وأحذية');
      expect(find.textContaining('«أي مقاس؟»'), findsOneWidget);
      expect(find.text('مقاسات'), findsOneWidget);
      expect(find.text('ألوان'), findsOneWidget);

      await tester.tap(find.byKey(const Key('storeItemAddPreset-0')));
      await tester.pumpAndSettle();
      final name = tester.widget<TextField>(
        find.byKey(const Key('storeItemGroupName-0')),
      );
      expect(name.controller!.text, 'المقاس');
      // Optional for the customer, always (the owner, 2026-12-17).
      expect(
        find.byKey(const Key('storeItemGroupOptionalNote-0')),
        findsOneWidget,
      );
      expect(find.text('الزبون مش مجبور يختار منه'), findsOneWidget);
      expect(find.text('لازم يختار؟'), findsNothing);
      // Two plain choices; a size is «واحد».
      expect(
        tester
            .widget<SegmentedButton<bool>>(
              find.byKey(const Key('storeItemGroupHowMany-0')),
            )
            .selected,
        {false},
      );
      // Four empty answers, their examples grey inside.
      expect(find.byKey(const Key('storeItemOptionName-0-3')), findsOneWidget);
      expect(
        tester
            .widget<TextField>(find.byKey(const Key('storeItemOptionName-0-0')))
            .decoration!
            .hintText,
        'مثال: S',
      );
      expect(find.text('مثال: هيك يشوفها الزبون'), findsOneWidget);

      // What is written replaces the example in the preview; empty rows
      // are left out on save.
      await tester.enterText(
        find.byKey(const Key('storeItemOptionName-0-0')),
        'صغير',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionName-0-1')),
        'كبير',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionPrice-0-1')),
        '10',
      );
      await tester.pumpAndSettle();
      expect(find.text('هيك يشوفها الزبون'), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('storeItemGroupPreview-0')),
          matching: find.text('+ 10.00 ₪'),
        ),
        findsOneWidget,
      );
      await tester.enterText(find.byKey(const Key('storeItemName')), 'قميص');
      await tester.enterText(find.byKey(const Key('storeItemPrice')), '60');
      await tester.ensureVisible(find.byKey(const Key('storeItemSave')));
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      final group = service.drafts.single.optionGroups.single;
      expect(group.name, 'المقاس');
      expect(group.min, 0);
      expect(group.max, 1);
      expect(group.options.map((option) => option.name), ['صغير', 'كبير']);
      expect(group.options.last.price, 10);
    });

    testWidgets('a grill: «إضافات» is optional, up to 4', (tester) async {
      await openNewItem(tester, 'مطاعم');
      expect(find.textContaining('«شو بدك معها؟»'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeItemAddPreset-1')));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<TextField>(find.byKey(const Key('storeItemGroupName-0')))
            .controller!
            .text,
        'مع الوجبة',
      );
      expect(find.text('الزبون مش مجبور يختار منه'), findsOneWidget);
      // Extras: «أكثر من واحد»; the customer reads «اختار اللي بدك».
      expect(
        tester
            .widget<SegmentedButton<bool>>(
              find.byKey(const Key('storeItemGroupHowMany-0')),
            )
            .selected,
        {true},
      );
      expect(find.text('اختار اللي بدك'), findsOneWidget);
      expect(find.text('ثومية'), findsOneWidget);
    });

    testWidgets('«سؤال آخر» starts empty, with examples to follow', (
      tester,
    ) async {
      await openNewItem(tester, '');
      await tester.tap(find.byKey(const Key('storeItemAddGroup')));
      await tester.pumpAndSettle();
      final name = tester.widget<TextField>(
        find.byKey(const Key('storeItemGroupName-0')),
      );
      expect(name.controller!.text, isEmpty);
      expect(name.decoration!.hintText, 'مثال: الحجم');
      expect(find.text('الزبون مش مجبور يختار منه'), findsOneWidget);
    });

    testWidgets('«اضافات» typed by hand: «أكثر من واحد» by itself; the '
        'customer may take all of them', (tester) async {
      final service = await openNewItem(tester, '');
      await tester.tap(find.byKey(const Key('storeItemAddGroup')));
      await tester.pumpAndSettle();
      SegmentedButton<bool> howMany() => tester.widget<SegmentedButton<bool>>(
        find.byKey(const Key('storeItemGroupHowMany-0')),
      );
      expect(howMany().selected, {false});
      await tester.enterText(
        find.byKey(const Key('storeItemGroupName-0')),
        'اضافات',
      );
      await tester.pumpAndSettle();
      expect(howMany().selected, {true});
      for (final (row, name) in ['شطة', 'مخلل', 'ثوم'].indexed) {
        if (row == 2) {
          await tester.ensureVisible(
            find.byKey(const Key('storeItemAddOption-0')),
          );
          await tester.tap(find.byKey(const Key('storeItemAddOption-0')));
          await tester.pumpAndSettle();
        }
        await tester.enterText(
          find.byKey(Key('storeItemOptionName-0-$row')),
          name,
        );
      }
      await tester.enterText(find.byKey(const Key('storeItemName')), 'عرايس');
      await tester.enterText(find.byKey(const Key('storeItemPrice')), '2.5');
      await tester.ensureVisible(find.byKey(const Key('storeItemSave')));
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      final group = service.drafts.single.optionGroups.single;
      expect(group.options.length, 3);
      expect(group.max, 3);
    });

    testWidgets('«واحد» pressed stays, even for «إضافات»', (tester) async {
      await openNewItem(tester, '');
      await tester.tap(find.byKey(const Key('storeItemAddGroup')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeItemGroupMany-0')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeItemGroupOne-0')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('storeItemGroupName-0')),
        'إضافات',
      );
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<SegmentedButton<bool>>(
              find.byKey(const Key('storeItemGroupHowMany-0')),
            )
            .selected,
        {false},
      );
    });
  });

  group('an order from the list, the store\'s side', () {
    Future<_FakeOrders> pumpOrders(WidgetTester tester) async {
      _tallView(tester);
      final orders = _FakeOrders(_cartOrder());
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            service: orders,
            catalogService: _FakeCatalog([
              StoreCatalogCategory(
                id: 'c1',
                name: 'مشروبات',
                items: [
                  _item('i9', 'عصير', 6),
                  _item(
                    'i8',
                    'قهوة',
                    5,
                    groups: const [
                      StoreOptionGroup(
                        name: 'الحجم',
                        min: 1,
                        options: [StoreItemOption(name: 'كبير')],
                      ),
                    ],
                  ),
                  _item('i7', 'شاي', 3, status: StoreItemStatus.soldOut),
                ],
              ),
            ]),
          ),
        ),
      );
      await tester.pumpAndSettle();
      return orders;
    }

    testWidgets('the lines and total; confirm with a suggested discount', (
      tester,
    ) async {
      final orders = await pumpOrders(tester);
      expect(find.text('فطيرة جبنة'), findsOneWidget);
      expect(find.text('صغيرة • زعتر'), findsOneWidget);
      expect(find.text('«بدون بصل»'), findsOneWidget);
      expect(find.text('«الباب الخلفي»'), findsOneWidget);
      expect(find.text('18.00 ₪'), findsOneWidget);
      // No price to write: «تأكيد الطلب».
      expect(find.byKey(const Key('storeOrderPrice-o1')), findsNothing);

      await tester.tap(find.byKey(const Key('storeOrderConfirm-o1')));
      await tester.pumpAndSettle();
      expect(find.text('هل تود خصم للزبون؟'), findsOneWidget);
      expect(find.text('خصم 3.00 ₪'), findsOneWidget);
      expect(find.text('خصم 8.00 ₪'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeDiscountOption-15')));
      await tester.pumpAndSettle();
      expect(find.text('تأكيد بـ 15.00 ₪'), findsOneWidget);
      // «وقت التحضير» (the owner, 2026-12-18): 15 د.
      await tester.ensureVisible(find.byKey(const Key('storePrep-15')));
      await tester.tap(find.byKey(const Key('storePrep-15')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('storeDiscountConfirm')));
      await tester.tap(find.byKey(const Key('storeDiscountConfirm')));
      await tester.pumpAndSettle();
      expect(orders.calls, ['confirm o1 15.0 18.0']);
      expect(orders.lastPrep, 15);
      expect(find.text('أُكّد الطلب. ابدأ بالتحضير.'), findsOneWidget);
    });

    testWidgets('an amount written by hand, or no discount', (tester) async {
      final orders = await pumpOrders(tester);
      await tester.tap(find.byKey(const Key('storeOrderConfirm-o1')));
      await tester.pumpAndSettle();
      // Not the total or more.
      await tester.enterText(
        find.byKey(const Key('storeDiscountManual')),
        '18',
      );
      await tester.pumpAndSettle();
      expect(find.text('مبلغ أقل من المجموع وأكبر من 0'), findsOneWidget);
      expect(
        tester
            .widget<ElevatedButton>(
              find.byKey(const Key('storeDiscountConfirm')),
            )
            .onPressed,
        isNull,
      );
      await tester.enterText(
        find.byKey(const Key('storeDiscountManual')),
        '16.5',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeDiscountConfirm')));
      await tester.pumpAndSettle();
      expect(orders.calls, ['confirm o1 16.5 18.0']);
    });

    testWidgets('no discount: the total', (tester) async {
      final orders = await pumpOrders(tester);
      await tester.tap(find.byKey(const Key('storeOrderConfirm-o1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeDiscountNone')));
      await tester.pumpAndSettle();
      expect(orders.calls, ['confirm o1 18.0 18.0']);
    });

    testWidgets('«تعديل الطلب»: a line out, an item added, the new total', (
      tester,
    ) async {
      final orders = await pumpOrders(tester);
      await tester.tap(find.byKey(const Key('storeOrderEditCart-o1')));
      await tester.pumpAndSettle();
      // Only available items with no choice to make.
      expect(find.byKey(const Key('storeCartEditAdd-i9')), findsOneWidget);
      expect(find.byKey(const Key('storeCartEditAdd-i8')), findsNothing);
      expect(find.byKey(const Key('storeCartEditAdd-i7')), findsNothing);

      // The cola ran out: 0; one juice added: 10 + 6.
      final cola = find.byKey(const Key('storeCartEditLine-1'));
      for (var i = 0; i < 2; i++) {
        await tester.tap(
          find.descendant(
            of: cola,
            matching: find.byIcon(Icons.remove_circle_outline),
          ),
        );
        await tester.pump();
      }
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('storeCartEditAdd-i9')),
          matching: find.byIcon(Icons.add_circle_outline),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        tester.widget<Text>(find.byKey(const Key('storeCartEditTotal'))).data,
        '16.00 ₪',
      );
      expect(find.byKey(const Key('storeCartEditAbove')), findsNothing);
      // A second juice: 22, more than the customer's 18.
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('storeCartEditAdd-i9')),
          matching: find.byIcon(Icons.add_circle_outline),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeCartEditAbove')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeCartEditSend')));
      await tester.pumpAndSettle();
      expect(orders.calls, ['edit o1 {0: 2.0} {i9: 2.0} 18.0']);
    });

    testWidgets('confirmed with a discount: the store sees it', (tester) async {
      _tallView(tester);
      final orders = _FakeOrders(
        _cartOrder(
          status: StoreOrderStatus.preparing,
          goodsPrice: 15,
          discount: 3,
        ),
      );
      await tester.pumpWidget(
        _app(
          StoreOrdersScreen(
            token: 't',
            service: orders,
            initialTab: StoreOrderTab.preparing,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('خصمك للزبون: 3.00 ₪'), findsOneWidget);
      expect(find.byKey(const Key('storeOrderEditCart-o1')), findsNothing);
    });
  });

  testWidgets('the store\'s home: «قائمتي» and this month', (tester) async {
    _tallView(tester);
    final orders = _FakeOrders(_cartOrder())
      ..counts = const StoreOrderList(
        monthOrders: 12,
        monthSales: 340.5,
        topItems: [
          (name: 'كعك بالسمسم', quantity: 30),
          (name: 'فطيرة جبنة', quantity: 12),
        ],
      );
    await tester.pumpWidget(
      _app(
        StoreHomeScreen(
          live: false,
          orderService: orders,
          user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
          token: 't',
          service: _FakeStoreService(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('12 طلب • 340.50 ₪'), findsOneWidget);
    expect(
      find.text('الأكثر طلباً: كعك بالسمسم (30)، فطيرة جبنة (12)'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('storeCatalogRow')), findsOneWidget);
    expect(find.text('الأصناف والأسعار والصور'), findsOneWidget);
  });

  group('«صنف جديد», one tidy page (the owner\'s «ب», 2026-12-22)', () {
    Future<_FakeCatalog> openForm(
      WidgetTester tester, {
      StoreCatalogItem? item,
    }) async {
      _tallView(tester);
      final service = _FakeCatalog([
        StoreCatalogCategory(id: 'c1', name: 'عطور نسائية', items: [?item]),
        const StoreCatalogCategory(id: 'c2', name: 'مكياج'),
      ]);
      await tester.pumpWidget(
        _app(
          StoreCatalogScreen(
            token: 't',
            service: service,
            sectionName: 'عطور وتجميل',
            pickImage: (_) async => _picture,
          ),
        ),
      );
      await tester.pumpAndSettle();
      if (item == null) {
        await tester.tap(find.byKey(const Key('storeCatalogNewItem')));
      } else {
        await tester.tap(find.byKey(Key('storeCatalogItem-${item.id}')));
      }
      await tester.pumpAndSettle();
      return service;
    }

    bool done(WidgetTester tester, String step) => find
        .descendant(
          of: find.byKey(Key('storeItemStep-$step')),
          matching: find.byIcon(Icons.check),
        )
        .evaluate()
        .isNotEmpty;

    testWidgets('the customer\'s view follows what is written; ✓ once done; '
        'the section by its button', (tester) async {
      final service = await openForm(tester);
      String live(String key) =>
          tester.widget<Text>(find.byKey(Key('storeItemLive$key'))).data!;
      expect(live('Name'), 'اسم الصنف');
      expect(live('Price'), '— ₪');
      expect(done(tester, 'namePrice'), isFalse);
      expect(done(tester, 'pictures'), isFalse);

      await tester.enterText(
        find.byKey(const Key('storeItemName')),
        'عطر ياسمين الليل',
      );
      await tester.enterText(find.byKey(const Key('storeItemPrice')), '69');
      await tester.enterText(find.byKey(const Key('storeItemUnit')), 'زجاجة');
      await tester.pumpAndSettle();
      expect(live('Name'), 'عطر ياسمين الليل');
      expect(live('Price'), '69.00 ₪ / زجاجة');
      expect(done(tester, 'namePrice'), isTrue);

      await tester.tap(find.byKey(const Key('storeItemPhotoAdd')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storePictureCamera')));
      await tester.pumpAndSettle();
      expect(done(tester, 'pictures'), isTrue);

      // «أحجام» on: its card under its switch; a size that adds → «من».
      await tester.tap(find.byKey(const Key('storeItemAddPreset-0')));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<TextField>(find.byKey(const Key('storeItemGroupName-0')))
            .controller!
            .text,
        'الحجم',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionName-0-0')),
        '50 مل',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionName-0-1')),
        '100 مل',
      );
      await tester.enterText(
        find.byKey(const Key('storeItemOptionPrice-0-1')),
        '40',
      );
      await tester.pumpAndSettle();
      expect(live('Price'), 'من 69.00 ₪ / زجاجة');

      await tester.ensureVisible(find.byKey(const Key('storeItemCategory-c2')));
      await tester.tap(find.byKey(const Key('storeItemCategory-c2')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      final draft = service.drafts.single;
      expect(draft.categoryId, 'c2');
      expect(draft.unit, 'زجاجة');
      expect(draft.optionGroups.single.options.last.price, 40);
    });

    testWidgets('a switch off takes its question away', (tester) async {
      final service = await openForm(tester);
      await tester.tap(find.byKey(const Key('storeItemAddPreset-1')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeItemGroup-0')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeItemAddPreset-1')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeItemGroup-0')), findsNothing);
      await tester.enterText(find.byKey(const Key('storeItemName')), 'عطر');
      await tester.enterText(find.byKey(const Key('storeItemPrice')), '20');
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      expect(service.drafts.single.optionGroups, isEmpty);
    });

    testWidgets('a saved «الحجم» sits under «أحجام», already on', (
      tester,
    ) async {
      await openForm(
        tester,
        item: _item(
          'p1',
          'عطر ورد',
          75,
          groups: const [
            StoreOptionGroup(
              name: 'الحجم',
              options: [
                StoreItemOption(name: '50 مل'),
                StoreItemOption(name: '100 مل', price: 30),
              ],
            ),
          ],
        ),
      );
      bool on(int i) => tester
          .widget<SwitchListTile>(find.byKey(Key('storeItemAddPreset-$i')))
          .value;
      expect(on(0), isTrue);
      expect(on(1), isFalse);
      expect(find.byKey(const Key('storeItemGroup-0')), findsOneWidget);
      expect(
        tester.widget<Text>(find.byKey(const Key('storeItemLivePrice'))).data,
        'من 75.00 ₪',
      );
    });
  });
}

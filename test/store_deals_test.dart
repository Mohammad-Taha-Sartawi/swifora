// «خصومات وعروض المتاجر» (the owner, 2026-12-17): the store puts an item
// on offer from «قائمتي» (a lower price for days it chooses), customers
// find it under «تسوّق من المتاجر» and on the deals page.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/screens/store_catalog_screen.dart';
import 'package:swifora/screens/store_deals_screen.dart';
import 'package:swifora/services/app_features.dart';
import 'package:swifora/services/insurance_service.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_deal_parts.dart';
import 'package:swifora/widgets/store_menu_parts.dart';

import 'ux03_screen_harness.dart';

StoreItemDeal _deal(double price, double listPrice, {int days = 5}) =>
    StoreItemDeal(
      price: price,
      listPrice: listPrice,
      percent: ((listPrice - price) / listPrice * 100).round(),
      endsAt: DateTime.now().add(Duration(days: days, minutes: -1)),
    );

class _FakeCatalog extends StoreCatalogService {
  _FakeCatalog(this.items);

  List<StoreCatalogItem> items;
  final List<String> calls = [];

  @override
  Future<StoreCatalog> catalog(String token) async => StoreCatalog(
    categories: [StoreCatalogCategory(id: 'c1', name: 'حلويات', items: items)],
  );

  StoreCatalogItem _with(String id, StoreItemDeal? deal) {
    final old = items.firstWhere((item) => item.id == id);
    final item = StoreCatalogItem(
      id: old.id,
      categoryId: old.categoryId,
      name: old.name,
      price: old.price,
      deal: deal,
    );
    items = [for (final entry in items) entry.id == id ? item : entry];
    return item;
  }

  @override
  Future<StoreCatalogItem> setDeal(
    String token,
    String id, {
    required double price,
    required int days,
  }) async {
    calls.add('deal $id $price $days');
    final old = items.firstWhere((item) => item.id == id);
    return _with(id, _deal(price, old.price, days: days));
  }

  @override
  Future<StoreCatalogItem> stopDeal(String token, String id) async {
    calls.add('stop $id');
    return _with(id, null);
  }
}

Widget _app(Widget home) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(create: (_) => NotificationBloc()),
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

ShopStore _store(String id, String name, String section, {bool open = true}) =>
    ShopStore.fromJson({
      'id': id,
      'name': name,
      'sectionId': 'sec-$section',
      'sectionName': section,
      'governorate': 'رام الله والبيرة',
      'area': 'Al-Bireh',
      'location': {'lat': 31.9, 'lng': 35.2},
      'open': open,
      'hasCatalog': true,
    });

StoreCatalogItem _offered(String id, String name, double price, double was) =>
    StoreCatalogItem(
      id: id,
      categoryId: '',
      name: name,
      price: price,
      deal: _deal(price, was),
    );

final _deals = StoreDeals(
  deals: [
    StoreDealRow(
      item: _offered('i1', 'شاورما عربي', 12, 20),
      store: _store('s1', 'مطعم الزيتون', 'مطاعم'),
    ),
    StoreDealRow(
      item: _offered('i4', 'فلافل', 8, 10),
      store: _store('s1', 'مطعم الزيتون', 'مطاعم'),
    ),
    StoreDealRow(
      item: _offered('i2', 'كنافة نابلسية', 15, 20),
      store: _store('s2', 'روما', 'حلويات'),
    ),
    StoreDealRow(
      item: _offered('i3', 'زيت زيتون', 34, 40),
      store: _store('s3', 'سوبرماركت النور', 'سوبرماركت', open: false),
    ),
  ],
  sections: const [
    StoreDealSection(id: 'sec-مطاعم', name: 'مطاعم', count: 2),
    StoreDealSection(id: 'sec-حلويات', name: 'حلويات', count: 1),
    StoreDealSection(id: 'sec-سوبرماركت', name: 'سوبرماركت', count: 1),
  ],
  maxPercent: 40,
);

class _DealsOnly extends StoreCatalogService {
  _DealsOnly(this.result, {this.storeMenu = const []});

  final StoreDeals result;
  final List<StoreCatalogCategory> storeMenu;
  final List<String> asked = [];

  @override
  Future<StoreDeals> deals(String token, {String governorate = ''}) async {
    asked.add(governorate);
    return result;
  }

  @override
  Future<List<StoreCatalogCategory>> menu(String token, String storeId) async =>
      storeMenu;
}

class _OneStore extends StoreService {
  _OneStore(this.shop);

  final ShopStore shop;

  @override
  Future<ShopStore> store(String token, String id) async => shop;
}

class _Insurance extends InsuranceService {
  @override
  Future<InsuranceWallet> mine(String token) async =>
      const InsuranceWallet(enabled: true, fee: 1);
}

/// مطعم الزيتون's list: an item off offer, and two on offer in two
/// sections (the smaller discount listed first).
final _zaytounMenu = [
  StoreCatalogCategory(
    id: 'c1',
    name: 'سندويشات',
    items: [
      StoreCatalogItem(id: 'i9', categoryId: 'c1', name: 'كباب', price: 15),
      _offered('i4', 'فلافل', 8, 10),
    ],
  ),
  StoreCatalogCategory(
    id: 'c2',
    name: 'وجبات',
    items: [_offered('i1', 'شاورما عربي', 12, 20)],
  ),
];

class _Sections extends StoreService {
  @override
  Future<List<StoreSection>> sections() async => const [
    StoreSection(id: 'sec-مطاعم', name: 'مطاعم'),
  ];
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('an offer is read from the server; a wrong or ended one is not', () {
    final deal = StoreItemDeal.fromJson({
      'price': 28,
      'listPrice': 35,
      'percent': 20,
      'endsAt': DateTime.now()
          .add(const Duration(days: 7))
          .toUtc()
          .toIso8601String(),
    })!;
    expect(deal.price, 28);
    expect(deal.percent, 20);
    expect(deal.daysLeft(), 7);
    expect(StoreItemDeal.fromJson(null), isNull);
    expect(
      StoreItemDeal.fromJson({
        'price': 40,
        'listPrice': 35,
        'endsAt': '2030-01-01T00:00:00Z',
      }),
      isNull,
    );
    final item = StoreCatalogItem.fromCustomerJson({
      'id': 'i1',
      'name': 'بقلاوة',
      'price': 28,
      'available': true,
      'deal': {
        'price': 28,
        'listPrice': 35,
        'percent': 20,
        'endsAt': '2030-01-01T00:00:00Z',
      },
    });
    expect(item.price, 28);
    expect(item.deal!.listPrice, 35);
    final page = StoreDeals.fromJson({
      'deals': [
        {
          'item': {
            'id': 'i1',
            'name': 'بقلاوة',
            'price': 28,
            'available': true,
            'deal': {
              'price': 28,
              'listPrice': 35,
              'percent': 20,
              'endsAt': '2030-01-01T00:00:00Z',
            },
          },
          'store': {'id': 's1', 'name': 'روما', 'open': true},
        },
        // Not on offer any more: left out.
        {
          'item': {'id': 'i2', 'name': 'كيك', 'price': 10, 'available': true},
          'store': {'id': 's1', 'name': 'روما', 'open': true},
        },
      ],
      'sections': [
        {'id': 'x', 'name': 'حلويات', 'count': 1},
      ],
      'maxPercent': 20,
    });
    expect(page.count, 1);
    expect(page.deals.single.store.name, 'روما');
    expect(page.sections.single.count, 1);
    expect(page.maxPercent, 20);
  });

  testWidgets('«قائمتي»: ⋮ → «ضع في العروض»: price below the item\'s, a '
      'week, it starts; the row shows it; «إيقاف العرض» ends it', (
    tester,
  ) async {
    _tallView(tester);
    final service = _FakeCatalog([
      const StoreCatalogItem(
        id: 'b1',
        categoryId: 'c1',
        name: 'بقلاوة',
        price: 35,
      ),
    ]);
    await tester.pumpWidget(
      _app(StoreCatalogScreen(token: 't', service: service)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeCatalogItemMenu-b1')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeItemAction-deal')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeDealSheet')), findsOneWidget);
    expect(find.textContaining('سعره الآن: 35.00 ₪'), findsOneWidget);

    // Not below its price: refused, the button off.
    await tester.enterText(find.byKey(const Key('storeDealPrice')), '35');
    await tester.pump();
    expect(find.text('سعر العرض لازم يكون أقل من 35.00 ₪'), findsOneWidget);
    FilledButton save() =>
        tester.widget<FilledButton>(find.byKey(const Key('storeDealSave')));
    expect(save().onPressed, isNull);

    await tester.enterText(find.byKey(const Key('storeDealPrice')), '28');
    await tester.pump();
    expect(find.byKey(const Key('storeDealPercent')), findsOneWidget);
    expect(find.text(storeDealPercent(20)), findsOneWidget);
    expect(
      find.text('الزبون بيشوف 35.00 ₪ مشطوب وجنبه 28.00 ₪'),
      findsOneWidget,
    );
    // A week is chosen to start with; the end date is shown.
    expect(find.byKey(const Key('storeDealEnds')), findsOneWidget);

    // A number of days: 1 to 30.
    await tester.tap(find.byKey(const Key('storeDealDays-custom')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('storeDealDaysField')), '45');
    await tester.pump();
    expect(find.text('من يوم إلى 30 يوماً'), findsOneWidget);
    expect(save().onPressed, isNull);
    await tester.tap(find.byKey(const Key('storeDealDays-3')));
    await tester.pumpAndSettle();
    expect(save().onPressed, isNotNull);

    await tester.ensureVisible(find.byKey(const Key('storeDealSave')));
    await tester.tap(find.byKey(const Key('storeDealSave')));
    await tester.pumpAndSettle();
    expect(service.calls, ['deal b1 28.0 3']);
    expect(find.text('بدأ العرض: الزبائن بيشوفوه الآن'), findsOneWidget);
    // The row: the offer price, the old one struck, «عرض -20% · باقي 3 أيام».
    expect(find.byKey(const Key('storeCatalogDeal-b1')), findsOneWidget);
    expect(find.textContaining('باقي 3 أيام'), findsOneWidget);
    final struck = tester.widget<Text>(find.text('35.00 ₪'));
    expect(struck.style?.decoration, TextDecoration.lineThrough);

    // Stop it early.
    await tester.tap(find.byKey(const Key('storeCatalogItemMenu-b1')));
    await tester.pumpAndSettle();
    expect(find.text('تعديل العرض'), findsOneWidget);
    await tester.tap(find.byKey(const Key('storeItemAction-stopDeal')));
    await tester.pumpAndSettle();
    expect(service.calls.last, 'stop b1');
    expect(find.byKey(const Key('storeCatalogDeal-b1')), findsNothing);
  });

  testWidgets('the owner turned the offers off: no new one, the store reads '
      'why, and may still stop its own', (tester) async {
    _tallView(tester);
    addTearDown(() => AppFeatures.instance.off.value = const {});
    AppFeatures.instance.off.value = {AppFeature.deals: 'العروض واقفة'};
    final service = _FakeCatalog([
      const StoreCatalogItem(id: 'b1', categoryId: 'c1', name: 'أ', price: 35),
      _offered('b2', 'ب', 15, 20),
    ]);
    await tester.pumpWidget(
      _app(StoreCatalogScreen(token: 't', service: service)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeCatalogItemMenu-b1')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeItemAction-deal')), findsNothing);
    Navigator.of(tester.element(find.byType(BottomSheet))).pop();
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeCatalogItemMenu-b2')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeItemAction-deal')), findsNothing);
    expect(find.text('العروض واقفة'), findsOneWidget);
    expect(find.byKey(const Key('storeItemAction-stopDeal')), findsOneWidget);
  });

  testWidgets('the store\'s page shows an offered item\'s old price struck', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: StoreMenuItemTile(
            item: _offered('i2', 'كنافة', 15, 20),
            onTap: () {},
          ),
        ),
      ),
    );
    expect(find.text('15.00 ₪'), findsOneWidget);
    expect(
      tester.widget<Text>(find.text('20.00 ₪')).style?.decoration,
      TextDecoration.lineThrough,
    );
    expect(find.byKey(const Key('storeMenuDeal-i2')), findsOneWidget);
  });

  testWidgets('the deals page: one card per store with its offers in a row, '
      'biggest discount first, a closed store last and faded, no «+»', (
    tester,
  ) async {
    _tallView(tester);
    final service = _DealsOnly(_deals);
    await tester.pumpWidget(
      _app(
        StoreDealsScreen(
          token: 't',
          governorate: 'Ramallah',
          catalogService: service,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(service.asked, ['Ramallah']);
    expect(find.text('خصومات وعروض المتاجر'), findsOneWidget);
    expect(find.text('الكل 4'), findsOneWidget);

    // Stores: the biggest discount first, the closed one last.
    final tops = [
      for (final id in ['s1', 's2', 's3'])
        tester.getTopLeft(find.byKey(Key('dealsStore-$id'))).dy,
    ];
    expect(tops[0] < tops[1] && tops[1] < tops[2], isTrue);

    // مطعم الزيتون's two offers sit together in its card, side by side.
    final zaytoun = find.byKey(const Key('dealsStore-s1'));
    for (final id in ['i1', 'i4']) {
      expect(
        find.descendant(of: zaytoun, matching: find.byKey(Key('dealCard-$id'))),
        findsOneWidget,
      );
    }
    expect(
      tester.getTopLeft(find.byKey(const Key('dealCard-i1'))).dy,
      tester.getTopLeft(find.byKey(const Key('dealCard-i4'))).dy,
    );
    // Arabic: the first offer is on the right.
    expect(
      tester.getTopLeft(find.byKey(const Key('dealCard-i1'))).dx >
          tester.getTopLeft(find.byKey(const Key('dealCard-i4'))).dx,
      isTrue,
    );
    expect(find.text('عرضان · خصم لحد 40%'), findsOneWidget);
    expect(find.text(storeDealPercent(40)), findsOneWidget);
    expect(find.text('عرض واحد · خصم 15%'), findsOneWidget);

    // The closed store is faded with «مغلق»; open ones are not.
    Opacity fade(String id) => tester.widget<Opacity>(
      find
          .ancestor(
            of: find.byKey(Key('dealsStore-$id')),
            matching: find.byType(Opacity),
          )
          .first,
    );
    expect(fade('s3').opacity, lessThan(1));
    expect(fade('s1').opacity, 1);
    expect(
      find.descendant(
        of: find.byKey(const Key('dealsStore-s3')),
        matching: find.text('مغلق'),
      ),
      findsOneWidget,
    );

    // No «+» or «أضف» on the offers (the owner, 2026-12-22).
    expect(find.byIcon(Icons.add), findsNothing);
    expect(find.text('أضف'), findsNothing);

    await tester.tap(find.byKey(const Key('dealsSection-sec-حلويات')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('dealsStore-s2')), findsOneWidget);
    expect(find.byKey(const Key('dealsStore-s1')), findsNothing);
    await tester.tap(find.byKey(const Key('dealsSection-all')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('dealsStore-s1')), findsOneWidget);
  });

  testWidgets('a tap on an offer opens that item on its store\'s page; '
      '«المتجر» opens the store', (tester) async {
    _tallView(tester);
    final zaytoun = _store('s1', 'مطعم الزيتون', 'مطاعم');
    await tester.pumpWidget(
      _app(
        StoreDealsScreen(
          token: 't',
          governorate: 'Ramallah',
          catalogService: _DealsOnly(_deals, storeMenu: _zaytounMenu),
          storeService: _OneStore(zaytoun),
          insuranceService: _Insurance(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('dealCard-i4')));
    await tester.pumpAndSettle();
    expect(find.byType(ShopStoreScreen), findsOneWidget);
    // The item's window is open, to choose and put it in the cart.
    expect(find.byKey(const Key('storeItemAdd')), findsOneWidget);
    expect(find.text('فلافل'), findsWidgets);

    tester
        .state<NavigatorState>(find.byType(Navigator).first)
        .popUntil((route) => route.isFirst);
    await tester.pumpAndSettle();
    expect(find.byType(ShopStoreScreen), findsNothing);

    await tester.tap(find.byKey(const Key('dealsOpenStore-s1')));
    await tester.pumpAndSettle();
    expect(find.byType(ShopStoreScreen), findsOneWidget);
    expect(find.byKey(const Key('storeItemAdd')), findsNothing);
  });

  testWidgets('the store\'s page: «عروض المتجر» above its sections, biggest '
      'first; a tap opens the item', (tester) async {
    _tallView(tester);
    final zaytoun = _store('s1', 'مطعم الزيتون', 'مطاعم');
    await tester.pumpWidget(
      _app(
        ShopStoreScreen(
          token: 't',
          store: zaytoun,
          service: _OneStore(zaytoun),
          catalogService: _DealsOnly(
            const StoreDeals(),
            storeMenu: _zaytounMenu,
          ),
          insuranceService: _Insurance(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final strip = find.byKey(const Key('shopStoreDeals'));
    expect(strip, findsOneWidget);
    expect(find.text('عروض المتجر'), findsOneWidget);
    expect(find.text('· 2'), findsOneWidget);
    // Both offers, from two sections, biggest first (on the right).
    final first = tester.getTopLeft(find.byKey(const Key('shopStoreDeal-i1')));
    final second = tester.getTopLeft(find.byKey(const Key('shopStoreDeal-i4')));
    expect(first.dx > second.dx, isTrue);
    expect(find.byKey(const Key('shopStoreDeal-i9')), findsNothing);
    // Above the section chips.
    expect(
      tester.getTopLeft(strip).dy <
          tester.getTopLeft(find.byKey(const Key('shopMenuCategory-c1'))).dy,
      isTrue,
    );

    await tester.tap(find.byKey(const Key('shopStoreDeal-i1')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeItemAdd')), findsOneWidget);
  });

  testWidgets('a store with no offers has no «عروض المتجر»', (tester) async {
    _tallView(tester);
    final zaytoun = _store('s1', 'مطعم الزيتون', 'مطاعم');
    await tester.pumpWidget(
      _app(
        ShopStoreScreen(
          token: 't',
          store: zaytoun,
          service: _OneStore(zaytoun),
          catalogService: _DealsOnly(
            const StoreDeals(),
            storeMenu: [
              StoreCatalogCategory(
                id: 'c1',
                name: 'سندويشات',
                items: [
                  StoreCatalogItem(
                    id: 'i9',
                    categoryId: 'c1',
                    name: 'كباب',
                    price: 15,
                  ),
                ],
              ),
            ],
          ),
          insuranceService: _Insurance(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('shopStoreDeals')), findsNothing);
    expect(find.byKey(const Key('storeMenuItem-i9')), findsOneWidget);
  });

  testWidgets('no offers: the page says so', (tester) async {
    await tester.pumpWidget(
      _app(
        StoreDealsScreen(
          token: 't',
          governorate: 'Ramallah',
          catalogService: _DealsOnly(const StoreDeals()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('dealsEmpty')), findsOneWidget);
  });

  group('the customer\'s home', () {
    late Ux03Harness harness;

    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
    });
    tearDown(() => harness.dispose());

    Future<void> pumpHome(WidgetTester tester, StoreDeals deals) async {
      tester.view.physicalSize = const Size(1080, 6000);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        harness.app(
          HomeScreen(
            user: Ux03Harness.customer,
            role: 'customer',
            token: 'test-token',
            storeService: _Sections(),
            catalogService: _DealsOnly(deals),
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('ar'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 500));
    }

    Future<void> leave(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(milliseconds: 500));
    }

    testWidgets('«خصومات وعروض المتاجر» under «تسوّق من المتاجر», with how '
        'many and the biggest discount', (tester) async {
      await pumpHome(tester, _deals);
      final row = find.byKey(const Key('dealsEntryRow'));
      expect(row, findsOneWidget);
      expect(
        tester.getTopLeft(row).dy >
            tester.getTopLeft(find.byKey(const Key('shopEntryRow'))).dy,
        isTrue,
      );
      expect(find.text('4 عروض · خصم لحد 40%'), findsOneWidget);
      await leave(tester);
    });

    testWidgets('no offers: no row', (tester) async {
      await pumpHome(tester, const StoreDeals());
      expect(find.byKey(const Key('shopEntryRow')), findsOneWidget);
      expect(find.byKey(const Key('dealsEntryRow')), findsNothing);
      await leave(tester);
    });
  });
}

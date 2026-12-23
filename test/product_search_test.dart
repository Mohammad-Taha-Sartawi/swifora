// «بحث المنتج» (the owner, 2026-12-18): the search at the top of تسوّق
// also finds items by name in every store ("شاورما" shows every store that
// sells it), above the stores; each says its store, a closed store and a
// sold-out item are faded and said; tapping one opens its store with the
// item open. With items found and no store of that name, the page does not
// say "nothing found".
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/shop_sections_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_service.dart';

import 'ux03_screen_harness.dart';

const _food = StoreSection(id: 'sec1', name: 'مطاعم', storesCount: 2);

const _zaytoon = ShopStore(
  id: 's1',
  name: 'مطعم الزيتون',
  sectionName: 'مطاعم',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  open: true,
);
const _closed = ShopStore(
  id: 's2',
  name: 'مطعم المسا',
  sectionName: 'مطاعم',
  governorate: 'Nablus',
  area: 'Nablus',
);

final _rows = [
  StoreDealRow(
    item: StoreCatalogItem(
      id: 'i1',
      categoryId: '',
      name: 'شاورما دجاج',
      price: 12,
      deal: StoreItemDeal(
        price: 12,
        listPrice: 15,
        percent: 20,
        endsAt: DateTime(2030),
      ),
    ),
    store: _zaytoon,
  ),
  const StoreDealRow(
    item: StoreCatalogItem(
      id: 'i2',
      categoryId: '',
      name: 'شاورما عربي',
      price: 9,
    ),
    store: _closed,
  ),
  const StoreDealRow(
    item: StoreCatalogItem(
      id: 'i3',
      categoryId: '',
      name: 'شاورما لحمة',
      price: 14,
      status: StoreItemStatus.soldOut,
    ),
    store: _zaytoon,
  ),
];

class _Search extends StoreService {
  final List<String> governorates = [];

  @override
  Future<List<StoreSection>> sections() async => const [_food];

  @override
  Future<ShopStorePage> search({
    required String token,
    required String search,
    int page = 1,
    String governorate = '',
  }) async {
    governorates.add(governorate);
    final items = search.contains('شاورما') ? _rows : <StoreDealRow>[];
    final stores = search.contains('الزيتون') ? [_zaytoon] : <ShopStore>[];
    return ShopStorePage(stores: stores, total: stores.length, items: items);
  }

  @override
  Future<ShopStore> store(String token, String id) async =>
      id == _closed.id ? _closed : _zaytoon;
}

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  Future<_Search> pump(WidgetTester tester) async {
    final service = _Search();
    await tester.pumpWidget(
      harness.app(
        ShopSectionsScreen(
          token: 't',
          governorate: 'Ramallah',
          service: service,
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.pumpAndSettle();
    return service;
  }

  final box = find.byKey(const Key('shopSectionSearch'));
  Finder item(String id) => find.byKey(Key('shopSearchItem:$id'));
  String text(WidgetTester tester, String key) =>
      tester.widget<Text>(find.byKey(Key(key))).data ?? '';

  testWidgets('items found come first, each with its store and price', (
    tester,
  ) async {
    final service = await pump(tester);
    await tester.enterText(box, 'شاورما');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));

    // The customer's governorate goes with the search.
    expect(service.governorates, ['Ramallah']);
    expect(find.byKey(const Key('shopSearchItemsTitle')), findsOneWidget);
    for (final id in ['i1', 'i2', 'i3']) {
      expect(item(id), findsOneWidget);
    }
    expect(
      tester.getTopLeft(item('i1')).dy,
      lessThan(tester.getTopLeft(item('i2')).dy),
    );
    expect(text(tester, 'shopSearchItemStore:i1'), 'مطعم الزيتون · Al-Bireh');
    // A closed store says so; a sold-out item says «نفد».
    expect(text(tester, 'shopSearchItemStore:i2'), contains('مغلق الآن'));
    expect(find.byKey(const Key('shopSearchItemSoldOut:i3')), findsOneWidget);
    expect(find.byKey(const Key('shopSearchItemSoldOut:i1')), findsNothing);
    // The offer price, and the old one.
    expect(find.text('12.00 ₪'), findsOneWidget);
    expect(find.text('15.00 ₪'), findsOneWidget);
    // No store is named شاورما: no "nothing found".
    expect(find.byKey(const Key('shopSearchEmpty')), findsNothing);
    expect(find.byKey(const Key('shopSectionNoMatch')), findsNothing);
  });

  testWidgets('an item opens its store with the item open', (tester) async {
    await pump(tester);
    await tester.enterText(box, 'شاورما');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    await tester.tap(item('i2'));
    await tester.pumpAndSettle();
    final screen = tester.widget<ShopStoreScreen>(find.byType(ShopStoreScreen));
    expect(screen.store.id, 's2');
    expect(screen.openItemId, 'i2');
  });

  testWidgets('stores of that name still show under the items', (tester) async {
    await pump(tester);
    await tester.enterText(box, 'الزيتون');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(find.byKey(const Key('shopSearchItemsTitle')), findsNothing);
    expect(find.byKey(const Key('shopSearchStore:s1')), findsOneWidget);
  });

  testWidgets('nothing at all: the stores part says nothing found', (
    tester,
  ) async {
    await pump(tester);
    await tester.enterText(box, 'لا شيء');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(find.byKey(const Key('shopSearchItemsTitle')), findsNothing);
    expect(find.byKey(const Key('shopSearchEmpty')), findsOneWidget);
  });
}

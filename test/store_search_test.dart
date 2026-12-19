// The search at the top of تسوّق (the owner, 2026-12-12): from two letters
// it finds stores by name in every section (GET /api/stores/search), after
// the customer stops typing; loading, nothing found, a failure with retry;
// a store found opens as from its section; clearing the box shows the
// sections again.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/shop_sections_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/services/store_service.dart';

import 'ux03_screen_harness.dart';

const _food = StoreSection(id: 'sec1', name: 'مطاعم', storesCount: 2);
const _sweets = StoreSection(id: 'sec2', name: 'حلويات', storesCount: 1);

const _ahmadFood = ShopStore(
  id: 's1',
  name: 'مطعم أحمد',
  sectionName: 'مطاعم',
  governorate: 'Nablus',
  area: 'Nablus',
);
const _ahmadSweets = ShopStore(
  id: 's2',
  name: 'حلويات احمد',
  sectionName: 'حلويات',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  open: true,
);

class _SearchStores extends StoreService {
  final List<({String search, int page})> searched = [];
  bool fails = false;
  bool morePages = false;

  @override
  Future<List<StoreSection>> sections() async => const [_food, _sweets];

  @override
  Future<ShopStorePage> search({
    required String token,
    required String search,
    int page = 1,
    String governorate = '',
  }) async {
    searched.add((search: search.trim(), page: page));
    if (fails) throw const StoreRequestException('تعذر الاتصال بالخادم');
    if (page == 2) {
      return const ShopStorePage(stores: [_ahmadFood], page: 2, pages: 2);
    }
    final found = search.contains('حمد')
        ? [_ahmadSweets, if (!morePages) _ahmadFood]
        : <ShopStore>[];
    return ShopStorePage(
      stores: found,
      pages: morePages ? 2 : 1,
      total: found.length,
    );
  }

  @override
  Future<ShopStore> store(String token, String id) async =>
      id == _ahmadSweets.id ? _ahmadSweets : _ahmadFood;
}

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  Future<_SearchStores> pump(WidgetTester tester, [_SearchStores? s]) async {
    final service = s ?? _SearchStores();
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
  Finder store(String id) => find.byKey(Key('shopSearchStore:$id'));

  testWidgets('waits for the customer to stop typing, then searches once', (
    tester,
  ) async {
    final service = await pump(tester);

    await tester.enterText(box, 'ا');
    await tester.pump(const Duration(seconds: 1));
    expect(service.searched, isEmpty, reason: 'one letter: sections only');
    expect(find.byKey(const Key('shopSearchResults')), findsNothing);

    await tester.enterText(box, 'اح');
    await tester.pump(const Duration(milliseconds: 200));
    await tester.enterText(box, 'احمد');
    await tester.pump(const Duration(milliseconds: 200));
    expect(service.searched, isEmpty);
    expect(find.byKey(const Key('shopSearchLoading')), findsOneWidget);

    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();
    expect(service.searched, [(search: 'احمد', page: 1)]);
    expect(find.byKey(const Key('shopSearchLoading')), findsNothing);

    // Open first, each with its section; no section is called احمد.
    expect(store('s2'), findsOneWidget);
    expect(store('s1'), findsOneWidget);
    expect(
      tester.getTopLeft(store('s2')).dy,
      lessThan(tester.getTopLeft(store('s1')).dy),
    );
    expect(
      tester
          .widget<Text>(find.byKey(const Key('shopSearchStoreWhere:s1')))
          .data,
      startsWith('مطاعم'),
    );
    expect(find.byKey(const Key('shopSearchStoresTitle')), findsOneWidget);
    expect(find.byKey(const Key('shopSectionNoMatch')), findsNothing);
    expect(find.byKey(const Key('shopSection:sec1')), findsNothing);
  });

  testWidgets('shows the sections that fit too, above the stores', (
    tester,
  ) async {
    await pump(tester);
    await tester.enterText(box, 'حلويات');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(find.byKey(const Key('shopSearchSectionsTitle')), findsOneWidget);
    expect(find.byKey(const Key('shopSection:sec2')), findsOneWidget);
    expect(find.byKey(const Key('shopSection:sec1')), findsNothing);
    expect(find.byKey(const Key('shopSearchEmpty')), findsOneWidget);
  });

  testWidgets('says when no store has that name', (tester) async {
    await pump(tester);
    await tester.enterText(box, 'طائرات');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(find.byKey(const Key('shopSearchEmpty')), findsOneWidget);
    expect(find.text('لا توجد متاجر بهذا الاسم'), findsOneWidget);
    expect(find.byKey(const Key('shopSectionNoMatch')), findsOneWidget);
  });

  testWidgets('a failure is not "nothing found": it says so and retries', (
    tester,
  ) async {
    final service = await pump(tester, _SearchStores()..fails = true);
    await tester.enterText(box, 'احمد');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(find.byKey(const Key('shopSearchError')), findsOneWidget);
    expect(find.text('تعذر الاتصال بالخادم'), findsOneWidget);
    expect(find.byKey(const Key('shopSearchEmpty')), findsNothing);

    service.fails = false;
    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('shopSearchError')),
        matching: find.byIcon(Icons.refresh),
      ),
    );
    await tester.pumpAndSettle();
    expect(service.searched, hasLength(2));
    expect(find.byKey(const Key('shopSearchError')), findsNothing);
    expect(store('s2'), findsOneWidget);
  });

  testWidgets('more results come a page at a time', (tester) async {
    final service = await pump(tester, _SearchStores()..morePages = true);
    await tester.enterText(box, 'احمد');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(store('s1'), findsNothing);
    await tester.tap(find.byKey(const Key('shopSearchMore')));
    await tester.pumpAndSettle();
    expect(service.searched.last, (search: 'احمد', page: 2));
    expect(store('s1'), findsOneWidget);
    expect(find.byKey(const Key('shopSearchMore')), findsNothing);
  });

  testWidgets('a store found opens its page', (tester) async {
    await pump(tester);
    await tester.enterText(box, 'احمد');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    await tester.tap(store('s2'));
    await tester.pumpAndSettle();
    expect(find.byType(ShopStoreScreen), findsOneWidget);
    expect(
      tester.widget<ShopStoreScreen>(find.byType(ShopStoreScreen)).store.id,
      's2',
    );
  });

  testWidgets('clearing the box shows the sections again', (tester) async {
    final service = await pump(tester);
    await tester.enterText(box, 'احمد');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(store('s2'), findsOneWidget);

    await tester.tap(find.byKey(const Key('shopSectionSearchClear')));
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(find.byKey(const Key('shopSearchResults')), findsNothing);
    expect(store('s2'), findsNothing);
    expect(find.byKey(const Key('shopSection:sec1')), findsOneWidget);
    expect(find.byKey(const Key('shopSection:sec2')), findsOneWidget);
    expect(service.searched, hasLength(1));

    // Typing and clearing before the wait ends sends nothing.
    await tester.enterText(box, 'مطعم');
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.byKey(const Key('shopSectionSearchClear')));
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(service.searched, hasLength(1));
  });

  testWidgets('English: the same states in the reader\'s language', (
    tester,
  ) async {
    final service = _SearchStores();
    await tester.pumpWidget(
      harness.app(
        ShopSectionsScreen(token: 't', governorate: '', service: service),
        themeMode: ThemeMode.dark,
        locale: const Locale('en'),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(box, 'zz');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(find.text('No stores with this name'), findsOneWidget);
    expect(find.text('Stores with this name'), findsOneWidget);
  });
}

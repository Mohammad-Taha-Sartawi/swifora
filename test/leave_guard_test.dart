// «رجوع» by mistake (the owner, 2026-12-23): a new item or a new order that
// was written in asks before it is left; an untouched one does not.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/create_order_screen.dart';
import 'package:swifora/screens/store_item_form_screen.dart';
import 'package:swifora/services/store_catalog_service.dart';

import 'ux03_screen_harness.dart';

class _Catalog extends StoreCatalogService {
  int saved = 0;

  @override
  Future<StoreCatalogItem> addItem(String token, StoreItemDraft draft) async {
    saved++;
    return StoreCatalogItem(
      id: 'new',
      categoryId: 'c1',
      name: draft.name,
      price: draft.price,
    );
  }
}

const _title = 'Leave this page?';

void main() {
  late Ux03Harness harness;
  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  /// [form] opened over a page, as the app opens it.
  Future<void> open(WidgetTester tester, Widget form) async {
    tester.view.physicalSize = const Size(500, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      harness.app(
        Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => Navigator.of(
                  context,
                ).push(MaterialPageRoute<void>(builder: (_) => form)),
                child: const Text('before'),
              ),
            ),
          ),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await tester.tap(find.text('before'));
    await tester.pumpAndSettle();
  }

  /// The phone's back button.
  Future<void> back(WidgetTester tester) async {
    await tester.pump();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
  }

  Widget itemForm(_Catalog catalog, {StoreCatalogItem? item}) =>
      StoreItemFormScreen(
        token: 't',
        categories: const [
          StoreCatalogCategory(id: 'c1', name: 'Meals'),
          StoreCatalogCategory(id: 'c2', name: 'Drinks'),
        ],
        service: catalog,
        item: item,
      );

  testWidgets('a new item: asked once something is typed; stay keeps it', (
    tester,
  ) async {
    await open(tester, itemForm(_Catalog()));
    await tester.enterText(find.byKey(const Key('storeItemName')), 'Pizza');
    await back(tester);
    expect(find.text(_title), findsOneWidget);
    await tester.tap(find.text('Keep writing'));
    await tester.pumpAndSettle();
    expect(find.text('Pizza'), findsWidgets);

    await back(tester);
    await tester.tap(find.text('Leave'));
    await tester.pumpAndSettle();
    expect(find.byType(StoreItemFormScreen), findsNothing);
  });

  testWidgets('an item untouched, or put back as it was, is left at once', (
    tester,
  ) async {
    const item = StoreCatalogItem(
      id: 'i1',
      categoryId: 'c1',
      name: 'Shawarma',
      price: 12.5,
      optionGroups: [
        StoreOptionGroup(
          id: 'g',
          name: 'Size',
          options: [StoreItemOption(id: 'a', name: 'Big', price: 2)],
        ),
      ],
    );
    await open(tester, itemForm(_Catalog(), item: item));
    await back(tester);
    expect(find.text(_title), findsNothing);
    expect(find.byType(StoreItemFormScreen), findsNothing);

    await tester.tap(find.text('before'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('storeItemName')), 'Shaw');
    await tester.enterText(find.byKey(const Key('storeItemName')), 'Shawarma');
    await back(tester);
    expect(find.byType(StoreItemFormScreen), findsNothing);
  });

  testWidgets('a saved item leaves by itself, nothing is asked', (
    tester,
  ) async {
    final catalog = _Catalog();
    await open(tester, itemForm(catalog));
    await tester.enterText(find.byKey(const Key('storeItemName')), 'Pizza');
    await tester.enterText(find.byKey(const Key('storeItemPrice')), '25');
    await tester.tap(find.byKey(const Key('storeItemSave')));
    await tester.pumpAndSettle();
    expect(catalog.saved, 1);
    expect(find.text(_title), findsNothing);
    expect(find.byType(StoreItemFormScreen), findsNothing);
  });

  testWidgets('a new order: asked once something is typed', (tester) async {
    await open(
      tester,
      CreateOrderScreen(user: Ux03Harness.customer, token: 't'),
    );
    await back(tester);
    expect(find.byType(CreateOrderScreen), findsNothing);

    await tester.tap(find.text('before'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('orderLocationField')),
      'Near the mosque',
    );
    await tester.pump();
    // The arrow at the top asks as the phone's button does.
    await tester.tap(find.byIcon(Icons.arrow_back_rounded));
    await tester.pumpAndSettle();
    expect(find.text(_title), findsOneWidget);
    await tester.tap(find.text('Keep writing'));
    await tester.pumpAndSettle();
    expect(find.text('Near the mosque'), findsOneWidget);
  });
}

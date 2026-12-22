// «شوف متجرك زي الزبون» (the owner, 2026-12-22): the store looks at its own
// page as customers see it: a band that says it is only to look at, a note
// for the store alone of what customers do not see, and nothing to order.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/screens/store_catalog_screen.dart';
import 'package:swifora/screens/store_mirror_screen.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

ShopStore _store({int favorites = 12}) => ShopStore.fromJson({
  'id': 's1',
  'name': 'ياسمين كوزمتكس',
  'sectionId': 'sec',
  'sectionName': 'عطور وتجميل',
  'governorate': 'سلفيت',
  'area': 'سلفيت',
  'location': {'lat': 32.08, 'lng': 35.18},
  'open': true,
  'hasCatalog': true,
  'favorite': false,
  'favoriteCount': favorites,
});

const _perfume = StoreCatalogItem(
  id: 'p1',
  categoryId: 'c1',
  name: 'عطر ياسمين الليل',
  price: 69,
  optionGroups: [
    StoreOptionGroup(
      name: 'الحجم',
      options: [
        StoreItemOption(name: '50 مل'),
        StoreItemOption(name: '100 مل', price: 40),
      ],
    ),
  ],
);

const _musk = StoreCatalogItem(
  id: 'p3',
  categoryId: 'c1',
  name: 'عطر مسك أبيض',
  price: 60,
  status: StoreItemStatus.soldOut,
);

class _FakeCatalog extends StoreCatalogService {
  _FakeCatalog({this.shown = true});

  bool shown;
  int mirrors = 0;

  @override
  Future<StoreMirror> mirror(String token) async {
    mirrors++;
    return StoreMirror(
      store: _store(),
      menu: const [
        StoreCatalogCategory(
          id: 'c1',
          name: 'عطور نسائية',
          items: [_perfume, _musk],
        ),
      ],
      shownToCustomers: shown,
    );
  }

  // The store's own list: one item it hid, one picture in review.
  @override
  Future<StoreCatalog> catalog(String token) async => const StoreCatalog(
    categories: [
      StoreCatalogCategory(
        id: 'c1',
        name: 'عطور نسائية',
        items: [
          _perfume,
          _musk,
          StoreCatalogItem(
            id: 'p2',
            categoryId: 'c1',
            name: 'عطر ورد جوري',
            price: 75,
            image: StoreReviewedImage(pendingUrl: '/new.jpg'),
          ),
          StoreCatalogItem(
            id: 'p4',
            categoryId: 'c1',
            name: 'عطر قديم',
            price: 50,
            status: StoreItemStatus.hidden,
          ),
        ],
      ),
    ],
  );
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

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('the store\'s page as customers see it, only to look at', (
    tester,
  ) async {
    _tallView(tester);
    final service = _FakeCatalog();
    var opened = 0;
    await tester.pumpWidget(
      _app(
        StoreMirrorScreen(
          token: 't',
          service: service,
          openCatalog: () => opened++,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('متجري عند الزبون'), findsOneWidget);
    expect(find.byKey(const Key('storeMirrorBand')), findsOneWidget);
    expect(find.text('هيك بيشوفك الزبون'), findsOneWidget);
    expect(find.byKey(const Key('storeMirrorUnseen')), findsNothing);
    // What customers do not see, for the store alone.
    expect(
      find.text('مش ظاهرين هون: أصناف مخفية 1 · صور بالمراجعة 1'),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const Key('storeMirrorNote')));
    expect(opened, 1);

    // Its ♡ count shows; nothing to report or order.
    expect(find.byKey(const Key('shopStoreFavorite')), findsOneWidget);
    expect(find.text('12'), findsOneWidget);
    expect(find.byKey(const Key('shopStoreReport')), findsNothing);
    expect(find.byKey(const Key('storeMenuAddOne-p1')), findsNothing);
    expect(find.byKey(const Key('storeMenuChoose-p1')), findsNothing);
    expect(find.text('عطر مسك أبيض'), findsOneWidget);
    expect(find.text('عطر قديم'), findsNothing);

    // The item opens as customers have it, with no «أضف».
    await tester.tap(find.byKey(const Key('storeMenuItem-p1')));
    await tester.pumpAndSettle();
    expect(find.text('100 مل'), findsOneWidget);
    expect(find.byKey(const Key('storeItemMirrorNote')), findsOneWidget);
    expect(find.byKey(const Key('storeItemAdd')), findsNothing);
    expect(find.byKey(const Key('storeItemReport')), findsNothing);
  });

  testWidgets('its section off: the store is told customers cannot find it', (
    tester,
  ) async {
    _tallView(tester);
    await tester.pumpWidget(
      _app(StoreMirrorScreen(token: 't', service: _FakeCatalog(shown: false))),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeMirrorUnseen')), findsOneWidget);
  });

  testWidgets('from «قائمتي»: the 👁 opens the mirror, its note comes back', (
    tester,
  ) async {
    _tallView(tester);
    final service = _FakeCatalog();
    await tester.pumpWidget(
      _app(StoreCatalogScreen(token: 't', service: service)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeCatalogMirror')));
    await tester.pumpAndSettle();
    expect(find.byType(StoreMirrorScreen), findsOneWidget);
    expect(service.mirrors, 1);
    await tester.tap(find.byKey(const Key('storeMirrorNote')));
    await tester.pumpAndSettle();
    expect(find.byType(StoreMirrorScreen), findsNothing);
    expect(find.byType(StoreCatalogScreen), findsOneWidget);
  });
}

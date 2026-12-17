// The stores, stage 2 (docs/stores/requirements.md): the customer's
// تسوّق card under the main card (only while there are store sections),
// the sections, each section's stores (the customer's governorate first,
// another governorate, a search in every governorate, more pages) and one
// store; the store opens and closes itself from its home screen.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/shop_sections_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/screens/shop_stores_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/screens/store_hours_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_section_visual.dart';

import 'ux03_screen_harness.dart';

const _food = StoreSection(id: 'sec1', name: 'مطاعم', storesCount: 3);
const _bakeries = StoreSection(id: 'sec2', name: 'مخابز', storesCount: 83);
const _pharmacies = StoreSection(id: 'sec3', name: 'صيدليات', storesCount: 1);
const _clothes = StoreSection(id: 'sec4', name: 'ملابس');

const _zaytoon = ShopStore(
  id: 's1',
  name: 'مطعم الزيتون',
  sectionName: 'مطاعم',
  description: 'مشاوي وسلطات',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  lat: 31.9,
  lng: 35.2,
  open: true,
);
const _sanabel = ShopStore(
  id: 's2',
  name: 'مطعم السنابل',
  sectionName: 'مطاعم',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
);
const _sea = ShopStore(
  id: 's3',
  name: 'مطعم البحر',
  sectionName: 'مطاعم',
  governorate: 'Nablus',
  area: 'Nablus',
  open: true,
);

// A store with its profile photo and cover (the owner, 2026-12-16).
const _withPictures = ShopStore(
  id: 's9',
  name: 'مطعم منقوشة',
  sectionName: 'مطاعم',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  open: true,
  logoUrl: 'http://x/logo.jpg',
  coverUrl: 'http://x/cover.jpg',
  publicId: '81000000001',
);

class _PicturesStoreService extends _FakeStoreService {
  @override
  Future<ShopStorePage> browse({
    required String token,
    required String sectionId,
    String governorate = '',
    String search = '',
    int page = 1,
  }) async => const ShopStorePage(
    stores: [_withPictures, _sanabel],
    pages: 1,
    total: 2,
  );
}

/// A phone's screen (390×844), as the store's page is seen.
void _phoneView(WidgetTester tester) {
  tester.view.physicalSize = const Size(1170, 2532);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

typedef _Browse = ({String governorate, String search, int page});

class _FakeStoreService extends StoreService {
  _FakeStoreService({
    this.sectionList = const [_food, _bakeries, _pharmacies, _clothes],
    this.profile,
    this.openFails = false,
  });

  final List<StoreSection> sectionList;
  final StoreProfile? profile;
  final bool openFails;
  final List<_Browse> browsed = [];
  final List<bool> openCalls = [];
  ShopStore? fresh;
  bool morePages = false;

  @override
  Future<List<StoreSection>> sections() async => sectionList;

  @override
  Future<ShopStorePage> browse({
    required String token,
    required String sectionId,
    String governorate = '',
    String search = '',
    int page = 1,
  }) async {
    browsed.add((governorate: governorate, search: search.trim(), page: page));
    if (page == 2) {
      return const ShopStorePage(stores: [_sea], page: 2, pages: 2, total: 3);
    }
    final all = [_zaytoon, _sanabel, _sea];
    final found = search.trim().isNotEmpty
        ? all.where((store) => store.name.contains(search.trim())).toList()
        : all.where((store) => store.governorate == governorate).toList();
    return ShopStorePage(
      stores: found,
      pages: morePages ? 2 : 1,
      total: found.length,
    );
  }

  @override
  Future<ShopStore> store(String token, String id) async {
    if (fresh != null) return fresh!;
    throw const StoreRequestException('تعذر التحميل');
  }

  @override
  Future<StoreProfile> me(String token) async => profile!;

  @override
  Future<bool> setOpen(String token, bool open) async {
    openCalls.add(open);
    if (openFails) throw const StoreRequestException('تعذر الحفظ');
    return open;
  }
}

const _governorates = [
  GovernorateOption(
    name: 'Ramallah',
    nativeName: 'رام الله',
    areaValue: 'رام الله والبيرة',
    cities: ['Al-Bireh'],
  ),
  GovernorateOption(
    name: 'Nablus',
    nativeName: 'نابلس',
    areaValue: 'نابلس',
    cities: ['Nablus'],
  ),
];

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

Widget _stores(_FakeStoreService service) => _app(
  ShopStoresScreen(
    token: 't',
    section: _food,
    governorate: 'Ramallah',
    service: service,
    loadGovernorates: () async => _governorates,
  ),
);

void main() {
  group('the store\'s page like a Facebook page', () {
    testWidgets(
      'the list shows only the profile photo, else the section icon',
      (tester) async {
        await tester.pumpWidget(_stores(_PicturesStoreService()));
        await tester.pumpAndSettle();
        expect(
          find.descendant(
            of: find.byKey(const Key('shopStore:s9')),
            matching: find.byKey(const Key('shopStoreLogoPicture')),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: find.byKey(const Key('shopStore:s2')),
            matching: find.byKey(const Key('shopStoreLogoPicture')),
          ),
          findsNothing,
        );
        // No cover in the list: it is for the store's own page.
        expect(find.byKey(const Key('shopStoreCoverPicture')), findsNothing);
      },
    );

    testWidgets(
      'the page: the cover, the photo over its edge, the name under',
      (tester) async {
        _phoneView(tester);
        await tester.pumpWidget(
          _app(
            ShopStoreScreen(
              token: 't',
              store: _withPictures,
              service: _FakeStoreService(),
            ),
          ),
        );
        await tester.pumpAndSettle();
        final cover = tester.getRect(find.byKey(const Key('shopStoreCover')));
        final photo = tester.getRect(
          find.byKey(const Key('shopStoreProfilePhoto')),
        );
        final name = tester.getRect(
          find.descendant(
            of: find.byType(ShopStoreHeader),
            matching: find.text('مطعم منقوشة'),
          ),
        );
        expect(find.byKey(const Key('shopStoreCoverPicture')), findsOneWidget);
        expect(
          find.descendant(
            of: find.byKey(const Key('shopStoreProfilePhoto')),
            matching: find.byKey(const Key('shopStoreLogoPicture')),
          ),
          findsOneWidget,
        );
        // The cover keeps the 1640×624 shape across the page.
        expect(
          cover.width / cover.height,
          closeTo(storeCoverAspectRatio, 0.01),
        );
        // «٣ب»: one card rises over the cover's lower edge; the photo sits
        // over the card's top at its start (right in Arabic), not in the
        // middle, and the name is beside it inside the card.
        final card = tester.getRect(find.byKey(const Key('shopStoreInfoCard')));
        expect(card.top, lessThan(cover.bottom));
        expect(photo.top, lessThan(card.top));
        expect(photo.bottom, greaterThan(card.top));
        expect(photo.right, greaterThan(cover.center.dx));
        expect(photo.center.dx, isNot(closeTo(cover.center.dx, 20)));
        expect(name.right, lessThan(photo.left));
        expect(name.top, greaterThan(card.top));
        // The ID in a pill with one copy icon.
        expect(
          find.descendant(
            of: find.byKey(const Key('shopStoreInfoCard')),
            matching: find.byIcon(Icons.copy_rounded),
          ),
          findsOneWidget,
        );
        // Its hours, place and rating are rows of the same card.
        for (final key in [
          'shopStoreHoursRow',
          'shopStoreMapButton',
          'shopStoreRatingRow',
        ]) {
          expect(
            find.descendant(
              of: find.byKey(const Key('shopStoreInfoCard')),
              matching: find.byKey(Key(key)),
            ),
            findsOneWidget,
          );
        }
      },
    );

    testWidgets('without pictures: a band in the section\'s color, its icon', (
      tester,
    ) async {
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(
            token: 't',
            store: _zaytoon,
            service: _FakeStoreService(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopStoreCover')), findsOneWidget);
      expect(find.byKey(const Key('shopStoreProfilePhoto')), findsOneWidget);
      expect(find.byKey(const Key('shopStoreCoverPicture')), findsNothing);
      expect(find.byKey(const Key('shopStoreLogoPicture')), findsNothing);
      expect(
        find.descendant(
          of: find.byType(ShopStoreHeader),
          matching: find.text('مطعم الزيتون'),
        ),
        findsOneWidget,
      );
    });
  });

  group('the تسوّق card on the customer home', () {
    late Ux03Harness harness;
    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
    });
    tearDown(() => harness.dispose());

    Future<void> pumpHome(WidgetTester tester, StoreService service) async {
      await tester.pumpWidget(
        harness.app(
          HomeScreen(
            user: Ux03Harness.customer,
            role: 'customer',
            token: 'test-token',
            storeService: service,
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('ar'),
        ),
      );
      for (var i = 0; i < 4; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
    }

    testWidgets(
      'shows under the main card with the first sections and opens them',
      (tester) async {
        await pumpHome(tester, _FakeStoreService());
        final card = find.byKey(const Key('shopEntryRow'));
        expect(card, findsOneWidget);
        expect(find.text('تسوّق من المتاجر'), findsOneWidget);
        expect(find.text('مطاعم، مخابز، صيدليات'), findsOneWidget);
        // Right under the main card, before anything else.
        expect(
          tester.getTopLeft(card).dy,
          greaterThan(
            tester.getBottomLeft(find.text('إنشاء طلب جديد').first).dy,
          ),
        );

        await tester.ensureVisible(card);
        await tester.tap(card);
        for (var i = 0; i < 4; i++) {
          await tester.pump(const Duration(milliseconds: 100));
        }
        expect(find.byType(ShopSectionsScreen), findsOneWidget);
        expect(find.byKey(const Key('shopSection:sec4')), findsOneWidget);
      },
    );

    testWidgets('is not shown while the stores are off or have no section', (
      tester,
    ) async {
      await pumpHome(tester, _FakeStoreService(sectionList: const []));
      expect(find.byKey(const Key('shopEntryRow')), findsNothing);
    });

    // The owner, 2026-12-08: what happens to a store order opens its
    // screen by itself, as a new offer opens the offers.
    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    testWidgets('a store\'s new price opens the order by itself, once', (
      tester,
    ) async {
      await pumpHome(tester, _FakeStoreService());
      final event = {
        'type': 'store_order_price_change',
        'orderId': 'so1',
        'title': 'مطعم الزيتون يطلب تعديل السعر',
        'body': 'من 40 إلى 46 ₪',
      };
      SocketService.instance.debugReceiveNotificationNew(event);
      await settle(tester);
      expect(find.byType(StoreOrderScreen), findsOneWidget);

      // Already on it: it reloads itself, nothing opens over it.
      SocketService.instance.debugReceiveNotificationNew(event);
      await settle(tester);
      expect(find.byType(StoreOrderScreen), findsOneWidget);
    });

    testWidgets('it opens over the shop pages too; other notices do not', (
      tester,
    ) async {
      await pumpHome(tester, _FakeStoreService());
      SocketService.instance.debugReceiveNotificationNew({
        'type': 'support_reply',
        'orderId': 'x',
      });
      await settle(tester);
      expect(find.byType(StoreOrderScreen), findsNothing);

      final card = find.byKey(const Key('shopEntryRow'));
      await tester.ensureVisible(card);
      await tester.tap(card);
      await settle(tester);
      expect(find.byType(ShopSectionsScreen), findsOneWidget);

      SocketService.instance.debugReceiveNotificationNew({
        'type': 'store_order_priced',
        'orderId': 'so2',
      });
      await settle(tester);
      expect(find.byType(StoreOrderScreen), findsOneWidget);
    });
  });

  testWidgets(
    'a section opens its stores, starting with the customer\'s governorate',
    (tester) async {
      final service = _FakeStoreService();
      await tester.pumpWidget(
        _app(
          ShopSectionsScreen(
            token: 't',
            governorate: 'Ramallah',
            service: service,
            loadGovernorates: () async => _governorates,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('shopSection:sec1')));
      await tester.pumpAndSettle();

      expect(find.byType(ShopStoresScreen), findsOneWidget);
      expect(service.browsed.single, (
        governorate: 'Ramallah',
        search: '',
        page: 1,
      ));
      expect(find.text('مطعم الزيتون'), findsOneWidget);
      expect(find.text('مطعم السنابل'), findsOneWidget);
      expect(find.text('مطعم البحر'), findsNothing);
      // Open or closed in words, not by color alone.
      expect(
        find.descendant(
          of: find.byKey(const Key('shopStore:s1')),
          matching: find.text('مفتوح'),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(const Key('shopStore:s2')),
          matching: find.text('مغلق'),
        ),
        findsOneWidget,
      );
    },
  );

  group('each section on the تسوّق page', () {
    testWidgets('says how many stores it has', (tester) async {
      await tester.pumpWidget(
        _app(
          ShopSectionsScreen(
            token: 't',
            governorate: 'Ramallah',
            service: _FakeStoreService(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      Text count(String id) =>
          tester.widget<Text>(find.byKey(Key('shopSectionCount:$id')));
      expect(count('sec1').data, '3 متاجر');
      expect(count('sec2').data, 'أكثر من 80 متجراً');
      expect(count('sec3').data, 'متجر واحد');
      expect(count('sec4').data, 'قريباً');
      expect(find.bySemanticsLabel('مطاعم, 3 متاجر'), findsOneWidget);
    });

    testWidgets('a search finds a section by name or by what it sells', (
      tester,
    ) async {
      await tester.pumpWidget(
        _app(
          ShopSectionsScreen(
            token: 't',
            governorate: 'Ramallah',
            service: _FakeStoreService(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopSectionSearchIntro')), findsOneWidget);
      Finder section(String id) => find.byKey(Key('shopSection:$id'));

      await tester.enterText(
        find.byKey(const Key('shopSectionSearch')),
        'دواء',
      );
      await tester.pumpAndSettle();
      expect(section('sec3'), findsOneWidget);
      expect(section('sec1'), findsNothing);
      expect(section('sec2'), findsNothing);

      await tester.enterText(find.byKey(const Key('shopSectionSearch')), 'خبز');
      await tester.pumpAndSettle();
      expect(section('sec2'), findsOneWidget);
      expect(section('sec3'), findsNothing);

      await tester.enterText(
        find.byKey(const Key('shopSectionSearch')),
        'ملابس',
      );
      await tester.pumpAndSettle();
      expect(section('sec4'), findsOneWidget);

      await tester.enterText(
        find.byKey(const Key('shopSectionSearch')),
        'طائرات',
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopSectionNoMatch')), findsOneWidget);
      expect(
        find.text('لا يوجد قسم يناسب «طائرات». جرّب كلمة أخرى.'),
        findsOne,
      );

      await tester.tap(find.byKey(const Key('shopSectionSearchClear')));
      await tester.pumpAndSettle();
      for (final id in ['sec1', 'sec2', 'sec3', 'sec4']) {
        expect(section(id), findsOneWidget);
      }
    });

    test('matches a search to a section', () {
      bool match(String name, String search) =>
          StoreSectionVisual.matches(name, search);
      expect(match('صيدليات', ''), isTrue);
      expect(match('صيدليات', 'صيدلية'), isTrue);
      expect(match('صيدليات', 'ادوية'), isTrue);
      expect(match('حلويات', 'كيك'), isTrue);
      expect(match('مطاعم', 'اكل'), isTrue);
      expect(match('مستلزمات أطفال', 'اطفال'), isTrue);
      expect(match('مياه وغاز', 'غاز'), isTrue);
      expect(match('مطاعم', 'دواء'), isFalse);
      expect(match('ملابس', 'ال'), isFalse);
      expect(match('قسم جديد', 'دواء'), isFalse);
    });

    testWidgets('"أكثر من" a round ten below the count, in good Arabic', (
      tester,
    ) async {
      late BuildContext context;
      await tester.pumpWidget(
        _app(
          Builder(
            builder: (c) {
              context = c;
              return const SizedBox();
            },
          ),
        ),
      );
      String text(int n) => storeSectionCountText(context, n);
      expect(text(0), 'قريباً');
      expect(text(2), 'متجران');
      expect(text(10), '10 متاجر');
      expect(text(11), 'أكثر من 10 متاجر');
      expect(text(20), 'أكثر من 10 متاجر');
      expect(text(21), 'أكثر من 20 متجراً');
      expect(text(83), 'أكثر من 80 متجراً');
      expect(text(101), 'أكثر من 100 متجر');
      expect(text(111), 'أكثر من 110 متاجر');
      expect(text(1250), 'أكثر من 1240 متجراً');
    });

    test('has an icon of its own kind', () {
      IconData icon(String name) => StoreSectionVisual.forName(name).icon;
      expect(icon('صيدليات'), Icons.local_pharmacy);
      expect(icon('الصيدلية'), Icons.local_pharmacy);
      expect(icon('سوبرماركت'), Icons.local_grocery_store);
      expect(icon('مطاعم'), Icons.restaurant);
      expect(icon('خضروات و فواكه'), Icons.eco);
      expect(icon('مخابز'), Icons.breakfast_dining);
      expect(icon('معجنات'), Icons.bakery_dining);
      expect(icon('محمص'), Icons.coffee);
      expect(icon('ملابس'), Icons.checkroom);
      expect(icon('أحذية'), Icons.roller_skating);
      expect(icon('ألعاب'), Icons.toys);
      expect(icon('اكسسوارات وهدايا'), Icons.card_giftcard);
      expect(icon('قرطاسيات'), Icons.edit);
      expect(icon('Pharmacy'), Icons.local_pharmacy);
      expect(icon('قسم جديد'), Icons.storefront_outlined);
    });
  });

  testWidgets(
    'another governorate, then a search by name in every governorate',
    (tester) async {
      final service = _FakeStoreService();
      await tester.pumpWidget(_stores(service));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('shopGovernorateField')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('نابلس').last);
      await tester.pumpAndSettle();
      expect(service.browsed.last, (
        governorate: 'Nablus',
        search: '',
        page: 1,
      ));
      expect(find.text('مطعم البحر'), findsOneWidget);
      expect(find.text('مطعم الزيتون'), findsNothing);

      await tester.enterText(
        find.byKey(const Key('shopSearchField')),
        'الزيتون',
      );
      await tester.pump(const Duration(milliseconds: 200));
      // Still typing: nothing sent yet.
      expect(service.browsed.length, 2);
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pumpAndSettle();
      expect(service.browsed.last.search, 'الزيتون');
      expect(find.text('البحث يشمل كل المحافظات.'), findsOneWidget);
      expect(find.byKey(const Key('shopGovernorateField')), findsNothing);
      expect(find.text('مطعم الزيتون'), findsOneWidget);

      await tester.enterText(
        find.byKey(const Key('shopSearchField')),
        'لا شيء',
      );
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pumpAndSettle();
      expect(find.text('لا يوجد متجر بهذا الاسم.'), findsOneWidget);

      await tester.tap(find.byKey(const Key('shopSearchClear')));
      await tester.pumpAndSettle();
      expect(service.browsed.last, (
        governorate: 'Nablus',
        search: '',
        page: 1,
      ));
      expect(find.byKey(const Key('shopGovernorateField')), findsOneWidget);
    },
  );

  testWidgets('a governorate without stores says so and suggests what to do', (
    tester,
  ) async {
    final service = _FakeStoreService();
    await tester.pumpWidget(
      _app(
        ShopStoresScreen(
          token: 't',
          section: _food,
          governorate: 'Hebron',
          service: service,
          loadGovernorates: () async => _governorates,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('لا توجد متاجر في هذا القسم هنا بعد.'), findsOneWidget);
    expect(find.text('جرّب محافظة أخرى أو ابحث باسم المتجر.'), findsOneWidget);
  });

  testWidgets('"عرض المزيد" brings the next page under the first', (
    tester,
  ) async {
    final service = _FakeStoreService()..morePages = true;
    await tester.pumpWidget(_stores(service));
    await tester.pumpAndSettle();
    final more = find.byKey(const Key('shopMoreButton'));
    await tester.ensureVisible(more);
    await tester.tap(more);
    await tester.pumpAndSettle();
    expect(service.browsed.last.page, 2);
    expect(find.text('مطعم الزيتون'), findsOneWidget);
    expect(find.text('مطعم البحر'), findsOneWidget);
    expect(find.byKey(const Key('shopMoreButton')), findsNothing);
  });

  testWidgets(
    'a store shows its details, opens its place on the map, and says when it is closed',
    (tester) async {
      _phoneView(tester);
      // A refresh that fails keeps what the list showed.
      final opened = <Uri>[];
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(
            token: 't',
            store: _zaytoon,
            service: _FakeStoreService(),
            openMap: (uri) async {
              opened.add(uri);
              return true;
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('مشاوي وسلطات'), findsOneWidget);
      expect(find.text('مفتوح الآن'), findsOneWidget);
      expect(find.byKey(const Key('shopStoreOrderButton')), findsOneWidget);
      await tester.tap(find.byKey(const Key('shopStoreMapButton')));
      await tester.pumpAndSettle();
      // The customer picks the maps app; the place itself, not a route.
      expect(find.text('افتح موقع المتجر في:'), findsOneWidget);
      await tester.tap(find.byKey(const Key('directionsGoogleMaps')));
      await tester.pumpAndSettle();
      expect(opened.single.path, '/maps/search/');
      expect(opened.single.queryParameters['query'], '31.9,35.2');

      // It closed meanwhile: the fresh answer says so.
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(
            key: const Key('reopened'),
            token: 't',
            store: _zaytoon,
            service: _FakeStoreService()..fresh = _sanabel,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('مغلق الآن'), findsOneWidget);
      expect(find.text('المتجر مغلق الآن ولا يستقبل طلبات.'), findsOneWidget);
      expect(find.byKey(const Key('shopStoreOrderButton')), findsNothing);
    },
  );

  group('the store opens and closes itself', () {
    const profile = StoreProfile(
      id: 's1',
      name: 'مطعم الزيتون',
      sectionName: 'مطاعم',
      description: '',
      phone: '0599123456',
      governorate: 'Ramallah',
      area: 'Al-Bireh',
      lat: 31.9,
      lng: 35.2,
      ownerName: 'محمد أحمد',
    );
    final user = UserModel.fromJson({'id': 'u1', 'role': 'store'});

    testWidgets('its home shows its cover and profile photo, like its page', (
      tester,
    ) async {
      _phoneView(tester);
      final service = _FakeStoreService(
        profile: StoreProfile.fromJson({
          'id': 's1',
          'name': 'مطعم الزيتون',
          'sectionName': 'مطاعم',
          'phone': '0599123456',
          'governorate': 'Ramallah',
          'area': 'Al-Bireh',
          'logo': {'url': '', 'pendingUrl': '/uploads/stores/new-logo.jpg'},
          'cover': {'url': '/uploads/stores/cover.jpg'},
        }),
      );
      await tester.pumpWidget(
        _app(
          StoreHomeScreen(
            live: false,
            orderService: _NoStoreOrders(),
            user: user,
            token: 't',
            service: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      final card = find.byKey(const Key('storeHomeCard'));
      expect(
        find.descendant(
          of: card,
          matching: find.byKey(const Key('shopStoreCoverPicture')),
        ),
        findsOneWidget,
      );
      // The new photo shows to its owner while the team reviews it, and
      // says so.
      expect(
        find.descendant(
          of: card,
          matching: find.byKey(const Key('shopStoreLogoPicture')),
        ),
        findsOneWidget,
      );
      expect(
        find.text('صورك الجديدة بانتظار موافقة الإدارة، وبعدها يراها الزبائن.'),
        findsOneWidget,
      );
      final photo = tester.getRect(
        find.byKey(const Key('shopStoreProfilePhoto')),
      );
      final cover = tester.getRect(find.byKey(const Key('shopStoreCover')));
      final name = tester.getRect(find.byKey(const Key('storeHomeName')));
      // «٣ب» like its page (the owner, 2026-12-17): the card rises over
      // the cover, the photo over the card at its start, the name beside
      // the photo; the open switch, the hours and the rating are its rows.
      final info = tester.getRect(find.byKey(const Key('storeHomeInfoCard')));
      expect(info.top, lessThan(cover.bottom));
      expect(photo.top, lessThan(info.top));
      expect(photo.bottom, greaterThan(info.top));
      expect(photo.right, greaterThan(cover.center.dx));
      expect(name.right, lessThan(photo.left));
      for (final key in [
        'storeOpenSwitch',
        'storeHomeHours',
        'storeHomeRating',
      ]) {
        expect(
          find.descendant(
            of: find.byKey(const Key('storeHomeInfoCard')),
            matching: find.byKey(Key(key)),
          ),
          findsOneWidget,
        );
      }
      expect(find.byKey(const Key('storeOpenCard')), findsNothing);
      expect(find.text('تغيير الصور'), findsOneWidget);
    });

    testWidgets('the hours row opens the hours editor', (tester) async {
      _phoneView(tester);
      await tester.pumpWidget(
        _app(
          StoreHomeScreen(
            live: false,
            orderService: _NoStoreOrders(),
            user: user,
            token: 't',
            service: _FakeStoreService(profile: profile),
          ),
        ),
      );
      await tester.pumpAndSettle();
      // No hours yet: the row says so.
      expect(find.text('ساعات الدوام: لم تُحدَّد بعد'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeHomeHours')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreHoursScreen), findsOneWidget);
    });

    testWidgets('without pictures: its section\'s band, and no waiting note', (
      tester,
    ) async {
      _phoneView(tester);
      await tester.pumpWidget(
        _app(
          StoreHomeScreen(
            live: false,
            orderService: _NoStoreOrders(),
            user: user,
            token: 't',
            service: _FakeStoreService(profile: profile),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeHomeBanner')), findsOneWidget);
      expect(find.byKey(const Key('shopStoreCoverPicture')), findsNothing);
      expect(find.byKey(const Key('storeHomePicturesPending')), findsNothing);
    });

    testWidgets('it starts closed and the switch opens it', (tester) async {
      _phoneView(tester);
      final service = _FakeStoreService(profile: profile);
      await tester.pumpWidget(
        _app(
          StoreHomeScreen(
            live: false,
            orderService: _NoStoreOrders(),
            user: user,
            token: 't',
            service: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('متجرك مغلق ويظهر للزبائن مغلقاً.'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeOpenSwitch')));
      await tester.pumpAndSettle();
      expect(service.openCalls, [true]);
      expect(find.text('الزبائن يرون متجرك مفتوحاً.'), findsOneWidget);
    });

    testWidgets('when saving fails it says so and stays as it was', (
      tester,
    ) async {
      _phoneView(tester);
      final service = _FakeStoreService(profile: profile, openFails: true);
      await tester.pumpWidget(
        _app(
          StoreHomeScreen(
            live: false,
            orderService: _NoStoreOrders(),
            user: user,
            token: 't',
            service: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeOpenSwitch')));
      await tester.pumpAndSettle();
      expect(service.openCalls, [true]);
      expect(
        find.text('تعذّر تغيير حالة المتجر، حاول مرة أخرى.'),
        findsOneWidget,
      );
      expect(find.text('متجرك مغلق ويظهر للزبائن مغلقاً.'), findsOneWidget);
    });
  });

  test(
    'the service reads a section\'s stores, one store and the switch from the server',
    () async {
      ApiConfig.initForTesting('http://127.0.0.1:1');
      final adapter = _JsonAdapter({
        '/api/stores/list': {
          'enabled': true,
          'stores': [
            {
              'id': 's1',
              'name': 'مطعم الزيتون',
              'sectionName': 'مطاعم',
              'governorate': 'Ramallah',
              'area': 'Al-Bireh',
              'location': {'lat': 31.9, 'lng': 35.2},
              'open': true,
            },
          ],
          'total': 21,
          'page': 1,
          'pages': 2,
          'pageSize': 20,
        },
        '/api/stores/s1': {
          'store': {'id': 's1', 'name': 'مطعم الزيتون', 'open': false},
        },
        '/api/stores/me/open': {'open': true},
      });
      final dio = Dio(BaseOptions(baseUrl: 'http://127.0.0.1:1/api'))
        ..httpClientAdapter = adapter;
      final service = StoreService(dio: dio);

      final page = await service.browse(
        token: 'tok',
        sectionId: 'sec1',
        governorate: 'Ramallah',
        search: '  زيتون ',
      );
      expect(page.stores.single.name, 'مطعم الزيتون');
      expect(page.stores.single.lat, 31.9);
      expect(page.stores.single.open, isTrue);
      expect(page.hasMore, isTrue);
      final sent = adapter.requests.first;
      expect(sent.queryParameters, {
        'sectionId': 'sec1',
        'governorate': 'Ramallah',
        'q': 'زيتون',
        'page': '1',
      });
      expect(sent.headers['Authorization'], 'Bearer tok');

      expect((await service.store('tok', 's1')).open, isFalse);
      expect(await service.setOpen('tok', true), isTrue);
      expect(adapter.requests.last.method, 'PUT');
    },
  );
}

class _JsonAdapter implements HttpClientAdapter {
  _JsonAdapter(this.routes);
  final Map<String, Object> routes;
  final List<
    ({
      Map<String, String> queryParameters,
      Map<String, dynamic> headers,
      String method,
    })
  >
  requests = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add((
      queryParameters: options.uri.queryParameters,
      headers: options.headers,
      method: options.method,
    ));
    final body = routes[options.uri.path];
    if (body == null) return ResponseBody.fromString('{}', 404);
    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// No store orders yet (the store home's orders card).
class _NoStoreOrders extends StoreOrderService {
  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      const StoreOrderList();
}

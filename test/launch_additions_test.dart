// The additions before the public launch (the owner, 2026-12-18).
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/screens/store_sales_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/date_format.dart';
import 'package:swifora/services/new_order_sound.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/delivery_photo.dart';
import 'package:swifora/widgets/location_disclosure.dart';
import 'package:swifora/widgets/new_order_ring_card.dart';
import 'package:swifora/widgets/store_prep_time.dart';
import 'package:swifora/widgets/trip_safety.dart';

import 'ux03_screen_harness.dart';

Widget _app(Widget home, {ThemeMode mode = ThemeMode.light}) =>
    MultiBlocProvider(
      providers: [
        BlocProvider(create: (_) => AppBloc()),
        BlocProvider(create: (_) => NotificationBloc()),
      ],
      child: MaterialApp(
        theme: AppTheme.light,
        darkTheme: AppTheme.dark,
        themeMode: mode,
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

ShopStore _shop(
  String id,
  String name, {
  bool open = true,
  bool favorite = false,
  int? favoriteCount,
}) => ShopStore.fromJson({
  'id': id,
  'name': name,
  'sectionName': 'مطاعم',
  'governorate': 'رام الله والبيرة',
  'area': 'Al-Bireh',
  'location': {'lat': 31.9, 'lng': 35.2},
  'open': open,
  'favorite': favorite,
  'favoriteCount': ?favoriteCount,
});

/// The store's page and the home: what the customer's ♡ sent.
class _FavoriteStores extends StoreService {
  _FavoriteStores(this.shop, {this.saved = const []});

  ShopStore shop;
  List<ShopStore> saved;
  final List<String> calls = [];
  StoreRequestException? failNext;

  @override
  Future<ShopStore> store(String token, String id) async => shop;

  @override
  Future<List<StoreSection>> sections() async => const [
    StoreSection(id: 'sec-مطاعم', name: 'مطاعم'),
  ];

  @override
  Future<List<ShopStore>> favorites(String token) async => saved;

  @override
  Future<bool> setFavorite(String token, String id, bool favorite) async {
    calls.add('$id $favorite');
    final fail = failNext;
    if (fail != null) {
      failNext = null;
      throw fail;
    }
    return favorite;
  }
}

class _NoDeals extends StoreCatalogService {
  @override
  Future<StoreDeals> deals(String token, {String governorate = ''}) async =>
      const StoreDeals();

  @override
  Future<List<StoreCatalogCategory>> menu(String token, String storeId) async =>
      const [];
}

/// «مبيعاتي»: one answer, or a refusal.
class _Sales extends StoreOrderService {
  _Sales({this.report, this.fail});

  final StoreSalesReport? report;
  final StoreRequestException? fail;
  int asked = 0;

  @override
  Future<StoreSalesReport> sales(String token) async {
    asked += 1;
    if (fail case final error?) throw error;
    return report!;
  }
}

/// The delivery photo: what was sent, and the photo to show.
class _Photos extends DeliveryPhotoService {
  _Photos({this.stored, this.fail}) : super('t');

  final Uint8List? stored;
  final Exception? fail;
  final List<String> sent = [];

  @override
  Future<void> upload(String orderId, Uint8List bytes, String name) async {
    if (fail case final error?) throw error;
    sent.add('$orderId $name ${bytes.length}');
  }

  @override
  Future<Uint8List> photo(String orderId) async {
    if (stored == null) throw Exception('none');
    return stored!;
  }
}

// A 1×1 PNG.
final _png = Uint8List.fromList(const [
  0x89,
  0x50,
  0x4E,
  0x47,
  0x0D,
  0x0A,
  0x1A,
  0x0A,
  0x00,
  0x00,
  0x00,
  0x0D,
  0x49,
  0x48,
  0x44,
  0x52,
  0x00,
  0x00,
  0x00,
  0x01,
  0x00,
  0x00,
  0x00,
  0x01,
  0x08,
  0x06,
  0x00,
  0x00,
  0x00,
  0x1F,
  0x15,
  0xC4,
  0x89,
  0x00,
  0x00,
  0x00,
  0x0D,
  0x49,
  0x44,
  0x41,
  0x54,
  0x78,
  0x9C,
  0x63,
  0xF8,
  0xCF,
  0xC0,
  0xF0,
  0x1F,
  0x00,
  0x05,
  0x00,
  0x01,
  0xFF,
  0x89,
  0x99,
  0x3D,
  0x1D,
  0x00,
  0x00,
  0x00,
  0x00,
  0x49,
  0x45,
  0x4E,
  0x44,
  0xAE,
  0x42,
  0x60,
  0x82,
]);

/// «طوارئ» and «شارك رحلتي»: what reached the server.
class _Safety extends TripSafetyService {
  _Safety({this.failSos = false}) : super('t');

  final bool failSos;
  final List<String> calls = [];

  @override
  Future<void> sos(String orderId, {double? lat, double? lng}) async {
    calls.add('sos $orderId $lat $lng');
    if (failSos) throw Exception('offline');
  }

  @override
  Future<String> share(String orderId) async {
    calls.add('share $orderId');
    return 'https://api.swifora.com/trip/abc';
  }
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('favourite stores', () {
    test('the store\'s page says whether it is a favourite', () {
      expect(_shop('s1', 'أ').favorite, isFalse);
      expect(_shop('s1', 'أ', favorite: true).favorite, isTrue);
      expect(_shop('s1', 'أ').withFavorite(true).favorite, isTrue);
      expect(_shop('s1', 'أ').withFavorite(true).name, 'أ');
    });

    test('the followers by the heart: the count follows the customer', () {
      final shop = _shop('s1', 'أ', favoriteCount: 127);
      expect(shop.favoriteCount, 127);
      expect(shop.withFavorite(true).favoriteCount, 128);
      expect(shop.withFavorite(true).withFavorite(false).favoriteCount, 127);
      // The same answer again changes nothing; the server's own count wins.
      expect(shop.withFavorite(false).favoriteCount, 127);
      expect(shop.withFavorite(true, count: 140).favoriteCount, 140);
      // An older server sends none: no number.
      expect(_shop('s1', 'أ').withFavorite(true).favoriteCount, isNull);
      expect(storeFollowersText(0, true), '0');
      expect(storeFollowersText(999, true), '999');
      expect(storeFollowersText(1000, true), '1 ألف');
      expect(storeFollowersText(1250, true), '1.2 ألف');
      expect(storeFollowersText(1299, false), '1.2K');
      expect(storeFollowersText(2000000, true), '2 مليون');
      expect(storeFollowersText(1550000, false), '1.5M');
    });

    Future<_FavoriteStores> openPage(
      WidgetTester tester, {
      int? favoriteCount,
    }) async {
      _tallView(tester);
      final service = _FavoriteStores(
        _shop('s1', 'مطعم الزيتون', favoriteCount: favoriteCount),
      );
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(
            token: 't',
            store: service.shop,
            service: service,
            catalogService: _NoDeals(),
            customerPhone: '0599000000',
          ),
        ),
      );
      await tester.pumpAndSettle();
      return service;
    }

    testWidgets('♡ on the cover adds the store, a second tap takes it out', (
      tester,
    ) async {
      final service = await openPage(tester);
      final heart = find.byKey(const Key('shopStoreFavorite'));
      expect(heart, findsOneWidget);
      expect(find.byIcon(Icons.favorite_border_rounded), findsOneWidget);

      await tester.tap(heart);
      await tester.pumpAndSettle();
      expect(service.calls, ['s1 true']);
      expect(find.byIcon(Icons.favorite_rounded), findsOneWidget);
      expect(find.text('انضاف لمتاجرك المفضلة'), findsOneWidget);

      await tester.tap(heart);
      await tester.pumpAndSettle();
      expect(service.calls, ['s1 true', 's1 false']);
      expect(find.byIcon(Icons.favorite_border_rounded), findsOneWidget);
    });

    testWidgets('the followers beside the heart: empty, then filled red', (
      tester,
    ) async {
      await openPage(tester, favoriteCount: 127);
      final count = find.byKey(const Key('shopStoreFavoriteCount'));
      expect(tester.widget<Text>(count).data, '127');
      expect(find.byIcon(Icons.favorite_border_rounded), findsOneWidget);

      await tester.tap(find.byKey(const Key('shopStoreFavorite')));
      await tester.pumpAndSettle();
      expect(tester.widget<Text>(count).data, '128');
      expect(find.byIcon(Icons.favorite_rounded), findsOneWidget);
      final red = Theme.of(tester.element(count)).colorScheme.error;
      expect(tester.widget<Text>(count).style?.color, red);

      await tester.tap(find.byKey(const Key('shopStoreFavorite')));
      await tester.pumpAndSettle();
      expect(tester.widget<Text>(count).data, '127');
      expect(find.byIcon(Icons.favorite_border_rounded), findsOneWidget);
    });

    testWidgets('refused: the heart goes back and the customer is told', (
      tester,
    ) async {
      final service = await openPage(tester);
      service.failNext = const StoreRequestException('ما قدرنا نحفظها');
      await tester.tap(find.byKey(const Key('shopStoreFavorite')));
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.favorite_border_rounded), findsOneWidget);
      expect(find.text('ما قدرنا نحفظها'), findsOneWidget);
    });

    group('on the home', () {
      late Ux03Harness harness;

      setUp(() {
        harness = Ux03Harness();
        harness.api.reset();
      });
      tearDown(() => harness.dispose());

      Future<void> pumpHome(WidgetTester tester, List<ShopStore> saved) async {
        tester.view.physicalSize = const Size(1080, 6000);
        tester.view.devicePixelRatio = 3;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(
          harness.app(
            HomeScreen(
              user: Ux03Harness.customer,
              role: 'customer',
              token: 'test-token',
              storeService: _FavoriteStores(
                _shop('s1', 'مطعم الزيتون'),
                saved: saved,
              ),
              catalogService: _NoDeals(),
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

      testWidgets('«متاجري المفضلة» under «تسوّق», a closed one says so', (
        tester,
      ) async {
        await pumpHome(tester, [
          _shop('s1', 'مطعم الزيتون'),
          _shop('s2', 'حلويات الأقصى', open: false),
        ]);
        final row = find.byKey(const Key('favoriteStoresRow'));
        expect(row, findsOneWidget);
        expect(
          tester.getTopLeft(row).dy >
              tester.getTopLeft(find.byKey(const Key('shopEntryRow'))).dy,
          isTrue,
        );
        expect(find.text('متاجري المفضلة'), findsOneWidget);
        expect(find.byKey(const Key('favoriteStore-s1')), findsOneWidget);
        expect(find.text('مسكّر'), findsOneWidget);
        await leave(tester);
      });

      testWidgets('none saved: no row', (tester) async {
        await pumpHome(tester, const []);
        expect(find.byKey(const Key('shopEntryRow')), findsOneWidget);
        expect(find.byKey(const Key('favoriteStoresRow')), findsNothing);
        await leave(tester);
      });
    });
  });

  group('preparation time', () {
    test('read from the server', () {
      final order = StoreOrderItem.fromJson({
        'id': 'o1',
        'status': 'preparing',
        'prepMinutes': 20,
        'readyBy': '2026-12-18T17:40:00.000Z',
      });
      expect(order.prepMinutes, 20);
      expect(
        order.readyBy!.isAtSameMomentAs(DateTime.utc(2026, 12, 18, 17, 40)),
        isTrue,
      );
      expect(StoreOrderItem.fromJson({'id': 'o2'}).readyBy, isNull);

      final shop = ShopStore.fromJson({
        'id': 's1',
        'name': 'أ',
        'prepTypical': {'from': 15, 'to': 25},
      });
      expect(shop.prepTypical, (15, 25));
      expect(shop.withFavorite(true).prepTypical, (15, 25));
      expect(
        ShopStore.fromJson({
          'id': 's1',
          'name': 'أ',
          'prepTypical': {'from': 30, 'to': 10},
        }).prepTypical,
        isNull,
      );
    });

    testWidgets('the customer sees about when it is ready, then «هلأ»', (
      tester,
    ) async {
      final now = DateTime.now();
      final readyBy = now.add(const Duration(minutes: 18, seconds: 10));
      late BuildContext captured;
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: Builder(
              builder: (context) {
                captured = context;
                return StoreReadyByLine(readyBy: readyBy);
              },
            ),
          ),
        ),
      );
      expect(
        find.text(
          'جاهز تقريباً الساعة ${formatDisplayTime(readyBy)} (خلال 19 د)',
        ),
        findsOneWidget,
      );
      expect(
        storeReadyByText(captured, readyBy, now: readyBy),
        'المفروض يكون جاهز هلأ',
      );
      expect(storePrepLabel(captured, 60), 'ساعة');
      expect(storePrepLabel(captured, 15), '15 د');
    });

    testWidgets('the store\'s page: «التحضير عادة 15–25 د»', (tester) async {
      _tallView(tester);
      final service = _FavoriteStores(
        ShopStore.fromJson({
          'id': 's1',
          'name': 'مطعم الزيتون',
          'sectionName': 'مطاعم',
          'open': true,
          'prepTypical': {'from': 15, 'to': 25},
        }),
      );
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(
            token: 't',
            store: service.shop,
            service: service,
            catalogService: _NoDeals(),
            customerPhone: '0599000000',
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopStorePrepRow')), findsOneWidget);
      expect(find.text('التحضير عادة 15–25 د'), findsOneWidget);
    });

    testWidgets('the chips: one chosen, a tap picks another', (tester) async {
      final prep = ValueNotifier(20);
      addTearDown(prep.dispose);
      await tester.pumpWidget(
        _app(Scaffold(body: StorePrepPicker(notifier: prep))),
      );
      expect(find.text('وقت التحضير'), findsOneWidget);
      expect(find.byType(ChoiceChip), findsNWidgets(6));
      await tester.tap(find.byKey(const Key('storePrep-60')));
      await tester.pump();
      expect(prep.value, 60);
      expect(
        tester
            .widget<ChoiceChip>(find.byKey(const Key('storePrep-60')))
            .selected,
        isTrue,
      );
    });

    test('the store\'s last choice is offered again', () async {
      expect(await StorePrepPreference.load(), 20);
      await StorePrepPreference.save(45);
      expect(await StorePrepPreference.load(), 45);
      await StorePrepPreference.save(7);
      expect(await StorePrepPreference.load(), 45);
    });
  });

  group('«مبيعاتي»', () {
    test('read from the server', () {
      final report = StoreSalesReport.fromJson({
        'today': {
          'orders': 2,
          'sales': 42.5,
          'notCompleted': 1,
          'topItems': [
            {'name': 'شاورما', 'quantity': 3},
            {'name': '', 'quantity': 1},
          ],
        },
        'lastMonth': {'orders': 1, 'sales': 20},
      });
      expect(report.today.orders, 2);
      expect(report.today.sales, 42.5);
      expect(report.today.notCompleted, 1);
      expect(report.today.topItems.single.name, 'شاورما');
      expect(report.month.orders, 0);
      expect(report.lastMonth.sales, 20);
    });

    testWidgets('today first; the periods switch; amounts without delivery', (
      tester,
    ) async {
      _tallView(tester);
      await tester.pumpWidget(
        _app(
          StoreSalesScreen(
            token: 't',
            service: _Sales(
              report: const StoreSalesReport(
                today: StoreSalesPeriod(
                  orders: 2,
                  sales: 42.5,
                  notCompleted: 1,
                  topItems: [(name: 'شاورما', quantity: 3)],
                ),
                month: StoreSalesPeriod(
                  orders: 31,
                  sales: 1240,
                  topItems: [
                    (name: 'شاورما', quantity: 40),
                    (name: 'فلافل', quantity: 12),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('مبيعاتي'), findsOneWidget);
      expect(find.text('42.50 ₪'), findsOneWidget);
      expect(find.text('× 3'), findsOneWidget);
      expect(find.textContaining('بدون التوصيل'), findsOneWidget);

      await tester.tap(find.text('هالشهر'));
      await tester.pumpAndSettle();
      expect(find.text('31'), findsOneWidget);
      expect(find.text('1240 ₪'), findsOneWidget);
      expect(find.text('فلافل'), findsOneWidget);

      await tester.tap(find.text('الشهر الماضي'));
      await tester.pumpAndSettle();
      expect(find.text('0 ₪'), findsOneWidget);
      expect(find.text('ما في أصناف من قائمتك بهالفترة'), findsOneWidget);
    });

    testWidgets('refused: says why, and tries again', (tester) async {
      final service = _Sales(fail: const StoreRequestException('ما في نت'));
      await tester.pumpWidget(
        _app(StoreSalesScreen(token: 't', service: service)),
      );
      await tester.pumpAndSettle();
      expect(find.text('ما في نت'), findsOneWidget);
      expect(service.asked, 1);
    });
  });

  group('the driver\'s location window', () {
    setUp(() => DriverLocationDisclosure.declinedThisRun = false);

    testWidgets('says why, during a delivery also with the app closed', (
      tester,
    ) async {
      bool? answer;
      await tester.pumpWidget(
        _app(
          Builder(
            builder: (context) => Scaffold(
              body: ElevatedButton(
                onPressed: () async =>
                    answer = await showDriverLocationDisclosure(context),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.text('سويفورا بتستخدم موقعك أثناء التوصيل'), findsOneWidget);
      expect(find.textContaining('حتى لو التطبيق مسكّر'), findsOneWidget);
      expect(find.textContaining('مش متاح'), findsOneWidget);
      await tester.tap(find.byKey(const Key('driverLocationDisclosureOk')));
      await tester.pumpAndSettle();
      expect(answer, isTrue);

      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('driverLocationDisclosureLater')));
      await tester.pumpAndSettle();
      expect(answer, isFalse);
    });

    test('already decided: no window, the location goes as before', () async {
      final steps = <String>[];
      await startDriverLocation(
        needsAsking: () async => false,
        disclose: () async {
          steps.add('window');
          return true;
        },
        ask: () async => steps.add('ask'),
        sync: () => steps.add('sync'),
      );
      expect(steps, ['sync']);
    });

    test('agreed: the phone asks, then the location goes', () async {
      final steps = <String>[];
      await startDriverLocation(
        needsAsking: () async => true,
        disclose: () async {
          steps.add('window');
          return true;
        },
        ask: () async => steps.add('ask'),
        sync: () => steps.add('sync'),
      );
      expect(steps, ['window', 'ask', 'sync']);
    });

    test('«مش هلأ»: nothing asked, and no window again this run', () async {
      final steps = <String>[];
      Future<void> start() => startDriverLocation(
        needsAsking: () async => true,
        disclose: () async {
          steps.add('window');
          return false;
        },
        ask: () async => steps.add('ask'),
        sync: () => steps.add('sync'),
      );
      await start();
      await start();
      expect(steps, ['window']);
    });
  });

  group('the new-order ring card', () {
    final devicePlayer = NewOrderSound.player;
    late int played;
    setUp(() {
      played = 0;
      NewOrderSound.player = () async => played++;
    });
    tearDown(() {
      NewOrderSound.stopRepeating();
      NewOrderSound.player = devicePlayer;
    });

    Future<List<String>> pumpCard(WidgetTester tester) async {
      final opened = <String>[];
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: NewOrderRingCard(
              titleKey: 'new_order_ring_driver',
              onOpen: () => opened.add('open'),
            ),
          ),
        ),
      );
      return opened;
    }

    testWidgets('nothing while it does not ring', (tester) async {
      await pumpCard(tester);
      expect(find.byKey(const Key('newOrderRingCard')), findsNothing);
    });

    testWidgets('rings: the title and the seconds left; «افتح الطلب» opens '
        'and stops it', (tester) async {
      final opened = await pumpCard(tester);
      NewOrderSound.playAndRepeat();
      await tester.pump();
      expect(find.text('طلب جديد قريب منك'), findsOneWidget);
      expect(find.text('30 ث'), findsOneWidget);
      await tester.pump(const Duration(seconds: 10));
      expect(find.text('20 ث'), findsOneWidget);
      await tester.tap(find.byKey(const Key('newOrderRingOpen')));
      await tester.pump();
      expect(opened, ['open']);
      expect(NewOrderSound.isRepeating, isFalse);
      expect(find.byKey(const Key('newOrderRingCard')), findsNothing);
    });

    testWidgets('«سكّت» stops it without opening', (tester) async {
      final opened = await pumpCard(tester);
      NewOrderSound.playAndRepeat();
      await tester.pump();
      await tester.tap(find.byKey(const Key('newOrderRingSilence')));
      await tester.pump();
      expect(opened, isEmpty);
      expect(NewOrderSound.isRepeating, isFalse);
      await tester.pump(const Duration(seconds: 10));
      expect(played, 1);
    });

    testWidgets('after 30 seconds it goes by itself', (tester) async {
      await pumpCard(tester);
      NewOrderSound.playAndRepeat();
      await tester.pump();
      await tester.pump(const Duration(seconds: 36));
      expect(find.byKey(const Key('newOrderRingCard')), findsNothing);
    });
  });

  group('«صوّر التسليم»', () {
    test('kept 30 days', () {
      final now = DateTime.utc(2026, 12, 18, 12);
      expect(deliveryPhotoKept('2026-12-18T10:00:00.000Z', now: now), isTrue);
      expect(deliveryPhotoKept('2026-11-10T10:00:00.000Z', now: now), isFalse);
      expect(deliveryPhotoKept(null, now: now), isFalse);
    });

    testWidgets('the driver takes it (optional); then it says so', (
      tester,
    ) async {
      final photos = _Photos();
      var asked = 0;
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: DeliveryPhotoButton(
              token: 't',
              orderId: 'o1',
              service: photos,
              picker: () async {
                asked += 1;
                return (bytes: _png, name: 'door.jpg');
              },
            ),
          ),
        ),
      );
      expect(find.text('صوّر التسليم (اختياري)'), findsOneWidget);
      await tester.tap(find.byKey(const Key('deliveryPhotoButton')));
      await tester.pumpAndSettle();
      expect(asked, 1);
      expect(photos.sent, ['o1 door.jpg ${_png.length}']);
      expect(find.text('انضافت صورة التسليم · صوّر غيرها'), findsOneWidget);
    });

    testWidgets('cancelled camera: nothing sent; refused: says why', (
      tester,
    ) async {
      final photos = _Photos(fail: Exception('الصورة كبيرة'));
      var cancel = true;
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: DeliveryPhotoButton(
              token: 't',
              orderId: 'o1',
              service: photos,
              picker: () async =>
                  cancel ? null : (bytes: _png, name: 'door.jpg'),
            ),
          ),
        ),
      );
      await tester.tap(find.byKey(const Key('deliveryPhotoButton')));
      await tester.pumpAndSettle();
      expect(photos.sent, isEmpty);
      cancel = false;
      await tester.tap(find.byKey(const Key('deliveryPhotoButton')));
      await tester.pumpAndSettle();
      expect(find.text('الصورة كبيرة'), findsOneWidget);
      expect(find.text('صوّر التسليم (اختياري)'), findsOneWidget);
    });

    testWidgets('the customer sees it; none or deleted: nothing', (
      tester,
    ) async {
      final at = DateTime.now().toUtc().toIso8601String();
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: DeliveryPhotoView(
              token: 't',
              orderId: 'o1',
              takenAt: at,
              service: _Photos(stored: _png),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('صورة التسليم'), findsOneWidget);
      expect(find.byKey(const Key('deliveryPhotoImage')), findsOneWidget);

      await tester.pumpWidget(
        _app(
          Scaffold(
            body: DeliveryPhotoView(
              key: const ValueKey('old'),
              token: 't',
              orderId: 'o1',
              takenAt: '2026-01-01T10:00:00.000Z',
              service: _Photos(stored: _png),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('deliveryPhotoView')), findsNothing);

      await tester.pumpWidget(
        _app(
          Scaffold(
            body: DeliveryPhotoView(
              key: const ValueKey('gone'),
              token: 't',
              orderId: 'o1',
              takenAt: at,
              service: _Photos(),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('deliveryPhotoView')), findsNothing);
    });
  });

  group('«طوارئ» and «شارك رحلتي»', () {
    Future<({_Safety safety, List<Uri> opened})> pumpBar(
      WidgetTester tester, {
      String role = 'customer',
      bool canShare = true,
      bool failSos = false,
      bool knownPlace = true,
    }) async {
      final safety = _Safety(failSos: failSos);
      final opened = <Uri>[];
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: TripSafetyBar(
              token: 't',
              orderId: 'o1',
              role: role,
              canShare: canShare,
              service: safety,
              position: () async => knownPlace ? (lat: 31.9, lng: 35.2) : null,
              open: (uri) async {
                opened.add(uri);
                return true;
              },
            ),
          ),
        ),
      );
      return (safety: safety, opened: opened);
    }

    testWidgets('call 100: the team is told with the place, and the phone '
        'calls 100', (tester) async {
      final (:safety, :opened) = await pumpBar(tester);
      expect(find.text('طوارئ'), findsOneWidget);
      await tester.tap(find.byKey(const Key('tripSosButton')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('tripSosSheet')), findsOneWidget);
      await tester.tap(find.byKey(const Key('tripSosCall')));
      await tester.pumpAndSettle();
      expect(safety.calls, ['sos o1 31.9 35.2']);
      expect(opened.single.toString(), 'tel:100');
      expect(find.textContaining('وصل البلاغ لفريق سويفورا'), findsOneWidget);
    });

    testWidgets('the team only: no call; cancel: nothing', (tester) async {
      final (:safety, :opened) = await pumpBar(tester, knownPlace: false);
      await tester.tap(find.byKey(const Key('tripSosButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('tripSosCancel')));
      await tester.pumpAndSettle();
      expect(safety.calls, isEmpty);

      await tester.tap(find.byKey(const Key('tripSosButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('tripSosTeamOnly')));
      await tester.pumpAndSettle();
      expect(safety.calls, ['sos o1 null null']);
      expect(opened, isEmpty);
    });

    testWidgets('the team not reached: the call still goes, and it says '
        'to call 100', (tester) async {
      final (:safety, :opened) = await pumpBar(tester, failSos: true);
      await tester.tap(find.byKey(const Key('tripSosButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('tripSosCall')));
      await tester.pumpAndSettle();
      expect(opened.single.toString(), 'tel:100');
      expect(find.textContaining('ما وصل البلاغ للفريق'), findsOneWidget);
    });

    testWidgets('«شارك رحلتي» opens WhatsApp with the link', (tester) async {
      final (:safety, :opened) = await pumpBar(tester);
      await tester.tap(find.byKey(const Key('tripShareButton')));
      await tester.pumpAndSettle();
      expect(safety.calls, ['share o1']);
      final uri = opened.single;
      expect(uri.host, 'wa.me');
      expect(
        uri.queryParameters['text'],
        contains('https://api.swifora.com/trip/abc'),
      );
      expect(uri.queryParameters['text'], contains('براكب مع سويفورا'));
    });

    testWidgets('the driver\'s words; a delivery of goods: no share for '
        'the customer', (tester) async {
      final driver = await pumpBar(tester, role: 'driver');
      await tester.tap(find.byKey(const Key('tripShareButton')));
      await tester.pumpAndSettle();
      expect(
        driver.opened.single.queryParameters['text'],
        contains('بوصّل طلب'),
      );

      await pumpBar(tester, canShare: false);
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('tripShareButton')), findsNothing);
      expect(find.byKey(const Key('tripSosButton')), findsOneWidget);
    });
  });
}

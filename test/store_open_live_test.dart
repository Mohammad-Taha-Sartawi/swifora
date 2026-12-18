// A store that opens shows open to the customer at once (the owner,
// 2026-12-17: «فعلت المتجر … رجعت عند الزبون لقيته لسا مسكر»): the stores
// list, the stores found by name and the store's page read it again when
// the server says a store changed, with no loading circle.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/shop_sections_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/screens/shop_stores_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

const _sweets = StoreSection(id: 'sec1', name: 'حلويات', storesCount: 1);

ShopStore _roma({required bool open}) => ShopStore(
  id: 's1',
  name: 'روما',
  sectionName: 'حلويات',
  description: '',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  lat: 31.9,
  lng: 35.2,
  open: open,
);

/// One store, «روما», closed until [open] says otherwise.
class _Stores extends StoreService {
  bool open = false;
  int browseCalls = 0;
  int searchCalls = 0;
  int storeCalls = 0;

  @override
  Future<List<StoreSection>> sections() async => const [_sweets];

  @override
  Future<ShopStorePage> browse({
    required String token,
    required String sectionId,
    String governorate = '',
    String search = '',
    int page = 1,
  }) async {
    browseCalls++;
    return ShopStorePage(stores: [_roma(open: open)], total: 1);
  }

  @override
  Future<ShopStorePage> search({
    required String token,
    required String search,
    int page = 1,
    String governorate = '',
  }) async {
    searchCalls++;
    return ShopStorePage(stores: [_roma(open: open)], total: 1);
  }

  @override
  Future<ShopStore> store(String token, String id) async {
    storeCalls++;
    return _roma(open: open);
  }
}

Widget _app(Widget home) => BlocProvider(
  create: (_) => AppBloc(),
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

/// The server says a store changed; the screen reads it again.
Future<void> _storeChanged(WidgetTester tester) async {
  SocketService.instance.debugReceiveLiveEvent('stores_changed');
  await tester.pump();
  // No loading circle while it reads again.
  expect(find.byType(CircularProgressIndicator), findsNothing);
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  testWidgets('the stores list shows «روما» open as soon as it opens', (
    tester,
  ) async {
    final stores = _Stores();
    await tester.pumpWidget(
      _app(
        ShopStoresScreen(
          token: 't',
          section: _sweets,
          governorate: 'Ramallah',
          service: stores,
          loadGovernorates: () async => const <GovernorateOption>[],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('مغلق'), findsOneWidget);
    expect(find.text('مفتوح'), findsNothing);

    stores.open = true;
    await _storeChanged(tester);
    expect(find.text('مفتوح'), findsOneWidget);
    expect(find.text('مغلق'), findsNothing);
    expect(stores.browseCalls, 2);
  });

  testWidgets('a store found by name shows open as soon as it opens', (
    tester,
  ) async {
    final stores = _Stores();
    await tester.pumpWidget(
      _app(
        ShopSectionsScreen(
          token: 't',
          governorate: 'Ramallah',
          service: stores,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'روما');
    await tester.pumpAndSettle();
    expect(find.text('مغلق'), findsOneWidget);

    stores.open = true;
    await _storeChanged(tester);
    expect(find.text('مفتوح'), findsOneWidget);
    expect(stores.searchCalls, 2);
  });

  testWidgets('the store\'s page opens for orders as soon as it opens', (
    tester,
  ) async {
    final stores = _Stores();
    await tester.pumpWidget(
      _app(
        ShopStoreScreen(token: 't', store: _roma(open: false), service: stores),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('مغلق الآن'), findsOneWidget);

    stores.open = true;
    await _storeChanged(tester);
    expect(find.text('مفتوح الآن'), findsOneWidget);
    expect(find.text('مغلق الآن'), findsNothing);

    // And closed again, the same way.
    stores.open = false;
    await _storeChanged(tester);
    expect(find.text('مغلق الآن'), findsOneWidget);
  });

  testWidgets('a closed page stops listening', (tester) async {
    final stores = _Stores();
    await tester.pumpWidget(
      _app(
        ShopStoreScreen(token: 't', store: _roma(open: false), service: stores),
      ),
    );
    await tester.pumpAndSettle();
    final before = stores.storeCalls;
    await tester.pumpWidget(const SizedBox());
    SocketService.instance.debugReceiveLiveEvent('stores_changed');
    await tester.pump();
    expect(stores.storeCalls, before);
  });
}

// The last delivery places (the owner, 2026-12-12): kept on the phone only,
// per account, when an order with a pin was sent (not when sending
// failed); at most 5, newest first, a place within 30 m replacing the
// older one; shown as «أماكن سابقة» under the map card, a tap sets the pin,
// the x forgets one; signing out clears them.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/screens/create_order_screen.dart';
import 'package:swifora/screens/store_order_form_screen.dart';
import 'package:swifora/services/jwt_token.dart';
import 'package:swifora/services/saved_dropoff_places.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';

import 'ux03_screen_harness.dart';

const _home = LatLng(31.90000, 35.20000);
const _work = LatLng(31.95000, 35.25000);
// About 11 m from _home: the same place.
const _nearHome = LatLng(31.90010, 35.20000);
// About 45 m from _home: another place.
const _nextDoor = LatLng(31.90040, 35.20000);

Future<List<SavedDropoffPlace>> _kept(String userId) =>
    SavedDropoffPlaces.load(userId);

class _MemoryVault implements TokenVault {
  final values = <String, String>{};

  @override
  Future<void> delete(String key) async => values.remove(key);

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String value) async => values[key] = value;
}

/// A token for account [id], as the server signs it (the app reads only
/// the payload).
String _tokenFor(String id) {
  String part(Map<String, Object> json) =>
      base64Url.encode(utf8.encode(jsonEncode(json))).replaceAll('=', '');
  return '${part({'alg': 'HS256'})}.'
      '${part({'id': id, 'role': 'customer', 'exp': 4102444800})}.sig';
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('on the phone', () {
    test('newest first, at most 5', () async {
      for (var i = 0; i < 7; i++) {
        await SavedDropoffPlaces.remember(
          'u1',
          LatLng(31.9 + i * 0.01, 35.2),
          label: 'place $i',
        );
      }
      final places = await _kept('u1');
      expect(places.map((p) => p.label), [
        'place 6',
        'place 5',
        'place 4',
        'place 3',
        'place 2',
      ]);
    });

    test(
      'a place within 30 m replaces the older one and moves to the top',
      () async {
        await SavedDropoffPlaces.remember('u1', _home, label: 'Home');
        await SavedDropoffPlaces.remember('u1', _work, label: 'Work');
        await SavedDropoffPlaces.remember('u1', _nearHome, label: 'Home, gate');
        var places = await _kept('u1');
        expect(places.map((p) => p.label), ['Home, gate', 'Work']);
        expect(places.first.point, _nearHome);

        await SavedDropoffPlaces.remember('u1', _nextDoor, label: 'Neighbour');
        places = await _kept('u1');
        expect(places.map((p) => p.label), ['Neighbour', 'Home, gate', 'Work']);
      },
    );

    test('each account has its own; one is removed', () async {
      await SavedDropoffPlaces.remember('u1', _home, label: 'Home of 1');
      await SavedDropoffPlaces.remember('u2', _work, label: 'Work of 2');
      expect((await _kept('u1')).map((p) => p.label), ['Home of 1']);
      expect((await _kept('u2')).map((p) => p.label), ['Work of 2']);
      expect(await _kept(''), isEmpty);

      await SavedDropoffPlaces.remember('u1', _work, label: 'Work of 1');
      final left = await SavedDropoffPlaces.remove(
        'u1',
        (await _kept('u1')).last,
      );
      expect(left.map((p) => p.label), ['Work of 1']);
      expect((await _kept('u1')).map((p) => p.label), ['Work of 1']);
      expect((await _kept('u2')).map((p) => p.label), ['Work of 2']);
    });

    test('the address on one short line; bad data is ignored', () async {
      expect(
        SavedDropoffPlaces.shortLabel('  Al-Tireh,\n building 4  '),
        'Al-Tireh, building 4',
      );
      final long = SavedDropoffPlaces.shortLabel('ب' * 200);
      expect(long.runes.length, SavedDropoffPlaces.maxLabelLength + 1);
      expect(long, endsWith('…'));

      SharedPreferences.setMockInitialValues({
        SavedDropoffPlaces.keyFor('u1'): 'not json',
        SavedDropoffPlaces.keyFor('u2'): jsonEncode([
          {'lat': 'x', 'lng': 35.2},
          {'lat': 91, 'lng': 35.2},
          {'lat': 31.9, 'lng': 35.2, 'label': 'ok'},
        ]),
      });
      expect(await _kept('u1'), isEmpty);
      expect((await _kept('u2')).map((p) => p.label), ['ok']);
    });

    test('signing out clears every account\'s places, nothing else', () async {
      await SavedDropoffPlaces.remember('u1', _home, label: 'Home');
      await SavedDropoffPlaces.remember('u2', _work, label: 'Work');
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('swifora_theme_mode', 'dark');

      await SessionStorage(vault: _MemoryVault()).clear();
      expect(await _kept('u1'), isEmpty);
      expect(await _kept('u2'), isEmpty);
      expect(prefs.getString('swifora_theme_mode'), 'dark');
    });

    test('the account is read from the session token', () {
      expect(JwtToken.userId(_tokenFor('abc123')), 'abc123');
      expect(JwtToken.userId('not-a-token'), '');
    });
  });

  group('a new delivery order', () {
    late Ux03Harness harness;

    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
    });
    tearDown(() => harness.dispose());

    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    Future<void> pump(WidgetTester tester, {Locale? locale}) async {
      await tester.pumpWidget(
        harness.app(
          CreateOrderScreen(
            user: Ux03Harness.customer,
            token: 'test-token',
            draft: const OrderDraft(
              type: 'product',
              description: 'Two boxes of books',
              location: 'Al-Tireh, building 4',
              phone: '0599123456',
            ),
          ),
          themeMode: ThemeMode.light,
          locale: locale ?? const Locale('en'),
        ),
      );
      await settle(tester);
    }

    Future<void> send(WidgetTester tester) async {
      final button = find.byKey(const Key('submitOrderButton'));
      await tester.ensureVisible(button);
      await settle(tester);
      await tester.tap(button);
      await settle(tester);
    }

    final me = Ux03Harness.customer.id;

    testWidgets('shows only this account\'s places; a tap sets the pin', (
      tester,
    ) async {
      await SavedDropoffPlaces.remember(me, _home, label: 'Home, Al-Bireh');
      await SavedDropoffPlaces.remember(me, _work, label: 'Work');
      await SavedDropoffPlaces.remember('someone-else', _nextDoor, label: 'X');
      await pump(tester);

      expect(find.text('Earlier places'), findsOneWidget);
      expect(find.text('Work'), findsOneWidget);
      expect(find.text('Home, Al-Bireh'), findsOneWidget);
      expect(find.text('X'), findsNothing);
      expect(find.text('Set your exact place on the map'), findsOneWidget);

      final home = find.byKey(const Key('savedDropoff:1'));
      await tester.ensureVisible(home);
      await settle(tester);
      await tester.tap(home);
      await settle(tester);
      expect(find.text('Your place is set on the map'), findsOneWidget);
      expect(tester.widget<InputChip>(home).selected, isTrue);
      expect(
        tester
            .widget<InputChip>(find.byKey(const Key('savedDropoff:0')))
            .selected,
        isFalse,
      );

      await send(tester);
      expect(harness.api.createdOrders.single['dropoff'], {
        'lat': _home.latitude,
        'lng': _home.longitude,
      });
      // Sent: the place moves to the top, with this order's address.
      final places = await _kept(me);
      expect(places.map((p) => p.label), ['Al-Tireh, building 4', 'Work']);
      expect(places.first.point, _home);
    });

    testWidgets('a place is kept only once the order was sent', (tester) async {
      await SavedDropoffPlaces.remember(me, _work, label: 'Work');
      await pump(tester);
      final work = find.byKey(const Key('savedDropoff:0'));
      await tester.ensureVisible(work);
      await settle(tester);
      await tester.tap(work);
      await settle(tester);

      harness.api.createOrderFails = true;
      await send(tester);
      expect(harness.api.createdOrders, hasLength(1));
      expect((await _kept(me)).map((p) => p.label), ['Work']);
    });

    testWidgets('an order without a pin keeps nothing', (tester) async {
      await pump(tester);
      expect(find.byKey(const Key('savedDropoffPlaces')), findsNothing);
      await send(tester);
      expect(harness.api.createdOrders, hasLength(1));
      expect(await _kept(me), isEmpty);
    });

    testWidgets('the x forgets a place', (tester) async {
      await SavedDropoffPlaces.remember(me, _home, label: 'Home');
      await SavedDropoffPlaces.remember(me, _work, label: 'Work');
      await pump(tester, locale: const Locale('ar'));
      expect(find.text('أماكن سابقة'), findsOneWidget);

      final remove = find.byKey(const Key('savedDropoffRemove:0'));
      await tester.ensureVisible(remove);
      await settle(tester);
      await tester.tap(remove);
      await settle(tester);
      expect(find.text('Work'), findsNothing);
      expect(find.text('Home'), findsOneWidget);
      expect((await _kept(me)).map((p) => p.label), ['Home']);

      await tester.tap(find.byKey(const Key('savedDropoffRemove:0')));
      await settle(tester);
      expect(find.byKey(const Key('savedDropoffPlaces')), findsNothing);
      expect(await _kept(me), isEmpty);
    });

    testWidgets('a place without an address says when it was used', (
      tester,
    ) async {
      SharedPreferences.setMockInitialValues({
        SavedDropoffPlaces.keyFor(me): jsonEncode([
          {
            'lat': 31.9,
            'lng': 35.2,
            'label': '',
            'savedAt': DateTime(2026, 12, 9, 12).toUtc().toIso8601String(),
          },
        ]),
      });
      await pump(tester, locale: const Locale('ar'));
      expect(find.text('مكان على الخريطة 9/12'), findsOneWidget);
    });
  });

  group('an order from a store', () {
    late Ux03Harness harness;

    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
    });
    tearDown(() => harness.dispose());

    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    testWidgets('keeps the pin of a sent order, not of a refused one', (
      tester,
    ) async {
      await SavedDropoffPlaces.remember('c7', _work, label: 'Work');
      await SavedDropoffPlaces.remember('c8', _home, label: 'Not mine');
      final service = _StoreOrders()..fails = true;
      await tester.pumpWidget(
        harness.app(
          StoreOrderFormScreen(
            token: _tokenFor('c7'),
            store: const ShopStore(id: 's1', name: 'مطعم الزيتون', open: true),
            phone: '0599123456',
            service: service,
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await settle(tester);
      // Down the form (a list builds only what is near the screen).
      Future<void> reveal(Finder finder) async {
        FocusManager.instance.primaryFocus?.unfocus();
        await tester.scrollUntilVisible(
          finder,
          150,
          scrollable: find.byType(Scrollable).first,
        );
        await settle(tester);
      }

      await reveal(find.byKey(const Key('storeOrderDescription')));
      await tester.enterText(
        find.byKey(const Key('storeOrderDescription')),
        'Two shawarma',
      );
      await reveal(find.byKey(const Key('storeOrderLocation')));
      await tester.enterText(
        find.byKey(const Key('storeOrderLocation')),
        'Al-Tireh, building 4',
      );
      await reveal(find.byKey(const Key('savedDropoffPlaces')));
      expect(find.text('Work'), findsOneWidget);
      expect(find.text('Not mine'), findsNothing);
      final work = find.byKey(const Key('savedDropoff:0'));
      await tester.ensureVisible(work);
      await settle(tester);
      await tester.tap(work);
      await settle(tester);

      final sendButton = find.byKey(const Key('storeOrderSend'));
      await tester.ensureVisible(sendButton);
      await settle(tester);
      await tester.tap(sendButton);
      await settle(tester);
      expect(service.dropoffs.single, {
        'lat': _work.latitude,
        'lng': _work.longitude,
      });
      expect((await _kept('c7')).map((p) => p.label), ['Work']);

      service.fails = false;
      // The failure message gone, as a person would wait for it.
      ScaffoldMessenger.of(tester.element(sendButton)).removeCurrentSnackBar();
      await settle(tester);
      await tester.ensureVisible(sendButton);
      await settle(tester);
      await tester.tap(sendButton);
      await settle(tester);
      expect(service.dropoffs, hasLength(2));
      expect((await _kept('c7')).map((p) => p.label), ['Al-Tireh, building 4']);
      expect((await _kept('c8')).map((p) => p.label), ['Not mine']);
    });
  });
}

class _StoreOrders extends StoreOrderService {
  bool fails = false;
  final List<Map<String, double>?> dropoffs = [];

  @override
  Future<StoreOrderItem> place({
    required String token,
    required String storeId,
    required String description,
    required String phone,
    required String location,
    String? requestId,
    Map<String, double>? dropoff,
    String? governorate,
    String? area,
    double? insuranceDebtPayment,
    String? fulfillment,
  }) async {
    dropoffs.add(dropoff);
    if (fails) throw const StoreRequestException('تعذر الإرسال');
    return _item;
  }

  @override
  Future<StoreOrderItem> one(String token, String id) async => _item;

  static const _item = StoreOrderItem(
    id: 'so1',
    status: StoreOrderStatus.pending,
    description: 'Two shawarma',
  );
}

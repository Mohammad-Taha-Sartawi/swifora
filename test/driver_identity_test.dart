// The accepted driver's photo and plate for the customer (the owner,
// 2026-12-12): the photo appears in place of the screen's icon once the
// customer accepted the driver and the server says there is one; without a
// photo the icon stays; the plate shows under the driver's name. The
// server alone decides who may see them (services/driverIdentity.js).
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/app/app_event.dart';
import 'package:swifora/models/offer_model.dart';
import 'package:swifora/screens/order_offers_screen.dart';
import 'package:swifora/screens/order_tracking_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/order_route.dart';
import 'package:swifora/services/order_service.dart';
import 'package:swifora/widgets/ui/driver_photo_avatar.dart';

import 'ux03_screen_harness.dart';

// A 1×1 PNG.
final Uint8List _png = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
);

Widget _app(Widget child, {Locale locale = const Locale('ar')}) {
  return BlocProvider(
    create: (_) => AppBloc()..add(SetLocale(locale)),
    child: MaterialApp(
      locale: locale,
      supportedLocales: const [Locale('ar'), Locale('en')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: child,
    ),
  );
}

class _FakeOrderService extends OrderService {
  _FakeOrderService(this.order, {this.photo});

  final Map<String, dynamic> order;
  final Uint8List? photo;
  int photoRequests = 0;

  @override
  Future<Map<String, dynamic>> getOrder(String token, String orderId) async =>
      order;

  // The map's way (order_route_map_test.dart): none here.
  @override
  Future<OrderRoute?> getRoute(String token, String orderId) async => null;

  @override
  Future<Uint8List?> getDriverPhoto(String token, String orderId) async {
    photoRequests++;
    return photo;
  }
}

void main() {
  setUp(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  group('DriverPhotoAvatar', () {
    testWidgets('shows the photo once loaded', (tester) async {
      var calls = 0;
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: DriverPhotoAvatar(
              hasPhoto: true,
              loadPhoto: () async {
                calls++;
                return _png;
              },
              placeholder: const Icon(Icons.person),
            ),
          ),
        ),
      );
      await tester.pump();

      expect(calls, 1);
      expect(find.byKey(const Key('driverPhoto')), findsOneWidget);
      expect(find.byType(Image), findsOneWidget);
      expect(find.byIcon(Icons.person), findsNothing);
      expect(find.bySemanticsLabel('صورة السائق'), findsOneWidget);

      // Rebuilt (the screens poll): not loaded again.
      await tester.pump(const Duration(seconds: 1));
      expect(calls, 1);
    });

    testWidgets('no photo: the icon stays and nothing is asked', (
      tester,
    ) async {
      var calls = 0;
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: DriverPhotoAvatar(
              hasPhoto: false,
              loadPhoto: () async {
                calls++;
                return _png;
              },
              placeholder: const Icon(Icons.person),
            ),
          ),
        ),
      );
      await tester.pump();

      expect(calls, 0);
      expect(find.byIcon(Icons.person), findsOneWidget);
      expect(find.byKey(const Key('driverPhoto')), findsNothing);
    });

    testWidgets('a refused or missing photo keeps the icon', (tester) async {
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: DriverPhotoAvatar(
              hasPhoto: true,
              loadPhoto: () async => null,
              placeholder: const Icon(Icons.person),
            ),
          ),
        ),
      );
      await tester.pump();

      expect(find.byIcon(Icons.person), findsOneWidget);
      expect(find.byKey(const Key('driverPhoto')), findsNothing);
    });
  });

  test('the offer reads the plate and the photo flag', () {
    final offer = OfferModel.fromJson({
      '_id': 'of-1',
      'status': 'accepted',
      'providerId': {
        '_id': 'd1',
        'fullName': 'Driver',
        'vehiclePlate': ' 12-345-67 ',
        'hasPhoto': true,
      },
    });
    expect(offer.providerVehiclePlate, '12-345-67');
    expect(offer.providerHasPhoto, isTrue);

    final pending = OfferModel.fromJson({
      '_id': 'of-2',
      'providerId': {'_id': 'd2', 'fullName': 'Driver'},
    });
    expect(pending.providerVehiclePlate, '');
    expect(pending.providerHasPhoto, isFalse);
  });

  group('tracking screen', () {
    Map<String, dynamic> order({bool hasPhoto = true, String plate = ''}) => {
      '_id': 'order-1',
      'status': 'fulfilling',
      'providerName': 'سائد',
      'providerAccountVerified': false,
      'providerHasPhoto': hasPhoto,
      'providerVehiclePlate': plate,
      'providerLocation': null,
    };

    testWidgets('the photo and the plate of the accepted driver', (
      tester,
    ) async {
      final service = _FakeOrderService(order(plate: '12-345-67'), photo: _png);
      await tester.pumpWidget(
        _app(
          OrderTrackingScreen(
            token: 'test-token',
            orderId: 'order-1',
            service: service,
          ),
        ),
      );
      await tester.pump();
      await tester.pump();

      expect(find.text('سائد'), findsOneWidget);
      expect(service.photoRequests, 1);
      expect(find.byKey(const Key('driverPhoto')), findsOneWidget);
      expect(find.byKey(const Key('vehiclePlate')), findsOneWidget);
      expect(
        find.textContaining('رقم المركبة', findRichText: true),
        findsOneWidget,
      );
      expect(
        find.textContaining('12-345-67', findRichText: true),
        findsOneWidget,
      );
    });

    testWidgets('no photo and no plate: the icon, no plate line', (
      tester,
    ) async {
      final service = _FakeOrderService(order(hasPhoto: false), photo: _png);
      await tester.pumpWidget(
        _app(
          OrderTrackingScreen(
            token: 'test-token',
            orderId: 'order-1',
            service: service,
          ),
        ),
      );
      await tester.pump();
      await tester.pump();

      expect(service.photoRequests, 0);
      expect(find.byKey(const Key('driverPhoto')), findsNothing);
      expect(find.byIcon(Icons.local_shipping_outlined), findsOneWidget);
      expect(find.byKey(const Key('vehiclePlate')), findsNothing);
    });
  });

  group('offers screen', () {
    late Ux03Harness harness;

    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
    });
    tearDown(() => harness.dispose());

    Map<String, dynamic> offerJson(
      String status, {
      String plate = '',
      bool hasPhoto = false,
    }) => {
      '_id': 'of-1',
      'orderId': 'order-1',
      'providerId': {
        '_id': 'driver-1',
        'fullName': 'Driver One',
        'phone': '0599123456',
        'vehiclePlate': ?(plate.isEmpty ? null : plate),
        'hasPhoto': ?(hasPhoto ? true : null),
      },
      'price': 20,
      'estimatedTime': 15,
      'status': status,
      'createdAt': DateTime.now().toIso8601String(),
      'expiresAt': DateTime.now()
          .add(const Duration(minutes: 3))
          .toIso8601String(),
    };

    Future<void> open(WidgetTester tester) async {
      await tester.pumpWidget(
        harness.app(
          const OrderOffersScreen(token: 'test-token', orderId: 'order-1'),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    Future<void> close(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 1));
    }

    testWidgets('the accepted driver: plate shown, icon without a photo', (
      tester,
    ) async {
      harness.api.customerOrders = [
        {'_id': 'order-1', 'type': 'product', 'status': 'accepted'},
      ];
      harness.api.offersByOrder = {
        'order-1': [offerJson('accepted', plate: '12-345-67')],
      };
      await open(tester);

      expect(find.text('Driver One'), findsOneWidget);
      expect(find.byKey(const Key('vehiclePlate')), findsOneWidget);
      expect(
        find.textContaining('Plate number', findRichText: true),
        findsOneWidget,
      );
      expect(
        find.textContaining('12-345-67', findRichText: true),
        findsOneWidget,
      );
      expect(find.byKey(const Key('driverPhoto')), findsNothing);
      expect(find.byIcon(Icons.person), findsOneWidget);
      await close(tester);
    });

    testWidgets('an offer not accepted shows no plate', (tester) async {
      harness.api.customerOrders = [
        {'_id': 'order-1', 'type': 'product', 'status': 'offered'},
      ];
      harness.api.offersByOrder = {
        'order-1': [offerJson('pending', plate: '12-345-67', hasPhoto: true)],
      };
      await open(tester);

      expect(find.text('Driver One'), findsOneWidget);
      expect(find.byKey(const Key('vehiclePlate')), findsNothing);
      expect(find.byKey(const Key('driverPhoto')), findsNothing);
      await close(tester);
    });
  });
}

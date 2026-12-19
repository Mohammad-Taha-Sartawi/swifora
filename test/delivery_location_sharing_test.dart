// During a delivery the driver's location keeps going to the customer while
// the app is in the background (directions in Google Maps or Waze): a GPS
// stream that runs (on Android) in a foreground service with a persistent
// notification. It runs only on a delivery and stops when it ends.
import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:swifora/services/delivery_location_sharing.dart';
import 'package:swifora/services/poll_gate.dart';

import 'ux03_screen_harness.dart';

Position _at(double lat, double lng) => Position(
  latitude: lat,
  longitude: lng,
  timestamp: DateTime(2026, 12, 12),
  accuracy: 5,
  altitude: 0,
  altitudeAccuracy: 0,
  heading: 0,
  headingAccuracy: 0,
  speed: 0,
  speedAccuracy: 0,
);

/// A sharing service on fakes: a GPS stream the test feeds, the sends it
/// records, a clock for the shared 8-second throttle.
class _Rig {
  _Rig({
    this.allowed = true,
    this.visible = true,
    this.supported = true,
    this.onDelivery,
  });

  bool allowed;
  bool visible;
  bool supported;
  bool? Function()? onDelivery;
  Completer<bool>? permissionGate;
  Object? streamThrows;

  int streamsOpened = 0;
  int streamsCancelled = 0;
  int permissionChecks = 0;
  int deliveryChecks = 0;
  DeliveryLocationNotice? notice;
  StreamController<Position>? gps;
  final sent = <(String, double)>[];
  DateTime now = DateTime(2026, 12, 12, 10);

  late final DeliveryLocationSharing sharing = DeliveryLocationSharing(
    supported: supported,
    canUseLocation: () async {
      permissionChecks++;
      final gate = permissionGate;
      if (gate != null) return gate.future;
      return allowed;
    },
    positionStream: (n) {
      final error = streamThrows;
      if (error != null) throw error;
      notice = n;
      streamsOpened++;
      final controller = StreamController<Position>(
        onCancel: () => streamsCancelled++,
      );
      gps = controller;
      return controller.stream;
    },
    send: (token, position) async => sent.add((token, position.latitude)),
    takeTurn: () => GpsSyncThrottle.take(now),
    isAppVisible: () => visible,
    stillOnDelivery: (_) async {
      deliveryChecks++;
      return onDelivery?.call();
    },
  );

  Future<void> settle() => Future<void>.delayed(Duration.zero);

  /// The GPS reports [lat] [after] the last report; delivered at once.
  Future<void> move(double lat, {Duration after = Duration.zero}) async {
    now = now.add(after);
    gps!.add(_at(lat, 35.2));
    await settle();
  }
}

void main() {
  setUp(GpsSyncThrottle.reset);

  group('starting', () {
    test('runs only while a delivery is under way', () async {
      final rig = _Rig();
      rig.sharing.update(token: 't', onDelivery: false);
      await rig.settle();
      expect(rig.sharing.isSharing, isFalse);
      expect(rig.streamsOpened, 0);

      rig.sharing.update(token: 't', onDelivery: true, languageCode: 'ar');
      await rig.settle();
      expect(rig.sharing.isSharing, isTrue);
      expect(rig.streamsOpened, 1);
      expect(rig.notice!.text, 'سويفورا تشارك موقعك مع الزبون أثناء التوصيل');
      rig.sharing.stop();
    });

    test(
      'starts only with the app on screen, then on the next update',
      () async {
        final rig = _Rig(visible: false);
        rig.sharing.update(token: 't', onDelivery: true);
        await rig.settle();
        expect(rig.sharing.isSharing, isFalse);
        expect(rig.permissionChecks, 0);

        rig.visible = true;
        rig.sharing.update(token: 't', onDelivery: true);
        await rig.settle();
        expect(rig.sharing.isSharing, isTrue);
        rig.sharing.stop();
      },
    );

    test('never opens two streams, however often it is told', () async {
      final rig = _Rig()..permissionGate = Completer<bool>();
      for (var i = 0; i < 5; i++) {
        rig.sharing.update(token: 't', onDelivery: true);
      }
      rig.permissionGate!.complete(true);
      await rig.settle();
      for (var i = 0; i < 5; i++) {
        rig.sharing.update(token: 't', onDelivery: true);
        await rig.settle();
      }
      expect(rig.permissionChecks, 1);
      expect(rig.streamsOpened, 1);
      rig.sharing.stop();
    });

    test(
      'no permission or GPS off: nothing starts and nothing throws',
      () async {
        final rig = _Rig(allowed: false);
        rig.sharing.update(token: 't', onDelivery: true);
        await rig.settle();
        expect(rig.sharing.isSharing, isFalse);
        expect(rig.streamsOpened, 0);

        // Allowed later (the driver fixed it in the settings): next update.
        rig.allowed = true;
        rig.sharing.update(token: 't', onDelivery: true);
        await rig.settle();
        expect(rig.sharing.isSharing, isTrue);
        rig.sharing.stop();
      },
    );

    test('a failing permission check or stream is swallowed', () async {
      final throwing = DeliveryLocationSharing(
        supported: true,
        canUseLocation: () async => throw Exception('no plugin'),
        positionStream: (_) => throw StateError('unused'),
        isAppVisible: () => true,
      );
      throwing.update(token: 't', onDelivery: true);
      await Future<void>.delayed(Duration.zero);
      expect(throwing.isSharing, isFalse);

      final rig = _Rig()..streamThrows = Exception('service refused');
      rig.sharing.update(token: 't', onDelivery: true);
      await rig.settle();
      expect(rig.sharing.isSharing, isFalse);
    });

    test(
      'web and desktop: nothing changes (the screens keep their timer)',
      () async {
        final rig = _Rig(supported: false);
        rig.sharing.update(token: 't', onDelivery: true);
        await rig.settle();
        expect(rig.permissionChecks, 0);
        expect(rig.sharing.isSharing, isFalse);
      },
    );
  });

  group('sending', () {
    test('sends the positions at most every 8 seconds', () async {
      final rig = _Rig();
      rig.sharing.update(token: 'tok', onDelivery: true);
      await rig.settle();

      await rig.move(31.0);
      await rig.move(31.1, after: const Duration(seconds: 3));
      await rig.move(31.2, after: const Duration(seconds: 7));
      await rig.move(31.3, after: const Duration(seconds: 2));
      await rig.move(31.4, after: const Duration(seconds: 10));
      await rig.settle();

      expect(rig.sent, [('tok', 31.0), ('tok', 31.2), ('tok', 31.4)]);
      rig.sharing.stop();
    });

    test('shares the turn with the screens\' 10-second updates', () async {
      final rig = _Rig();
      rig.sharing.update(token: 'tok', onDelivery: true);
      await rig.settle();

      // A screen's timer has just sent a fresh fix.
      expect(GpsSyncThrottle.take(rig.now), isTrue);
      await rig.move(31.0, after: const Duration(seconds: 2));
      await rig.settle();
      expect(rig.sent, isEmpty);
      rig.sharing.stop();
    });

    test('a failing send does not stop the sharing', () async {
      final sharing = DeliveryLocationSharing(
        supported: true,
        canUseLocation: () async => true,
        positionStream: (_) => Stream.fromIterable([_at(31, 35)]),
        send: (token, position) async => throw Exception('offline'),
        takeTurn: () => true,
        isAppVisible: () => true,
      );
      sharing.update(token: 't', onDelivery: true);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      sharing.stop();
    });
  });

  group('stopping', () {
    test('stops, and its notification goes, when the delivery ends', () async {
      final rig = _Rig();
      rig.sharing.update(token: 't', onDelivery: true);
      await rig.settle();
      rig.sharing.update(token: 't', onDelivery: false);
      await rig.settle();
      expect(rig.sharing.isSharing, isFalse);
      expect(rig.streamsCancelled, 1);

      await rig.move(31.0, after: const Duration(seconds: 20));
      await rig.settle();
      expect(rig.sent, isEmpty);
    });

    test('stops on sign-out', () async {
      final rig = _Rig();
      rig.sharing.update(token: 't', onDelivery: true);
      await rig.settle();
      rig.sharing.stop();
      await rig.settle();
      expect(rig.sharing.isSharing, isFalse);
      expect(rig.streamsCancelled, 1);
    });

    test('a stop while the permission is checked wins', () async {
      final rig = _Rig()..permissionGate = Completer<bool>();
      rig.sharing.update(token: 't', onDelivery: true);
      rig.sharing.stop();
      rig.permissionGate!.complete(true);
      await rig.settle();
      expect(rig.streamsOpened, 0);
      expect(rig.sharing.isSharing, isFalse);
    });

    test(
      'another driver signed in: starts over with the new session',
      () async {
        final rig = _Rig();
        rig.sharing.update(token: 'a', onDelivery: true);
        await rig.settle();
        rig.sharing.update(token: 'b', onDelivery: true);
        await rig.settle();
        expect(rig.streamsCancelled, 1);
        expect(rig.streamsOpened, 2);
        await rig.move(31.0);
        await rig.settle();
        expect(rig.sent, [('b', 31.0)]);
        rig.sharing.stop();
      },
    );

    test('the stream fails (GPS turned off): back to the screens, then '
        'again on the next update', () async {
      final rig = _Rig();
      rig.sharing.update(token: 't', onDelivery: true);
      await rig.settle();
      rig.gps!.addError(Exception('location service disabled'));
      await rig.settle();
      expect(rig.sharing.isSharing, isFalse);

      rig.sharing.update(token: 't', onDelivery: true);
      await rig.settle();
      expect(rig.sharing.isSharing, isTrue);
      expect(rig.streamsOpened, 2);
      rig.sharing.stop();
    });

    testWidgets('an order cancelled while in the background: the server check '
        'stops it', (tester) async {
      var onDelivery = true;
      bool? answer() => onDelivery;
      final rig = _Rig(onDelivery: answer);
      rig.sharing.update(token: 't', onDelivery: true);
      await tester.pump();
      expect(rig.sharing.isSharing, isTrue);

      await tester.pump(const Duration(minutes: 1));
      expect(rig.deliveryChecks, 1);
      expect(rig.sharing.isSharing, isTrue);

      // The server could not be asked: keeps sharing.
      rig.onDelivery = () => null;
      await tester.pump(const Duration(minutes: 1));
      expect(rig.sharing.isSharing, isTrue);

      onDelivery = false;
      rig.onDelivery = answer;
      await tester.pump(const Duration(minutes: 1));
      expect(rig.sharing.isSharing, isFalse);
      expect(rig.streamsCancelled, 1);

      // No more checks once stopped.
      await tester.pump(const Duration(minutes: 3));
      expect(rig.deliveryChecks, 3);
    });
  });

  group('the active orders screen', () {
    late Ux03Harness harness;
    late _Rig rig;
    late DeliveryLocationSharing original;

    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
      rig = _Rig();
      original = DeliveryLocationSharing.instance;
      DeliveryLocationSharing.instance = rig.sharing;
    });

    tearDown(() {
      DeliveryLocationSharing.instance = original;
      harness.dispose();
    });

    Map<String, dynamic> order(String id, String status) => {
      '_id': id,
      'type': 'product',
      'description': 'Order $id',
      'status': status,
      'price': 20,
      'createdAt': DateTime.now().toIso8601String(),
    };

    testWidgets('an order under way: the sharing starts', (tester) async {
      harness.api.activeOrders = [order('1', 'fulfilling')];
      await harness.pumpScreen(tester, Ux03Screen.providerActive);
      await tester.pump(const Duration(milliseconds: 100));
      expect(rig.sharing.isSharing, isTrue);
      expect(rig.notice!.text, contains('Swifora is sharing your location'));
      rig.sharing.stop();
    });

    testWidgets('no order under way: no sharing', (tester) async {
      harness.api.activeOrders = [order('1', 'completed')];
      await harness.pumpScreen(tester, Ux03Screen.providerActive);
      await tester.pump(const Duration(milliseconds: 100));
      expect(rig.sharing.isSharing, isFalse);
      expect(rig.streamsOpened, 0);
    });
  });

  test('the dashboard drives it and stops it on sign-out', () {
    final home = File(
      'lib/screens/provider_home_screen.dart',
    ).readAsStringSync();
    expect(home, contains('onDelivery: state.stats.activeOrdersCount > 0'));
    expect(
      'DeliveryLocationSharing.instance.stop()'.allMatches(home).length,
      greaterThanOrEqualTo(3),
    );
  });

  test('Android declares the location foreground service; iOS its '
      'background mode', () {
    final manifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    expect(manifest, contains('android.permission.FOREGROUND_SERVICE"'));
    expect(
      manifest,
      contains('android.permission.FOREGROUND_SERVICE_LOCATION'),
    );
    expect(manifest, contains('android.permission.WAKE_LOCK'));
    final plist = File('ios/Runner/Info.plist').readAsStringSync();
    expect(plist, contains('<string>location</string>'));
  });

  test('the notification words in both languages', () {
    final ar = DeliveryLocationNotice.forLanguage('ar');
    final en = DeliveryLocationNotice.forLanguage('en');
    expect(ar.text, 'سويفورا تشارك موقعك مع الزبون أثناء التوصيل');
    expect(
      en.text,
      'Swifora is sharing your location with the customer during the delivery',
    );
    expect(ar.channelName.length, lessThanOrEqualTo(40));
    expect(en.channelName.length, lessThanOrEqualTo(40));
  });
}

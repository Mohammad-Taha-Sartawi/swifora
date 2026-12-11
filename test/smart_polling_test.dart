// The screens' periodic refresh is a safety net under the live connection:
// it stops while the app is in the background or another screen covers the
// screen, and with the live connection up it runs once a minute instead of
// every 15-30 seconds. A driver on a delivery sends one GPS update every
// ~30 seconds however many screens ask, and the area name of a point is
// looked up again only after moving or after 10 minutes.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/services/poll_gate.dart';
import 'package:swifora/services/socket_service.dart';

import 'ux03_screen_harness.dart';

/// A socket double whose live connection is up or down as the test says.
class _LiveSocket extends SocketService {
  _LiveSocket() : super.forTest();

  bool connected = false;

  @override
  bool get isConnected => connected;

  @override
  void connect({required String token, String? area}) {}

  @override
  void disconnect() {}
}

void main() {
  group('the driver dashboard refresh', () {
    late Ux03Harness harness;
    late _LiveSocket socket;
    var now = DateTime(2026, 12, 3, 9);

    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
      socket = _LiveSocket();
      SocketService.testInstance = socket;
      now = DateTime(2026, 12, 3, 9);
      PollGate.debugNow = () => now;
    });
    tearDown(() {
      PollGate.debugNow = DateTime.now;
      harness.dispose();
    });

    /// Lets [time] pass in 5-second steps (the clock moves with the timers).
    Future<void> wait(WidgetTester tester, Duration time) async {
      for (
        var passed = Duration.zero;
        passed < time;
        passed += const Duration(seconds: 5)
      ) {
        now = now.add(const Duration(seconds: 5));
        await tester.pump(const Duration(seconds: 5));
      }
    }

    Future<int> openDashboard(WidgetTester tester) async {
      await tester.pumpWidget(
        harness.app(
          ProviderHomeScreen(user: Ux03Harness.provider, token: 'test-token'),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 500));
      return harness.api.statsRequests;
    }

    Future<void> closeDashboard(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 1));
    }

    Future<void> setLifecycle(
      WidgetTester tester,
      List<AppLifecycleState> states,
    ) async {
      for (final state in states) {
        tester.binding.handleAppLifecycleStateChanged(state);
      }
      await tester.pump();
    }

    testWidgets('no live connection: every 30 seconds, as before', (
      tester,
    ) async {
      final opened = await openDashboard(tester);
      await wait(tester, const Duration(seconds: 60));
      expect(harness.api.statsRequests - opened, 2);
      await closeDashboard(tester);
    });

    testWidgets('live connection up: once a minute', (tester) async {
      socket.connected = true;
      final opened = await openDashboard(tester);
      await wait(tester, const Duration(seconds: 30));
      expect(harness.api.statsRequests, opened, reason: 'not after 30 s');
      await wait(tester, const Duration(seconds: 30));
      expect(harness.api.statsRequests - opened, 1);
      await wait(tester, const Duration(seconds: 60));
      expect(harness.api.statsRequests - opened, 2);
      await closeDashboard(tester);
    });

    testWidgets('in the background: nothing; back on screen: refreshed', (
      tester,
    ) async {
      final opened = await openDashboard(tester);
      await setLifecycle(tester, [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
      ]);
      await wait(tester, const Duration(minutes: 2));
      expect(harness.api.statsRequests, opened);

      await setLifecycle(tester, [
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]);
      await tester.pump(const Duration(milliseconds: 500));
      expect(harness.api.statsRequests, greaterThan(opened));
      await wait(tester, const Duration(seconds: 5));
      await closeDashboard(tester);
    });

    testWidgets('covered by another screen: nothing until it is back', (
      tester,
    ) async {
      final opened = await openDashboard(tester);
      final navigator = tester.state<NavigatorState>(
        find.byType(Navigator).first,
      );
      navigator.push(
        MaterialPageRoute<void>(
          builder: (_) => const Scaffold(body: Text('On top')),
        ),
      );
      await tester.pump(const Duration(seconds: 1));
      await wait(tester, const Duration(minutes: 2));
      expect(harness.api.statsRequests, opened);

      navigator.pop();
      await tester.pump(const Duration(seconds: 1));
      await wait(tester, const Duration(seconds: 30));
      expect(harness.api.statsRequests, greaterThan(opened));
      await closeDashboard(tester);
    });
  });

  group('a driver on a delivery', () {
    setUp(GpsSyncThrottle.reset);

    test('one routine GPS update per ~10 seconds, whichever screen asks', () {
      final start = DateTime(2026, 12, 3, 9);
      expect(GpsSyncThrottle.take(start), isTrue); // the dashboard
      expect(
        GpsSyncThrottle.take(start.add(const Duration(seconds: 2))),
        isFalse,
        reason: 'the active orders screen, two seconds later',
      );
      expect(
        GpsSyncThrottle.take(start.add(const Duration(seconds: 10))),
        isTrue,
      );
    });
  });

  group('the area name of a GPS point', () {
    setUp(NearestAreaCache.reset);

    // Al-Bireh, and points ~500 m and ~2 km from it.
    const lat = 31.9100;
    const lng = 35.2160;
    final at = DateTime(2026, 12, 3, 9);

    test('is reused nearby and for 10 minutes', () {
      expect(NearestAreaCache.reuse(lat, lng, at), isNull);
      NearestAreaCache.remember(lat, lng, 'Al-Bireh', at);
      expect(
        NearestAreaCache.reuse(
          lat + 0.0045,
          lng,
          at.add(const Duration(minutes: 5)),
        ),
        'Al-Bireh',
      );
    });

    test('is looked up again after moving or after 10 minutes', () {
      NearestAreaCache.remember(lat, lng, 'Al-Bireh', at);
      expect(NearestAreaCache.reuse(lat + 0.018, lng, at), isNull);
      expect(
        NearestAreaCache.reuse(lat, lng, at.add(const Duration(minutes: 11))),
        isNull,
      );
    });

    test('distance is in meters', () {
      final meters = NearestAreaCache.distanceMeters(
        lat,
        lng,
        lat + 0.009,
        lng,
      );
      expect(meters, closeTo(1000, 10));
    });
  });
}

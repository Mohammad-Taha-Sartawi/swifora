// A driver who receives orders in other governorates shares their location
// from the open app every 10 minutes and when the server asks, but only
// while "receiving orders" is on: a driver who is off duty is not located.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/services/location_service.dart';
import 'package:swifora/services/socket_service.dart';

import 'ux03_screen_harness.dart';

final UserModel _optedInDriver = UserModel(
  id: '2',
  fullName: 'Provider One',
  email: 'provider@example.test',
  phone: '0507654321',
  role: 'provider',
  area: 'Jerusalem',
  publicId: 'PRV-2',
  crossGovernorateOptIn: true,
);

void main() {
  late Ux03Harness harness;
  var sent = 0;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
    sent = 0;
    LocationService.debugSyncOverride = (_) async => sent++;
  });
  tearDown(() {
    LocationService.debugSyncOverride = null;
    harness.dispose();
  });

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> open(WidgetTester tester, {required bool receiving}) async {
    harness.api.statsJson = {
      ...harness.api.statsJson,
      'isAvailable': receiving,
    };
    await tester.pumpWidget(
      harness.app(
        ProviderHomeScreen(user: _optedInDriver, token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
    sent = 0; // The fix sent on opening the app is not what is tested here.
  }

  Future<void> closeScreen(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await settle(tester);
  }

  testWidgets(
    'off duty: no location, neither when asked nor every 10 minutes',
    (tester) async {
      await open(tester, receiving: false);

      SocketService.instance.debugReceiveLiveEvent(
        'location_refresh_requested',
      );
      await settle(tester);
      expect(sent, 0);

      await tester.pump(const Duration(minutes: 10));
      await settle(tester);
      expect(sent, 0);
      await closeScreen(tester);
    },
  );

  testWidgets(
    'receiving orders: the location is sent when asked and every 10 minutes',
    (tester) async {
      await open(tester, receiving: true);

      SocketService.instance.debugReceiveLiveEvent(
        'location_refresh_requested',
      );
      await settle(tester);
      expect(sent, 1);

      await tester.pump(const Duration(minutes: 10));
      await settle(tester);
      expect(sent, greaterThanOrEqualTo(2));
      await closeScreen(tester);
    },
  );
}

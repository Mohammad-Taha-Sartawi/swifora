import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'customer home shows the available drivers count on its first choice',
    () {
      final home = File('lib/screens/home_screen.dart').readAsStringSync();

      expect(home, contains('_availableDriversCount'));

      expect(home, contains('_loadAvailableDriversCount'));

      expect(home, contains('getAvailableDriversCount'));

      expect(home, contains("'nearby_drivers_tile'"));

      expect(home, contains("'no_available_drivers'"));

      expect(home, contains("'recommend_driver_share_hint'"));

      expect(home, isNot(contains('if (noDrivers)')));

      final service = File(
        'lib/services/order_service.dart',
      ).readAsStringSync();

      expect(service, contains("'/users/available-providers'"));

      final localization = File(
        'lib/services/localization_service.dart',
      ).readAsStringSync();

      expect(localization, contains("'nearby_drivers_tile'"));

      expect(localization, contains("'no_available_drivers'"));

      expect(localization, contains("'recommend_driver_share_hint'"));
    },
  );

  test('provider commission card keeps the recommendation hint', () {
    final provider = File(
      'lib/screens/provider_home_screen.dart',
    ).readAsStringSync();

    expect(provider, contains("'recommend_driver_share_hint'"));
    expect(provider, contains('DriverDuesCard('));
  });
}

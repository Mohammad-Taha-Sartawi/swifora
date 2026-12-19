import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

// The owner (2026-12-10): a driver signs up as a driver and gets every kind
// of order (products, people, goods); there is no service type to pick.
void main() {
  test('driver sign-up asks for no service types', () {
    for (final path in [
      'lib/screens/login_screen.dart',
      'lib/screens/google_complete_profile_screen.dart',
      'lib/screens/profile_screen.dart',
      'lib/bloc/auth/auth_event.dart',
      'lib/services/auth_service.dart',
      'lib/services/google_auth_api.dart',
      'lib/models/user_model.dart',
    ]) {
      final source = File(path).readAsStringSync();
      expect(source, isNot(contains('serviceTypes')), reason: path);
      expect(source, isNot(contains('_serviceTypes')), reason: path);
    }
    final localization = File(
      'lib/services/localization_service.dart',
    ).readAsStringSync();
    expect(localization, isNot(contains("'service_types'")));
    expect(localization, isNot(contains("'service_type_required'")));
  });
}

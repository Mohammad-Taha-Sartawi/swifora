import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'customer home: the order under way, the two choices, ad, short list',
    () {
      final home = File('lib/screens/home_screen.dart').readAsStringSync();

      expect(home, contains('createOrderCta'));
      // Help and report moved to the header (owner request, 2026-11-16).
      expect(home, isNot(contains("'help_and_report_section'")));
      // Customers have no order-scope setting any more (the governorate
      // choice belongs to drivers), so the order settings section is gone.
      expect(home, isNot(contains("'order_settings_section'")));

      final ctaIndex = home.indexOf('_buildChoices(context, tall');
      final adIndex = home.indexOf('AdBannerCarousel(');
      final cardsIndex = home.indexOf('for (final card in cards)');
      final listIndex = home.indexOf('_buildList(context)');

      expect(cardsIndex, greaterThanOrEqualTo(0));
      expect(ctaIndex, greaterThan(cardsIndex));
      // The ad sits after the main choices and before the list.
      expect(adIndex, greaterThan(ctaIndex));
      expect(listIndex, greaterThan(adIndex));
    },
  );

  test('provider home: availability, now, ad, orders, settings', () {
    final home = File(
      'lib/screens/provider_home_screen.dart',
    ).readAsStringSync();

    final availabilityIndex = home.indexOf('DriverAvailabilityStrip(');
    final nowIndex = home.indexOf('_buildNowCard(context, s)');
    final adIndex = home.indexOf('AdBannerCarousel(');
    final ordersIndex = home.indexOf("Key('statPendingOrders')");
    final settingsIndex = home.indexOf("Key('driverWorkSettingsRow')");

    expect(availabilityIndex, greaterThanOrEqualTo(0));
    // Same place as on the customer's home: after the main card.
    expect(nowIndex, greaterThan(availabilityIndex));
    expect(adIndex, greaterThan(nowIndex));
    expect(ordersIndex, greaterThan(adIndex));
    expect(settingsIndex, greaterThan(ordersIndex));
    // Help and report moved to the header.
    expect(home, isNot(contains("'help_and_report_section'")));
  });

  test('both headers: notifications, support and report; no initial', () {
    for (final path in [
      'lib/screens/home_screen.dart',
      'lib/screens/provider_home_screen.dart',
    ]) {
      final home = File(path).readAsStringSync();
      expect(home, contains('SwiforaNotificationButton('), reason: path);
      expect(home, contains("Key('headerSupportButton')"), reason: path);
      expect(home, contains("Key('headerReportButton')"), reason: path);
      expect(home, isNot(contains('SwiforaAccountButton')), reason: path);
    }
  });
}

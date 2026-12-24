import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('customer offers screen handles a driver who took another order', () {
    final source = File(
      'lib/screens/order_offers_screen.dart',
    ).readAsStringSync();

    expect(source, contains('onOfferCancelled'));

    expect(source, contains("'PROVIDER_TAKEN'"));

    expect(source, contains("'driver_taken_notification_title'"));

    expect(source, contains("'driver_taken_notification_body'"));

    expect(source, contains("'continue_viewing_offers'"));

    expect(source, contains('ResendOrderEvent'));

    expect(source, contains("'driver_taken_short'"));
  });

  test('socket service exposes offer selection and cancellation events', () {
    final source = File('lib/services/socket_service.dart').readAsStringSync();

    expect(source, contains("'offer_not_selected'"));

    expect(source, contains("'offer_cancelled'"));

    expect(source, contains('onOfferNotSelected'));

    expect(source, contains('onOfferCancelled'));
  });

  test('notifications expose driver-taken and not-selected alerts', () {
    final source = File(
      'lib/screens/notifications_screen.dart',
    ).readAsStringSync();

    expect(source, contains("'driver_taken'"));

    expect(source, contains("'offer_not_selected'"));

    // Routing for notification taps lives in the shared router.
    final router = File(
      'lib/services/notification_router.dart',
    ).readAsStringSync();
    expect(router, contains("'offer_not_selected'"));
    expect(router, contains('RejectedOrdersScreen'));
  });

  test('providers are notified and pending lists drop selected orders', () {
    final home = File(
      'lib/screens/provider_home_screen.dart',
    ).readAsStringSync();
    final pending = File(
      'lib/screens/pending_orders_screen.dart',
    ).readAsStringSync();

    expect(home, contains('onOfferNotSelected'));

    expect(home, contains("'another_driver_selected_body'"));

    expect(pending, contains('onOfferNotSelected'));

    expect(pending, contains('_orders.removeWhere'));
  });

  test(
    'pending orders refresh when a new order arrives or the app resumes',
    () {
      final pending = File(
        'lib/screens/pending_orders_screen.dart',
      ).readAsStringSync();
      final providerHome = File(
        'lib/screens/provider_home_screen.dart',
      ).readAsStringSync();
      final socket = File(
        'lib/services/socket_service.dart',
      ).readAsStringSync();

      expect(pending, contains('onNewOrder'));

      expect(pending, contains('_refreshOrders'));

      expect(pending, contains('getPendingOrders'));

      expect(pending, contains('Duration(seconds: 15)'));

      expect(pending, contains('await _refreshOrders(userInitiated: true)'));

      expect(providerHome, contains('onConnected'));

      expect(
        providerHome,
        contains('Future.delayed(const Duration(seconds: 3)'),
      );

      expect(socket, contains('onConnected'));

      // A new connection tells the screens (it no longer prints a line).
      expect(socket, contains('_connectedController.add(null)'));
    },
  );

  test('backend cancels stale offers and notifies both sides', () {
    final lifecycle = File(
      'swifora_backend/src/services/orderLifecycle.js',
    ).readAsStringSync();
    final offers = File(
      'swifora_backend/src/routes/offers.js',
    ).readAsStringSync();
    final offerModel = File(
      'swifora_backend/src/models/Offer.js',
    ).readAsStringSync();

    expect(offerModel, contains('rejectionReason'));

    expect(lifecycle, contains("'PROVIDER_TAKEN'"));

    expect(lifecycle, contains("rejectionReason: 'provider_unavailable'"));

    expect(lifecycle, contains("rejectionReason: 'another_driver_selected'"));

    expect(lifecycle, contains('competingProviderIds'));

    expect(lifecycle, contains('unavailableOffers'));

    // Who is told once an offer is accepted: one service, for the customer's
    // acceptance and for the team's.
    final notices = File(
      'swifora_backend/src/services/acceptanceNotices.js',
    ).readAsStringSync();
    expect(offers, contains("require('../services/acceptanceNotices')"));

    expect(notices, contains('notifyOfferNotSelected'));

    expect(offers, contains('notifyDriverTaken'));

    expect(notices, contains("'offer_not_selected'"));

    expect(notices, contains("'offer_cancelled'"));

    // A resent order is announced like a new one (live event + push).
    final announcement = File(
      'swifora_backend/src/services/orderAnnouncement.js',
    ).readAsStringSync();
    expect(offers, contains('announceOrderToDrivers'));
    expect(announcement, contains("'new_order'"));

    final provider = File(
      'swifora_backend/src/routes/provider.js',
    ).readAsStringSync();

    expect(provider, contains("recordType: 'offer_not_selected'"));

    expect(provider, contains('competingPrice'));

    expect(provider, contains('offeredPrice: offer.price'));
  });
}

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  // An offer waiting for the customer reads as a new order does (the
  // owner, 2026-12-08), then the offer and its actions.
  test('offered orders cards match the new orders design', () {
    final source = File(
      'lib/screens/offered_orders_screen.dart',
    ).readAsStringSync();

    expect(source, contains('OrderCardHeader('));
    expect(source, contains('OrderRoute('));
    expect(source, contains('OrderItemsBox('));
    expect(source, contains('GoodsPriceStrip('));
    expect(source, contains('OrderPersonRow.customerOf('));
    expect(source, contains('_buildOfferHighlight'));
    expect(source, contains("'awaiting_response'"));
    expect(source, contains('offeredPrice'));
    expect(source, contains('offeredTime'));
    expect(source, isNot(contains('_buildInfoRow')));

    final localization = File(
      'lib/services/localization_service.dart',
    ).readAsStringSync();

    expect(localization, contains("'offer_time'"));
  });
}

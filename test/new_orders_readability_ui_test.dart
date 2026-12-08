import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  // The order card (the owner, 2026-12-08): what it is, the way from
  // pick-up to delivery, what was asked for, the goods price, the
  // customer, then the two actions. The parts are shared by every order
  // card (lib/widgets/order_card_parts.dart).
  test('new order cards read from pick-up to delivery', () {
    final source = File(
      'lib/screens/pending_orders_screen.dart',
    ).readAsStringSync();

    expect(source, contains('OrderCardHeader('));
    expect(source, contains('OrderRoute('));
    expect(source, contains('OrderItemsBox('));
    expect(source, contains('GoodsPriceStrip('));
    expect(source, contains('OrderPersonRow.customerOf('));
    expect(source, isNot(contains('_buildInfoRow')));
    expect(source, contains('height: 50'));
  });
}

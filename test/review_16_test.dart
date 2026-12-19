// Review finding 16 (2026-12-04): small app fixes, without a screen.
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/date_format.dart';
import 'package:swifora/services/error_text.dart';
import 'package:swifora/services/order_request_id.dart';

void main() {
  test('an order keeps its request id until its content changes', () {
    final ids = OrderRequestId(random: Random(7));
    final first = ids.forContent('product|bread');
    expect(first, matches(RegExp(r'^[0-9a-f]{32}$')));
    expect(ids.forContent('product|bread'), first);
    final changed = ids.forContent('product|milk');
    expect(changed, isNot(first));
    expect(ids.forContent('product|milk'), changed);
  });

  test('a tracking time from an earlier day shows its date', () {
    // Palestine time (UTC+2 in December), 12-hour, as on the dashboard.
    final now = DateTime.utc(2026, 12, 4, 13, 30);
    expect(
      formatRecentTime(DateTime.utc(2026, 12, 4, 7, 5), now: now),
      '\u200E9:05 AM',
    );
    expect(
      formatRecentTime(DateTime.utc(2026, 12, 3, 20, 40), now: now),
      '03/12/2026 \u200E10:40 PM',
    );
  });

  test('a refused acceptance is told from its code, in the app language', () {
    ErrorText.languageCode = 'ar';
    expect(
      ErrorText.forResponse(409, {
        'conflict': true,
        'code': 'PROVIDER_UNAVAILABLE',
        'message': 'The provider is not receiving orders right now.',
      }),
      'السائق لا يستقبل الطلبات حالياً.',
    );
  });
}

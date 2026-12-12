import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/date_format.dart';
import 'package:swifora/widgets/order_report_parts.dart';

/// Times in the app match the dashboard (the owner, 2026-12-12): Palestine
/// time whatever the phone's time zone, 12-hour with AM/PM.
void main() {
  test('winter: UTC+2, 12-hour with AM and PM', () {
    expect(formatDisplayTime(DateTime.utc(2026, 12, 12, 7, 5)), '‎9:05 AM');
    expect(formatDisplayTime(DateTime.utc(2026, 12, 12, 20, 17)), '‎10:17 PM');
    expect(reportTimeOf(DateTime.utc(2026, 12, 12, 16, 42)), '‎6:42 PM');
  });

  test('summer: UTC+3, as Palestine moves its clock', () {
    expect(formatDisplayTime(DateTime.utc(2026, 7, 1, 9, 0)), '‎12:00 PM');
    expect(
      formatDisplayDateTime(DateTime.utc(2026, 7, 1, 21, 30)),
      '02/07/2026 ‎12:30 AM',
    );
  });

  test('the day is the day in Palestine, not on the phone', () {
    // 22:30 UTC is already the next day in Palestine.
    final late = DateTime.utc(2026, 12, 11, 22, 30);
    expect(formatDisplayDate(late), '12/12/2026');
    expect(formatDisplayTime(late), '‎12:30 AM');
    expect(samePalestineDay(late, DateTime.utc(2026, 12, 12, 9)), isTrue);
    expect(samePalestineDay(late, DateTime.utc(2026, 12, 11, 20)), isFalse);
  });

  test('a moment shows the same whatever zone it was read in', () {
    final moment = DateTime.utc(2026, 12, 12, 10, 0);
    expect(
      formatDisplayDateTime(moment.toLocal()),
      formatDisplayDateTime(moment),
    );
    expect(formatDisplayDateTime(moment), '12/12/2026 ‎12:00 PM');
  });
}

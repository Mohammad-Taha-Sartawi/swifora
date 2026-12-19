/// Dates and times in the app, the same as the dashboard shows them (the
/// owner, 2026-12-12): Palestine time whatever the phone's clock or time
/// zone, DD/MM/YYYY, and 12-hour time with AM/PM ("10:17 PM"). Western
/// digits, read left-to-right inside Arabic text.
library;

import 'package:timezone/data/latest_10y.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;

/// The dashboard's zone (public/js/main.js, PALESTINE_TIME_ZONE).
const palestineTimeZone = 'Asia/Hebron';

tz.Location? _palestine;

tz.Location get _zone {
  final known = _palestine;
  if (known != null) return known;
  tz_data.initializeTimeZones();
  return _palestine = tz.getLocation(palestineTimeZone);
}

/// [value]'s wall clock in Palestine, as a plain date and time (its fields
/// are what a clock in Palestine showed at that moment).
DateTime palestineClock(DateTime value) {
  final t = tz.TZDateTime.from(value, _zone);
  return DateTime(t.year, t.month, t.day, t.hour, t.minute, t.second);
}

/// The clock in Palestine now.
DateTime palestineNow() => palestineClock(DateTime.now());

String _two(int value) => value.toString().padLeft(2, '0');

String _day(DateTime clock) =>
    '${_two(clock.day)}/${_two(clock.month)}/${clock.year}';

String _time(DateTime clock) {
  final hour = clock.hour % 12 == 0 ? 12 : clock.hour % 12;
  // The left-to-right mark keeps "10:17 PM" in this order inside Arabic
  // text, as on the dashboard.
  return '‎$hour:${_two(clock.minute)} ${clock.hour < 12 ? 'AM' : 'PM'}';
}

/// `16/11/2026`, the day in Palestine.
String formatDisplayDate(DateTime value) => _day(palestineClock(value));

/// `10:17 PM`, the time in Palestine.
String formatDisplayTime(DateTime value) => _time(palestineClock(value));

/// `9:00 AM` for a time of day on a clock in Palestine (a store's working
/// hours), written as [formatDisplayTime] writes times.
String formatClockTime(int hour, int minute) =>
    _time(DateTime(2000, 1, 1, hour, minute));

/// `16/11/2026 8:04 AM`, in Palestine.
String formatDisplayDateTime(DateTime value) {
  final clock = palestineClock(value);
  return '${_day(clock)} ${_time(clock)}';
}

/// Whether [a] and [b] fall on the same day in Palestine.
bool samePalestineDay(DateTime a, DateTime b) {
  final x = palestineClock(a);
  final y = palestineClock(b);
  return x.year == y.year && x.month == y.month && x.day == y.day;
}

/// `8:04 AM` for a time today, `15/11/2026 8:04 AM` for an earlier day (a
/// time alone would pass yesterday's location for today's); Palestine time.
String formatRecentTime(DateTime value, {DateTime? now}) =>
    samePalestineDay(value, now ?? DateTime.now())
    ? formatDisplayTime(value)
    : formatDisplayDateTime(value);

/// Formats a date coming from the server: an ISO timestamp or a plain
/// `YYYY-MM-DD` day. Anything else is returned unchanged.
String formatServerDate(Object? raw, {bool withTime = false}) {
  final text = raw?.toString().trim() ?? '';
  if (text.isEmpty) return '';
  final day = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch(text);
  if (day != null) {
    return '${day.group(3)}/${day.group(2)}/${day.group(1)}';
  }
  final parsed = DateTime.tryParse(text);
  if (parsed == null) return text;
  return withTime ? formatDisplayDateTime(parsed) : formatDisplayDate(parsed);
}

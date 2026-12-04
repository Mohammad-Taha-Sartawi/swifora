/// Dates are shown as numbers in the app: DD/MM/YYYY, plus HH:mm when the
/// time matters (same format as the dashboard). Western digits, read
/// left-to-right inside Arabic text.
library;

String _two(int value) => value.toString().padLeft(2, '0');

/// `16/11/2026`, in the device's local time.
String formatDisplayDate(DateTime value) {
  final local = value.toLocal();
  return '${_two(local.day)}/${_two(local.month)}/${local.year}';
}

/// `16/11/2026 08:04`, in the device's local time.
String formatDisplayDateTime(DateTime value) {
  final local = value.toLocal();
  return '${formatDisplayDate(local)} ${_two(local.hour)}:${_two(local.minute)}';
}

/// `08:04` for a time today, `15/11/2026 08:04` for an earlier day (a time
/// alone would pass yesterday's location for today's), local time.
String formatRecentTime(DateTime value, {DateTime? now}) {
  final local = value.toLocal();
  final today = (now ?? DateTime.now()).toLocal();
  final sameDay =
      local.year == today.year &&
      local.month == today.month &&
      local.day == today.day;
  return sameDay
      ? '${_two(local.hour)}:${_two(local.minute)}'
      : formatDisplayDateTime(local);
}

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

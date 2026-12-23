/// Money as the whole app shows it (the owner, 2026-12-23): always with its
/// agorot and the sign «₪» after it, in Arabic and in English: 12.50 ₪.
/// Every amount goes through here; none is rounded to a whole number.
library;

int _agorot(num value) => value.isFinite ? (value * 100).round() : 0;

/// "12.50", for a sentence that has its own «₪».
String moneyNumber(num value) {
  final agorot = _agorot(value);
  final whole = agorot.abs() ~/ 100;
  final rest = (agorot.abs() % 100).toString().padLeft(2, '0');
  return '${agorot < 0 ? '-' : ''}$whole.$rest';
}

/// "12.50 ₪".
String moneyText(num value) => '${moneyNumber(value)} ₪';

/// An amount as the server sent it (a number, or one written as text); 0
/// when it is not one.
double moneyOf(Object? raw) => switch (raw) {
  final num value => value.toDouble(),
  final String text => double.tryParse(text.trim()) ?? 0,
  _ => 0,
};

/// "16", "7.5": a percent, or a number put in a box to be typed over. Not
/// for an amount that is shown.
String plainNumber(num value) {
  final text = moneyNumber(value);
  if (text.endsWith('.00')) return text.substring(0, text.length - 3);
  return text.endsWith('0') ? text.substring(0, text.length - 1) : text;
}

/// What is handed over now for [owed] (the owner, 2026-12-23): the whole
/// shekels; the agorot stay owed for next time. 0 under one shekel: nothing
/// is asked for. A newer server says it itself ([fromServer]).
double payableNow(num owed, [Object? fromServer]) => fromServer is num
    ? fromServer.toDouble()
    : owed <= 0
    ? 0
    : (_agorot(owed) ~/ 100).toDouble();

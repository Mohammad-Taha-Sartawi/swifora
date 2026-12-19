/// Items sold by the kilo (the owner, 2026-12-18): the customer picks a
/// ready weight (ربع، نص، كيلو، 2 كيلو) or steps a quarter at a time, and
/// the price is worked out. The server's limits: src/services/storeCart.js.
library;

/// A quarter of a kilo: the smallest weight and the step.
const storeWeightStep = 0.25;

/// The most kilos on one line.
const storeMaxWeight = 50.0;

/// The ready weights on an item's page.
const storeWeightChoices = [0.25, 0.5, 1.0, 2.0];

/// The weight a new line starts on: half a kilo.
const storeWeightStart = 0.5;

/// [value] on the quarter grid, between a quarter and the most.
double storeWeightFit(double value) {
  final quarters = (value / storeWeightStep).round();
  return (quarters * storeWeightStep).clamp(storeWeightStep, storeMaxWeight);
}

/// "1.5", "2", "0.25": a number without needless zeros.
String storeQuantityNumber(double value) {
  if (value == value.roundToDouble()) return value.toInt().toString();
  final text = value.toStringAsFixed(2);
  return text.endsWith('0') ? text.substring(0, text.length - 1) : text;
}

/// «ربع كيلو», «نص كيلو», «كيلو», «1.5 كيلو» (or "0.5 kg").
String storeWeightText(double kilos, bool arabic) {
  if (!arabic) return '${storeQuantityNumber(kilos)} kg';
  return switch (kilos) {
    0.25 => 'ربع كيلو',
    0.5 => 'نص كيلو',
    0.75 => 'ثلاث أرباع كيلو',
    1.0 => 'كيلو',
    _ => '${storeQuantityNumber(kilos)} كيلو',
  };
}

/// A line's amount: its weight, or "2×" for pieces.
String storeAmountText(double quantity, bool byWeight, bool arabic) => byWeight
    ? storeWeightText(quantity, arabic)
    : '${storeQuantityNumber(quantity)}×';

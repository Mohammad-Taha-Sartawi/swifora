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

/// «بمبلغ» (the owner, 2026-12-19): an item sold by weight ordered for an
/// amount («بدي بـ20»): from 5 ₪, 5 ₪ a step; the store weighs that much.
const storeMinAmount = 5.0;
const storeAmountStep = 5.0;

/// The ready amounts on an item's page.
const storeAmountChoices = [10.0, 20.0, 30.0, 50.0];

/// The most an amount may be for a kilo price of [unitPrice]: 50 kilos.
double storeMaxAmount(double unitPrice) =>
    unitPrice > 0 ? (unitPrice * storeMaxWeight).floorToDouble() : 0;

/// How many kilos [amount] buys at [unitPrice], to the gram (as the server
/// works it out).
double storeAmountKilos(double amount, double unitPrice) =>
    unitPrice > 0 ? (amount / unitPrice * 1000).roundToDouble() / 1000 : 0;

/// «286 غرام», «1.43 كيلو» (or "286 g", "1.43 kg").
String storeGramsText(double kilos, bool arabic) {
  if (kilos < 1) {
    final grams = (kilos * 1000).round();
    return arabic ? '$grams غرام' : '$grams g';
  }
  final rounded = (kilos * 100).roundToDouble() / 100;
  return arabic
      ? '${storeQuantityNumber(rounded)} كيلو'
      : '${storeQuantityNumber(rounded)} kg';
}

/// «بـ20 ₪» (or "₪20"): a weight ordered for an amount.
String storeByAmountText(double amount, bool arabic) =>
    arabic ? 'بـ${storeQuantityNumber(amount)} ₪' : '₪${storeQuantityNumber(amount)}';

/// A line's amount: its weight, «بـ20 ₪» for a weight ordered by
/// [amount], or "2×" for pieces.
String storeAmountText(
  double quantity,
  bool byWeight,
  bool arabic, {
  double? amount,
}) => !byWeight
    ? '${storeQuantityNumber(quantity)}×'
    : amount != null
    ? storeByAmountText(amount, arabic)
    : storeWeightText(quantity, arabic);

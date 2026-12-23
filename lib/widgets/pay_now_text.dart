import 'package:flutter/widgets.dart';

import '../services/localization_service.dart';
import '../services/money.dart';

/// What the platform asks for now out of [owed] (the owner, 2026-12-23):
/// "Pay 48.00 ₪ now, the other 0.84 ₪ stays for next time", or that a rest
/// under one shekel waits. Null when nothing is owed, or it is whole already.
String? payNowText(BuildContext context, double owed, {double? payable}) {
  if (moneyNumber(owed) == '0.00' || owed < 0) return null;
  final now = payable ?? payableNow(owed);
  if (now < 1) return AppLocalization.get(context, 'pay_under_one_shekel');
  final rest = owed - now;
  if (rest <= 0 || moneyNumber(rest) == '0.00') return null;
  return AppLocalization.get(context, 'pay_whole_shekels')
      .replaceAll('{amount}', moneyNumber(now))
      .replaceAll('{rest}', moneyNumber(rest));
}

/// [payNowText] as a line under the amount owed; nothing when there is
/// nothing to say.
class PayNowLine extends StatelessWidget {
  final double owed;
  final double? payable;
  final Color color;

  const PayNowLine({
    super.key,
    required this.owed,
    required this.color,
    this.payable,
  });

  @override
  Widget build(BuildContext context) {
    final text = payNowText(context, owed, payable: payable);
    if (text == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: 4),
      child: Text(
        text,
        key: const Key('payNowLine'),
        style: TextStyle(
          color: color,
          fontSize: 14,
          height: 1.4,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

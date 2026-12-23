import 'package:flutter/material.dart';
import '../services/insurance_service.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import 'ui/app_tone.dart';

/// Before a new order, for a customer with an insurance debt (the owner,
/// 2026-12-13): what they owe and why, and the part they agree to pay with
/// this order (at least 2 shekels, or all of a smaller debt; the driver
/// collects it for the platform).
///
/// Shown when the server refuses the order for it (InsuranceDebtRequired);
/// the order is then sent again with the part. Returns the agreed part, or
/// null when the customer did not agree (the order is not sent).
///
/// [pickup]: a store order the customer collects at the store («استلام من
/// المحل»): there is no driver, the part is paid to the store with the goods.
Future<double?> showInsuranceDebtDialog(
  BuildContext context,
  InsuranceWallet wallet, {
  bool pickup = false,
}) => showDialog<double>(
  context: context,
  builder: (_) => InsuranceDebtDialog(wallet: wallet, pickup: pickup),
);

class InsuranceDebtDialog extends StatefulWidget {
  const InsuranceDebtDialog({
    super.key,
    required this.wallet,
    this.pickup = false,
  });

  final InsuranceWallet wallet;

  /// Paid to the store, not to a driver (see [showInsuranceDebtDialog]).
  final bool pickup;

  @override
  State<InsuranceDebtDialog> createState() => _InsuranceDebtDialogState();
}

class _InsuranceDebtDialogState extends State<InsuranceDebtDialog> {
  late final TextEditingController _amount = TextEditingController(
    text: plainNumber(widget.wallet.minPayment),
  );
  String? _error;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  void _agree() {
    final text = _amount.text.trim().replaceAll('٫', '.').replaceAll(',', '.');
    final value = double.tryParse(text);
    final wallet = widget.wallet;
    final cents = value == null ? -1 : (value * 100).round();
    if (cents < (wallet.minPayment * 100).round() ||
        cents > (wallet.toPay * 100).round()) {
      setState(() {
        _error = AppLocalization.get(context, 'insurance_debt_amount_error')
            .replaceFirst('%s', moneyNumber(wallet.minPayment))
            .replaceFirst('%s', moneyNumber(wallet.toPay));
      });
      return;
    }
    Navigator.pop(context, cents / 100);
  }

  @override
  Widget build(BuildContext context) {
    final wallet = widget.wallet;
    final scheme = Theme.of(context).colorScheme;
    final danger = appToneStyle(context, AppTone.danger);
    return AlertDialog(
      key: const Key('insuranceDebtDialog'),
      title: Text(AppLocalization.get(context, 'insurance_debt_title')),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              AppLocalization.get(
                context,
                'insurance_debt_message',
              ).replaceFirst('%s', moneyNumber(wallet.toPay)),
              style: TextStyle(
                color: danger.foreground,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 8),
            for (final debt in wallet.debts)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Text(
                  '• ${debt.description.isEmpty ? '#${debt.orderId.length > 8 ? debt.orderId.substring(debt.orderId.length - 8) : debt.orderId}' : debt.description}'
                  '${debt.reason.isEmpty ? '' : ' — ${debt.reason}'}'
                  ' (${moneyText(debt.left)})',
                  style: TextStyle(
                    color: scheme.onSurfaceVariant,
                    fontSize: 13,
                  ),
                ),
              ),
            const SizedBox(height: 8),
            Text(
              AppLocalization.get(
                context,
                widget.pickup ? 'store_pickup_debt_how' : 'insurance_debt_how',
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const Key('insuranceDebtAmount'),
              controller: _amount,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(
                labelText: AppLocalization.get(
                  context,
                  'insurance_debt_amount',
                ).replaceFirst('%s', moneyNumber(wallet.minPayment)),
                suffixText: '₪',
                errorText: _error,
                border: const OutlineInputBorder(),
              ),
              onSubmitted: (_) => _agree(),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(AppLocalization.get(context, 'cancel')),
        ),
        FilledButton(
          key: const Key('insuranceDebtAgree'),
          onPressed: _agree,
          child: Text(AppLocalization.get(context, 'insurance_debt_agree')),
        ),
      ],
    );
  }
}

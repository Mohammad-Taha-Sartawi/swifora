import 'package:flutter/material.dart';

import '../models/provider_stats.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/theme_service.dart';
import 'pay_now_text.dart';
import 'ui/app_tone.dart';

/// Day/month/year and 12-hour time in Palestine, as every time in the app.
String formatBillingDeadline(DateTime value) => formatDisplayDateTime(value);

/// The notice for a driver who must pay now, or null when nothing is due.
({String title, String message})? commissionBillingNotice(
  BuildContext context,
  CommissionBilling billing,
  double dueAmount,
) {
  if (!billing.asksToPay(dueAmount)) return null;
  final whole = payNowText(context, dueAmount, payable: billing.payable);
  String message(String text) => whole == null ? text : '$text $whole';
  if (billing.isFrozen) {
    return (
      title: AppLocalization.get(context, 'commission_frozen_title'),
      message: message(
        AppLocalization.get(
          context,
          'commission_frozen_message',
        ).replaceAll('{amount}', moneyNumber(dueAmount)),
      ),
    );
  }
  if (billing.isInGrace) {
    final deadline = billing.graceEndsAt;
    return (
      title: AppLocalization.get(context, 'commission_grace_title'),
      message: message(
        AppLocalization.get(context, 'commission_grace_message')
            .replaceAll('{amount}', moneyNumber(dueAmount))
            .replaceAll('{days}', billing.graceDays.toString())
            .replaceAll(
              '{deadline}',
              deadline == null ? '—' : formatBillingDeadline(deadline),
            ),
      ),
    );
  }
  return null;
}

/// A banner on the driver's home while a payment is due (grace period) or
/// the service is frozen. Shown whatever the commission-card setting is.
class CommissionBillingBanner extends StatelessWidget {
  final CommissionBilling billing;
  final double dueAmount;
  final VoidCallback onPay;

  const CommissionBillingBanner({
    super.key,
    required this.billing,
    required this.dueAmount,
    required this.onPay,
  });

  @override
  Widget build(BuildContext context) {
    final notice = commissionBillingNotice(context, billing, dueAmount);
    if (notice == null) return const SizedBox.shrink();

    final theme = Theme.of(context);
    final tone = appToneStyle(
      context,
      billing.isFrozen ? AppTone.danger : AppTone.warning,
    );

    return Semantics(
      container: true,
      liveRegion: true,
      child: Material(
        key: const Key('commissionBillingBanner'),
        color: tone.background,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
          side: BorderSide(color: tone.border),
        ),
        child: Padding(
          padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(
                    billing.isFrozen
                        ? Icons.lock_clock_outlined
                        : Icons.schedule_outlined,
                    color: tone.foreground,
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Text(
                      notice.title,
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: tone.foreground,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                notice.message,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: tone.foreground,
                  height: 1.45,
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              FilledButton.icon(
                key: const Key('commissionBillingPay'),
                onPressed: onPay,
                icon: const Icon(Icons.payments_outlined, size: 20),
                label: Text(
                  AppLocalization.get(
                    context,
                    billing.isFrozen ? 'payment_code_submit' : 'pay_now',
                  ),
                ),
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(vertical: AppSpacing.md),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The pop-up a driver sees when a payment is due or the service is frozen.
/// Returns true when they chose to pay now.
Future<bool> showCommissionBillingNotice(
  BuildContext context,
  CommissionBilling billing,
  double dueAmount,
) async {
  final notice = commissionBillingNotice(context, billing, dueAmount);
  if (notice == null) return false;

  final pay = await showDialog<bool>(
    context: context,
    builder: (dialogContext) {
      final tone = appToneStyle(
        dialogContext,
        billing.isFrozen ? AppTone.danger : AppTone.warning,
      );
      return AlertDialog(
        key: const Key('commissionBillingDialog'),
        icon: Icon(
          billing.isFrozen
              ? Icons.lock_clock_outlined
              : Icons.schedule_outlined,
          color: tone.foreground,
        ),
        title: Text(notice.title),
        content: Text(notice.message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(
              AppLocalization.get(dialogContext, 'commission_pay_later'),
            ),
          ),
          FilledButton(
            key: const Key('commissionBillingDialogPay'),
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(
              AppLocalization.get(
                dialogContext,
                billing.isFrozen ? 'payment_code_submit' : 'pay_now',
              ),
            ),
          ),
        ],
      );
    },
  );
  return pay == true;
}

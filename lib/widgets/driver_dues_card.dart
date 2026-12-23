import 'package:flutter/material.dart';

import '../models/driver_dues.dart';
import '../models/provider_stats.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/theme_service.dart';
import 'brand/swifora_brand.dart';
import 'pay_now_text.dart';
import 'ui/app_tone.dart';

/// An amount taken off: the minus stays before the number in Arabic too.
String minusMoneyText(num value) => '\u2066-${moneyNumber(value)}\u2069 ₪';

/// One line of a sum: what it is, a word about it, and its amount.
class MoneyLine extends StatelessWidget {
  final String label;
  final String? hint;
  final String value;

  /// In the driver's favour.
  final bool good;

  const MoneyLine({
    super.key,
    required this.label,
    required this.value,
    this.hint,
    this.good = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return MergeSemantics(
      child: Padding(
        padding: const EdgeInsetsDirectional.symmetric(vertical: AppSpacing.sm),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  if (hint != null && hint!.isNotEmpty)
                    Text(
                      hint!,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                        height: 1.4,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.md),
            Text(
              value,
              style: theme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w800,
                color: good
                    ? appToneStyle(context, AppTone.success).solid
                    : null,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// [lines] split by thin rules.
List<Widget> ruledLines(BuildContext context, List<Widget> lines) => [
  for (var i = 0; i < lines.length; i++) ...[
    if (i > 0)
      Divider(height: 1, color: Theme.of(context).colorScheme.outlineVariant),
    lines[i],
  ],
];

/// «اللي عليك للمنصة»: every part of what the driver owes on its own line,
/// the insurance beside the commission (the owner, 2026-12-23), then the
/// total and the payment. With an older server, only the total.
class DriverDuesCard extends StatelessWidget {
  final ProviderStats stats;
  final VoidCallback onPay;

  /// «كيف بينحسب؟».
  final VoidCallback onHelp;

  const DriverDuesCard({
    super.key,
    required this.stats,
    required this.onPay,
    required this.onHelp,
  });

  List<Widget> _lines(BuildContext context, DriverDues dues) {
    String t(String key) => AppLocalization.get(context, key);
    String orders(int count) =>
        count > 0 ? t('dues_orders').replaceAll('{n}', '$count') : '';
    final terms = dues.terms;
    final freeUntil = terms.freeUntil;
    return [
      if (!terms.subscription || dues.commission > 0)
        MoneyLine(
          key: const Key('duesCommission'),
          label: t('dues_commission'),
          hint: freeUntil != null
              ? t(
                  'dues_free_until',
                ).replaceAll('{date}', formatDisplayDate(freeUntil))
              : orders(dues.commissionOrders),
          value: freeUntil != null && dues.commission == 0
              ? t('dues_free')
              : moneyText(dues.commission),
          good: freeUntil != null && dues.commission == 0,
        ),
      if (dues.vat > 0)
        MoneyLine(
          key: const Key('duesVat'),
          label: t('dues_vat'),
          hint: t(
            'dues_vat_hint',
          ).replaceAll('{vat}', plainNumber(dues.vatPercent)),
          value: moneyText(dues.vat),
        ),
      if (dues.subscription > 0)
        MoneyLine(
          key: const Key('duesSubscription'),
          label: t('dues_subscription'),
          value: moneyText(dues.subscription),
        ),
      if (dues.insurance > 0)
        MoneyLine(
          key: const Key('duesInsurance'),
          label: t('dues_insurance'),
          hint: [
            orders(dues.insuranceOrders),
            t('dues_insurance_hint'),
          ].where((part) => part.isNotEmpty).join('\n'),
          value: moneyText(dues.insurance),
        ),
      if (dues.charged > 0)
        MoneyLine(
          key: const Key('duesCharged'),
          label: t('dues_charged'),
          value: moneyText(dues.charged),
        ),
      if (dues.other > 0)
        MoneyLine(
          key: const Key('duesOther'),
          label: t('dues_other'),
          hint: t('dues_other_hint'),
          value: moneyText(dues.other),
        ),
      if (dues.compensation > 0)
        MoneyLine(
          key: const Key('duesCompensation'),
          label: t('dues_compensation'),
          hint: t('dues_compensation_hint'),
          value: minusMoneyText(dues.compensation),
          good: true,
        ),
      if (dues.partialPaid > 0)
        MoneyLine(
          key: const Key('duesPartial'),
          label: t('dues_partial'),
          value: minusMoneyText(dues.partialPaid),
          good: true,
        ),
      if (dues.other < 0)
        MoneyLine(
          key: const Key('duesOther'),
          label: t('dues_other_credit'),
          value: minusMoneyText(-dues.other),
          good: true,
        ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final dues = stats.dues;
    final total = stats.totalCommissionDue;
    final billing = stats.commissionBilling;
    final lines = dues == null
        ? [
            MoneyLine(
              label: t('platform_commission'),
              hint: t('commission_due_note'),
              value: '',
            ),
          ]
        : _lines(context, dues);
    return SwiforaCard(
      key: const Key('driverCommissionCard'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            header: true,
            child: Text(
              t('dues_title'),
              style: theme.textTheme.titleLarge?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.xs),
          ...ruledLines(context, lines),
          Divider(height: 1, color: theme.colorScheme.outlineVariant),
          const SizedBox(height: AppSpacing.md),
          MergeSemantics(
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    t('dues_total'),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                // A long total shrinks on a small phone.
                Expanded(
                  flex: 2,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: AlignmentDirectional.centerEnd,
                    child: Text(
                      moneyText(total),
                      key: const Key('duesTotal'),
                      style: theme.textTheme.headlineMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          PayNowLine(
            owed: total,
            payable: billing.payable,
            color: theme.colorScheme.onSurfaceVariant,
          ),
          if (dues != null && dues.credit > 0)
            Padding(
              padding: const EdgeInsetsDirectional.only(top: AppSpacing.xs),
              child: Text(
                t(
                  'dues_credit',
                ).replaceAll('{amount}', moneyNumber(dues.credit)),
                key: const Key('duesCredit'),
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: appToneStyle(context, AppTone.success).solid,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          // Under one shekel waits for next time (the owner, 2026-12-23).
          if (billing.payableOf(total) >= 1 || billing.isFrozen) ...[
            const SizedBox(height: AppSpacing.md),
            FilledButton.icon(
              key: const Key('payCommissionButton'),
              onPressed: onPay,
              icon: const Icon(Icons.payments_outlined, size: 20),
              label: Text(t('pay_now')),
            ),
          ],
          if (dues != null) ...[
            const SizedBox(height: AppSpacing.xs),
            TextButton(
              key: const Key('duesHelpButton'),
              onPressed: onHelp,
              child: Text(t('dues_help')),
            ),
          ],
        ],
      ),
    );
  }
}

import 'package:flutter/material.dart';

import '../models/driver_dues.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/driver_dues_card.dart';

/// «كيف بينحسب؟» (the owner, 2026-12-23): one order worked out from what the
/// customer hands over to what stays with the driver, then the insurance in
/// plain words. The figures are the driver's own terms today.
class DriverDuesHelpScreen extends StatelessWidget {
  final DriverDues dues;

  const DriverDuesHelpScreen({super.key, required this.dues});

  /// The example's price.
  static const double price = 20;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final terms = dues.terms;
    final free = terms.freeUntil != null;
    final fee = terms.insuranceFee;
    final commission = free ? 0.0 : terms.commissionOn(price);
    final insurance = fee > 0 || dues.insurance > 0;

    Widget answer(String key, String question, String text) => Padding(
      key: Key(key),
      padding: const EdgeInsetsDirectional.only(top: AppSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            header: true,
            child: Text(
              question,
              style: theme.textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(text, style: theme.textTheme.bodyMedium?.copyWith(height: 1.6)),
        ],
      ),
    );

    return Scaffold(
      appBar: AppBar(title: Text(t('dues_help'))),
      body: SafeArea(
        top: false,
        child: Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: AppSizes.authMaxWidth),
            child: ListView(
              padding: const EdgeInsets.all(AppSpacing.lg),
              children: [
                Text(
                  t('dues_example').replaceAll('{price}', moneyNumber(price)),
                  style: theme.textTheme.titleSmall,
                ),
                const SizedBox(height: AppSpacing.sm),
                SwiforaCard(
                  color: theme.colorScheme.surfaceContainerHigh,
                  child: Column(
                    children: ruledLines(context, [
                      MoneyLine(
                        key: const Key('exampleCollect'),
                        label: t('dues_example_collect'),
                        value: moneyText(price + fee),
                      ),
                      if (fee > 0)
                        MoneyLine(
                          key: const Key('exampleInsurance'),
                          label: t('dues_example_insurance'),
                          value: minusMoneyText(fee),
                        ),
                      MoneyLine(
                        key: const Key('exampleCommission'),
                        label: t(
                          terms.vatPercent > 0
                              ? 'dues_example_commission_vat'
                              : 'dues_example_commission',
                        ),
                        value: commission > 0
                            ? minusMoneyText(commission)
                            : terms.subscription
                            ? moneyText(0)
                            : t('dues_free'),
                        good: commission == 0,
                      ),
                      MoneyLine(
                        key: const Key('exampleLeft'),
                        label: t('dues_example_left'),
                        value: moneyText(price - commission),
                        good: true,
                      ),
                    ]),
                  ),
                ),
                if (terms.subscription)
                  answer(
                    'helpSubscription',
                    t('dues_subscription'),
                    t('dues_help_subscription').replaceAll(
                      '{amount}',
                      moneyNumber(terms.subscriptionAmount),
                    ),
                  ),
                if (insurance) ...[
                  answer(
                    'helpInsurance',
                    t('dues_help_insurance_q'),
                    t(
                      'dues_help_insurance_a',
                    ).replaceAll('{fee}', moneyNumber(fee > 0 ? fee : 1)),
                  ),
                  answer(
                    'helpBenefit',
                    t('dues_help_benefit_q'),
                    t('dues_help_benefit_a'),
                  ),
                ],
                if (free)
                  answer(
                    'helpFree',
                    t('dues_help_free_q'),
                    [
                      t('dues_help_free_a').replaceAll(
                        '{date}',
                        formatDisplayDate(terms.freeUntil!),
                      ),
                      if (insurance) t('dues_help_free_insurance'),
                    ].join(' '),
                  ),
                answer(
                  'helpAgorot',
                  t('dues_help_agorot_q'),
                  t('dues_help_agorot_a'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

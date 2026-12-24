import 'package:flutter/material.dart';

import '../services/date_format.dart';
import '../services/insurance_service.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';

/// The insurance wallet (the owner, 2026-12-13). A customer: their credit,
/// what they owe and why, and the shekels waiting for a delivery. A driver or
/// a store: the insurance they collected for the platform, what was paid
/// back to them for customers who did not take their orders, and what was
/// charged to them for a customer. Every line below.
class InsuranceWalletScreen extends StatefulWidget {
  final String token;

  /// The customer's view; a driver's or store's otherwise.
  final bool customer;
  final InsuranceService? service;

  const InsuranceWalletScreen({
    super.key,
    required this.token,
    this.customer = true,
    this.service,
  });

  @override
  State<InsuranceWalletScreen> createState() => _InsuranceWalletScreenState();
}

class _InsuranceWalletScreenState extends State<InsuranceWalletScreen> {
  late final InsuranceService _service = widget.service ?? InsuranceService();
  InsuranceWallet? _wallet;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final wallet = await _service.mine(widget.token);
      if (mounted) setState(() => _wallet = wallet);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  Widget _figure(String key, String label, double value, AppTone tone) {
    final style = appToneStyle(context, tone);
    return Expanded(
      child: Container(
        key: Key(key),
        padding: const EdgeInsets.all(AppSpacing.md),
        decoration: BoxDecoration(
          color: style.background,
          borderRadius: BorderRadius.circular(AppRadius.md),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: TextStyle(color: style.foreground, fontSize: 12),
            ),
            const SizedBox(height: 4),
            Text(
              moneyText(value),
              style: TextStyle(
                color: style.foreground,
                fontSize: 18,
                fontWeight: FontWeight.bold,
              ),
            ),
          ],
        ),
      ),
    );
  }

  List<Widget> _figures(InsuranceWallet wallet) {
    String t(String key) => AppLocalization.get(context, key);
    final row = widget.customer
        ? [
            _figure(
              'insuranceCredit',
              t('insurance_credit'),
              wallet.credit,
              AppTone.success,
            ),
            const SizedBox(width: AppSpacing.sm),
            _figure(
              'insuranceDebt',
              t('insurance_debt'),
              wallet.debt,
              wallet.debt > 0 ? AppTone.danger : AppTone.neutral,
            ),
            const SizedBox(width: AppSpacing.sm),
            _figure(
              'insurancePending',
              t('insurance_pending'),
              wallet.pending,
              AppTone.neutral,
            ),
          ]
        : [
            _figure(
              'insuranceCollected',
              t('insurance_collected'),
              wallet.collected,
              AppTone.neutral,
            ),
            const SizedBox(width: AppSpacing.sm),
            _figure(
              'insuranceCompensation',
              t('insurance_compensation'),
              wallet.compensation,
              AppTone.success,
            ),
            const SizedBox(width: AppSpacing.sm),
            _figure(
              'insuranceCharged',
              t('insurance_charged'),
              wallet.charged,
              wallet.charged > 0 ? AppTone.danger : AppTone.neutral,
            ),
          ];
    return [Row(crossAxisAlignment: CrossAxisAlignment.start, children: row)];
  }

  Widget _line(InsuranceLine line) {
    final scheme = Theme.of(context).colorScheme;
    final tone = appToneStyle(
      context,
      line.state == 'voided'
          ? AppTone.neutral
          : (line.amount < 0 ? AppTone.danger : AppTone.success),
    );
    final state = line.state == 'pending'
        ? ' (${AppLocalization.get(context, 'insurance_line_pending')})'
        : line.state == 'voided'
        ? ' (${AppLocalization.get(context, 'insurance_line_voided')})'
        : '';
    return ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text('${line.label}$state'),
      subtitle: Text(
        [
          if (line.at != null) formatDisplayDateTime(line.at!),
          if (line.note.isNotEmpty) line.note,
        ].join(' · '),
        style: TextStyle(color: scheme.onSurfaceVariant, fontSize: 12),
      ),
      trailing: Text(
        moneyText(line.amount),
        textDirection: TextDirection.ltr,
        style: TextStyle(
          color: tone.foreground,
          fontWeight: FontWeight.bold,
          decoration: line.state == 'voided'
              ? TextDecoration.lineThrough
              : null,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final wallet = _wallet;
    String t(String key) => AppLocalization.get(context, key);
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(t('insurance_wallet_title'))),
      body: wallet == null
          ? (_failed
                ? AppErrorState(
                    message: t('insurance_load_failed'),
                    onRetry: _load,
                  )
                : const AppLoadingState())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.all(AppSpacing.lg),
                children: [
                  Text(
                    t(
                      widget.customer && wallet.exempt
                          ? 'insurance_exempt_note'
                          : widget.customer
                          ? 'insurance_about_customer'
                          : 'insurance_about_partner',
                    ).replaceFirst('%s', moneyNumber(wallet.fee)),
                    style: TextStyle(
                      color: scheme.onSurfaceVariant,
                      height: 1.4,
                    ),
                  ),
                  if (!wallet.enabled) ...[
                    const SizedBox(height: AppSpacing.sm),
                    Text(
                      t('insurance_off_note'),
                      key: const Key('insuranceOff'),
                    ),
                  ],
                  const SizedBox(height: AppSpacing.md),
                  ..._figures(wallet),
                  if (widget.customer && wallet.debts.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.lg),
                    Text(
                      t('insurance_debts_title'),
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                    for (final debt in wallet.debts)
                      Padding(
                        padding: const EdgeInsets.only(top: AppSpacing.sm),
                        child: Text(
                          '• ${debt.description.isEmpty ? debt.orderId : debt.description}'
                          '${debt.reason.isEmpty ? '' : ' — ${debt.reason}'}: '
                          '${t('insurance_debt_left').replaceFirst('%s', moneyNumber(debt.left))}',
                        ),
                      ),
                    const SizedBox(height: AppSpacing.sm),
                    Text(
                      t('insurance_debt_how'),
                      style: TextStyle(
                        color: scheme.onSurfaceVariant,
                        fontSize: 13,
                      ),
                    ),
                  ],
                  const SizedBox(height: AppSpacing.lg),
                  Text(
                    t('insurance_lines_title'),
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  if (wallet.lines.isEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: AppSpacing.sm),
                      child: Text(
                        t('insurance_no_lines'),
                        style: TextStyle(color: scheme.onSurfaceVariant),
                      ),
                    )
                  else
                    ...wallet.lines.map(_line),
                ],
              ),
            ),
    );
  }
}

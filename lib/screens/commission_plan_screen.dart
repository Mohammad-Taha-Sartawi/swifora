import 'package:flutter/material.dart';

import '../services/commission_plan_service.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/theme_service.dart';
import '../widgets/commission_plan_picker.dart';
import '../widgets/pay_now_text.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import 'commission_payment_screen.dart';
import 'store_billing_screen.dart';

/// The driver's or the store's commission plan (the owner, 2026-12-09):
/// per order with VAT, or the monthly subscription. It changes only when
/// nothing is owed; otherwise a popup says so, with a button to the
/// payment screen. Leaving the subscription waits for the end of its cycle.
class CommissionPlanScreen extends StatefulWidget {
  final String token;

  /// A store's plan; a driver's otherwise.
  final bool store;
  final CommissionPlanApi? api;

  /// Opens the payment screen (tests replace it).
  final void Function(BuildContext context, double owed)? openPayment;

  const CommissionPlanScreen({
    super.key,
    required this.token,
    this.store = false,
    this.api,
    this.openPayment,
  });

  @override
  State<CommissionPlanScreen> createState() => _CommissionPlanScreenState();
}

class _CommissionPlanScreenState extends State<CommissionPlanScreen> {
  late final CommissionPlanApi _api = widget.api ?? CommissionPlanService();
  CommissionPlanState? _state;
  bool _failed = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final state = await _api.current(widget.token, store: widget.store);
      if (mounted) setState(() => _state = state);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  void _openPayment(double owed) {
    final open = widget.openPayment;
    if (open != null) return open(context, owed);
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => widget.store
            ? StoreBillingScreen(token: widget.token)
            : CommissionPaymentScreen(dueAmount: owed, token: widget.token),
      ),
    );
  }

  Future<void> _showDues(double owed) async {
    final pay = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        key: const Key('commissionPlanDuesDialog'),
        icon: const Icon(Icons.account_balance_wallet_outlined),
        title: Text(
          AppLocalization.get(dialogContext, 'commission_plan_dues_title'),
        ),
        content: Text(
          [
            AppLocalization.get(
              dialogContext,
              'commission_plan_dues_body',
            ).replaceAll('{amount}', moneyNumber(owed)),
            ?payNowText(dialogContext, owed),
          ].join(' '),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(AppLocalization.get(dialogContext, 'cancel')),
          ),
          FilledButton.icon(
            key: const Key('commissionPlanPayDues'),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            icon: const Icon(Icons.payments_outlined),
            label: Text(
              AppLocalization.get(dialogContext, 'commission_plan_pay_dues'),
            ),
          ),
        ],
      ),
    );
    if (pay == true && mounted) _openPayment(owed);
  }

  Future<void> _choose(String plan) async {
    final state = _state;
    if (state == null || _saving) return;
    final staying = plan == state.plan;
    if (staying && state.pendingPlan == null) return;
    if (!state.canChange) return _showDues(state.owed);

    if (!staying) {
      final message = plan == CommissionPlans.subscription
          ? AppLocalization.get(context, 'commission_plan_confirm_subscription')
                .replaceAll(
                  '{amount}',
                  moneyNumber(state.settings.subscriptionAmount),
                )
                .replaceAll('{days}', '${state.settings.cycleDays}')
          : AppLocalization.get(context, 'commission_plan_confirm_per_order');
      final ok = await showAppConfirmDialog(
        context,
        title: AppLocalization.get(context, 'commission_plan_confirm_title'),
        message: message,
        confirmLabel: AppLocalization.get(context, 'confirm'),
      );
      if (!ok || !mounted) return;
    }

    setState(() => _saving = true);
    try {
      final next = await _api.change(widget.token, plan, store: widget.store);
      if (!mounted) return;
      setState(() => _state = next);
      AppFeedback.success(
        context,
        next.pendingPlan != null
            ? AppLocalization.get(context, 'commission_plan_scheduled')
            : AppLocalization.get(context, 'commission_plan_changed'),
      );
    } on CommissionPlanException catch (error) {
      if (!mounted) return;
      if (error.duesOwed) {
        // The waiting bar stops before the popup.
        setState(() => _saving = false);
        await _showDues(error.amount);
      } else {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'commission_plan_change_failed'),
        );
      }
    } catch (_) {
      if (mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'commission_plan_change_failed'),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = _state;
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'commission_plan_title')),
      ),
      body: state == null
          ? (_failed
                ? AppErrorState(
                    message: AppLocalization.get(
                      context,
                      'commission_plan_load_failed',
                    ),
                    onRetry: _load,
                  )
                : const AppLoadingState())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.all(AppSpacing.lg),
                children: [
                  Text(
                    AppLocalization.get(
                      context,
                      'commission_plan_account_hint',
                    ),
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                      height: 1.4,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  for (final plan in const [
                    CommissionPlans.perOrder,
                    CommissionPlans.subscription,
                  ]) ...[
                    CommissionPlanCard(
                      key: Key('commissionPlanCard:$plan'),
                      plan: plan,
                      plans: state.settings,
                      selected: state.plan == plan,
                      onTap: _saving ? null : () => _choose(plan),
                      footer: _footer(context, state, plan),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                  ],
                  if (_saving) const LinearProgressIndicator(),
                ],
              ),
            ),
    );
  }

  Widget? _footer(
    BuildContext context,
    CommissionPlanState state,
    String plan,
  ) {
    final scheme = Theme.of(context).colorScheme;
    Widget chip(String text, {Key? key}) => Align(
      alignment: AlignmentDirectional.centerStart,
      child: Container(
        key: key,
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.sm,
          vertical: AppSpacing.xxs,
        ),
        decoration: BoxDecoration(
          color: scheme.secondaryContainer,
          borderRadius: BorderRadius.circular(AppRadius.pill),
        ),
        child: Text(
          text,
          style: TextStyle(color: scheme.onSecondaryContainer, fontSize: 12),
        ),
      ),
    );
    if (state.pendingPlan == plan) {
      final from = state.pendingFrom ?? state.cycleEndsAt;
      return chip(
        AppLocalization.get(
          context,
          'commission_plan_pending',
        ).replaceAll('{date}', from == null ? '' : formatDisplayDate(from)),
        key: const Key('commissionPlanPending'),
      );
    }
    if (state.plan == plan) {
      return chip(
        AppLocalization.get(context, 'commission_plan_current'),
        key: const Key('commissionPlanCurrent'),
      );
    }
    return null;
  }
}

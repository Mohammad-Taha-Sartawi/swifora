import 'package:flutter/material.dart';

import '../services/commission_plan_service.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/theme_service.dart';

/// The plan's name.
String commissionPlanTitle(BuildContext context, String plan) =>
    plan == CommissionPlans.subscription
    ? AppLocalization.get(context, 'commission_plan_subscription')
    : AppLocalization.get(context, 'commission_plan_per_order');

/// What the plan costs, with its VAT.
String commissionPlanDetails(
  BuildContext context,
  CommissionPlans plans,
  String plan,
) {
  if (plan == CommissionPlans.subscription) {
    return AppLocalization.get(context, 'commission_plan_subscription_details')
        .replaceAll('{amount}', moneyNumber(plans.subscriptionAmount))
        .replaceAll('{days}', '${plans.cycleDays}');
  }
  final text = plans.perOrderType == 'percent'
      ? AppLocalization.get(context, 'commission_plan_per_order_percent')
      : AppLocalization.get(context, 'commission_plan_per_order_fixed');
  return text
      .replaceAll(
        '{amount}',
        plans.perOrderType == 'percent'
            ? plainNumber(plans.perOrderValue)
            : moneyNumber(plans.perOrderValue),
      )
      .replaceAll('{vat}', plainNumber(plans.vatPercent));
}

/// One plan as a selectable card (sign-up and the account's plan page).
class CommissionPlanCard extends StatelessWidget {
  final String plan;
  final CommissionPlans plans;
  final bool selected;
  final VoidCallback? onTap;

  /// Under the details: "your plan now", a waiting move...
  final Widget? footer;

  const CommissionPlanCard({
    super.key,
    required this.plan,
    required this.plans,
    required this.selected,
    this.onTap,
    this.footer,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final title = commissionPlanTitle(context, plan);
    final details = commissionPlanDetails(context, plans, plan);
    return Semantics(
      selected: selected,
      button: onTap != null,
      label: '$title. $details',
      excludeSemantics: true,
      child: Material(
        color: selected
            ? scheme.primaryContainer.withValues(alpha: 0.55)
            : scheme.surfaceContainerLow,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          side: BorderSide(
            color: selected ? scheme.primary : scheme.outlineVariant,
            width: selected ? 2 : 1,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.md),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  plan == CommissionPlans.subscription
                      ? Icons.calendar_month_rounded
                      : Icons.receipt_long_rounded,
                  color: selected ? scheme.primary : scheme.onSurfaceVariant,
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      const SizedBox(height: AppSpacing.xs),
                      Text(
                        details,
                        style: Theme.of(context).textTheme.bodyMedium,
                      ),
                      if (footer != null) ...[
                        const SizedBox(height: AppSpacing.sm),
                        footer!,
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: AppSpacing.xs),
                Icon(
                  selected
                      ? Icons.radio_button_checked
                      : Icons.radio_button_unchecked,
                  color: selected ? scheme.primary : scheme.outline,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The two plans at sign-up: one must be picked. Loads the values set in
/// the dashboard (the defaults show until they come).
class CommissionPlanPicker extends StatefulWidget {
  final String? value;
  final ValueChanged<String> onChanged;
  final CommissionPlanApi? api;

  /// Off where the screen already names the step («خطة العمولة»).
  final bool showTitle;

  const CommissionPlanPicker({
    super.key,
    required this.value,
    required this.onChanged,
    this.api,
    this.showTitle = true,
  });

  @override
  State<CommissionPlanPicker> createState() => _CommissionPlanPickerState();
}

class _CommissionPlanPickerState extends State<CommissionPlanPicker> {
  CommissionPlans _plans = const CommissionPlans();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final plans = await (widget.api ?? CommissionPlanService()).plans();
      if (mounted) setState(() => _plans = plans);
    } catch (_) {
      // The defaults stay; the server applies its own values anyway.
    }
  }

  @override
  Widget build(BuildContext context) {
    return FormField<String>(
      initialValue: widget.value,
      validator: (_) => widget.value == null
          ? AppLocalization.get(context, 'commission_plan_required')
          : null,
      builder: (field) {
        final scheme = Theme.of(context).colorScheme;
        return Column(
          key: const Key('commissionPlanPicker'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (widget.showTitle) ...[
              Text(
                AppLocalization.get(context, 'commission_plan_title'),
                style: Theme.of(context).textTheme.titleSmall,
              ),
              const SizedBox(height: AppSpacing.xs),
            ],
            Text(
              AppLocalization.get(context, 'commission_plan_pick_hint'),
              style: TextStyle(
                color: scheme.onSurfaceVariant,
                fontSize: 12,
                height: 1.4,
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            for (final plan in const [
              CommissionPlans.perOrder,
              CommissionPlans.subscription,
            ]) ...[
              CommissionPlanCard(
                key: Key('commissionPlanOption:$plan'),
                plan: plan,
                plans: _plans,
                selected: widget.value == plan,
                onTap: () {
                  widget.onChanged(plan);
                  field.didChange(plan);
                },
              ),
              const SizedBox(height: AppSpacing.sm),
            ],
            if (field.hasError)
              Text(
                field.errorText!,
                key: const Key('commissionPlanError'),
                style: TextStyle(color: scheme.error, fontSize: 12),
              ),
          ],
        );
      },
    );
  }
}

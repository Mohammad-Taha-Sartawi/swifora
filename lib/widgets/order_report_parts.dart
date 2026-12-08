import 'package:flutter/material.dart';

import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/theme_service.dart';
import 'order_card_parts.dart';
import 'ui/app_status_chip.dart';
import 'ui/app_tone.dart';

/// The orders reports, the customer's and the driver's (the owner,
/// 2026-12-08, design "ب"): filters with their counts, the orders by day,
/// one short card each.

/// "اليوم", "أمس", or the date.
String reportDayLabel(BuildContext context, DateTime? day) {
  if (day == null) return '';
  final now = DateTime.now();
  final today = DateTime(now.year, now.month, now.day);
  final local = day.toLocal();
  final that = DateTime(local.year, local.month, local.day);
  final days = today.difference(that).inDays;
  if (days == 0) return AppLocalization.get(context, 'report_day_today');
  if (days == 1) return AppLocalization.get(context, 'report_day_yesterday');
  return formatDisplayDate(local);
}

/// `18:42` in local time.
String reportTimeOf(DateTime? time) {
  if (time == null) return '';
  final local = time.toLocal();
  String two(int v) => v.toString().padLeft(2, '0');
  return '${two(local.hour)}:${two(local.minute)}';
}

/// `35` or `35.50`.
String reportMoney(double value) => value == value.roundToDouble()
    ? '${value.toInt()}'
    : value.toStringAsFixed(2);

/// The card's title: "طلبية من nimer" for a store order, else its kind.
String reportTitleOf(BuildContext context, Map<String, dynamic> order) {
  final store = order['store'];
  final storeName =
      ((store is Map ? store['name'] : null) ?? order['storeName'] ?? '')
          .toString()
          .trim();
  if (OrderCardParts.isStoreOrder(order) && storeName.isNotEmpty) {
    return AppLocalization.get(
      context,
      'report_store_order_from',
    ).replaceAll('%s', storeName);
  }
  return OrderCardParts.titleOf(context, order);
}

/// "what was asked ← where".
String reportWhatOf(BuildContext context, Map<String, dynamic> order) {
  final items = OrderCardParts.itemsOf(order).replaceAll('\n', ' ');
  final area = LocationCatalog.localize(
    context,
    (order['area'] ?? '').toString(),
  );
  if (area.isEmpty) return items;
  return AppLocalization.get(
    context,
    'report_items_to',
  ).replaceAll('%items', items).replaceAll('%to', area);
}

/// One filter: its key (for tests), its words and how many it holds.
typedef ReportFilterItem = ({String key, String label, int count});

/// The filters above the report; they wrap on a narrow screen.
class ReportFilterBar extends StatelessWidget {
  final List<ReportFilterItem> filters;
  final String selected;
  final ValueChanged<String> onSelected;

  const ReportFilterBar({
    super.key,
    required this.filters,
    required this.selected,
    required this.onSelected,
  });

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: AppSpacing.sm,
      runSpacing: AppSpacing.xs,
      children: [
        for (final filter in filters)
          ChoiceChip(
            key: Key('reportFilter:${filter.key}'),
            label: Text('${filter.label} ${filter.count}'),
            selected: selected == filter.key,
            onSelected: (_) => onSelected(filter.key),
          ),
      ],
    );
  }
}

/// The orders under their day ("اليوم", "أمس", the date), newest first as
/// given; [empty] when there are none.
List<Widget> reportDayGroups(
  BuildContext context, {
  required List<Map<String, dynamic>> orders,
  required DateTime? Function(Map<String, dynamic>) dateOf,
  required Widget Function(Map<String, dynamic>) card,
  required String emptyTitle,
}) {
  final theme = Theme.of(context);
  final children = <Widget>[];
  String? lastDay;
  for (final order in orders) {
    final day = reportDayLabel(context, dateOf(order));
    if (day != lastDay) {
      lastDay = day;
      children.add(
        Padding(
          padding: const EdgeInsetsDirectional.only(
            top: AppSpacing.sm,
            bottom: AppSpacing.xs,
          ),
          child: Text(
            day,
            key: Key('reportDay:$day'),
            style: theme.textTheme.labelLarge?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ),
      );
    }
    children.add(card(order));
  }
  if (orders.isEmpty) {
    children.add(
      Padding(
        padding: const EdgeInsets.only(top: AppSpacing.xl),
        child: Center(
          child: Text(
            emptyTitle,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ),
      ),
    );
  }
  return children;
}

/// One order in a report: icon, title and status; what and where; the
/// time and prices with its actions. [expanded] shows more under it.
class ReportOrderCard extends StatelessWidget {
  final String id;
  final Map<String, dynamic> order;
  final String statusLabel;
  final AppTone statusTone;
  final String details;
  final List<Widget> actions;
  final VoidCallback? onTap;
  final Widget? expanded;

  const ReportOrderCard({
    super.key,
    required this.id,
    required this.order,
    required this.statusLabel,
    required this.statusTone,
    required this.details,
    this.actions = const [],
    this.onTap,
    this.expanded,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final what = reportWhatOf(context, order);
    return Card(
      key: Key('reportOrder:$id'),
      margin: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: InkWell(
        key: Key('myOrder:$id'),
        borderRadius: BorderRadius.circular(AppRadius.md),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(
            AppSpacing.md,
            AppSpacing.md,
            AppSpacing.md,
            AppSpacing.sm,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(
                    OrderCardParts.iconOf(order),
                    size: 20,
                    color: scheme.primary,
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Text(
                      reportTitleOf(context, order),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  AppStatusChip(label: statusLabel, tone: statusTone),
                ],
              ),
              if (what.trim().isNotEmpty) ...[
                const SizedBox(height: AppSpacing.xs),
                Text(
                  what,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodyMedium,
                ),
              ],
              const SizedBox(height: AppSpacing.xs),
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 40),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        details,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ),
                    ...actions,
                  ],
                ),
              ),
              if (expanded != null) ...[
                const SizedBox(height: AppSpacing.xs),
                expanded!,
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// "★ 4": a rating already given, on a report card.
class ReportRatingMark extends StatelessWidget {
  final String id;
  final int rating;

  const ReportRatingMark({super.key, required this.id, required this.rating});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsetsDirectional.symmetric(horizontal: AppSpacing.sm),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            Icons.star_rounded,
            size: 18,
            color: appToneStyle(context, AppTone.warning).solid,
          ),
          const SizedBox(width: 2),
          Text(
            '$rating',
            key: Key('reportRating:$id'),
            style: Theme.of(context).textTheme.labelLarge,
          ),
        ],
      ),
    );
  }
}

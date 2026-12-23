import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';

/// «مبيعاتي» (the owner, 2026-12-18): the store's sales today, this month
/// and last month (Palestine time): the orders customers agreed to, their
/// goods prices without delivery, the ones that did not go through, and the
/// items ordered most.
class StoreSalesScreen extends StatefulWidget {
  final String token;
  final StoreOrderService? service;

  const StoreSalesScreen({super.key, required this.token, this.service});

  @override
  State<StoreSalesScreen> createState() => _StoreSalesScreenState();
}

enum _Period { today, month, lastMonth }

class _StoreSalesScreenState extends State<StoreSalesScreen> {
  late final StoreOrderService _service = widget.service ?? StoreOrderService();
  StoreSalesReport? _report;
  String? _error;
  _Period _period = _Period.today;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final report = await _service.sales(widget.token);
      if (mounted) {
        setState(() {
          _report = report;
          _error = null;
        });
      }
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  String t(String key) => AppLocalization.get(context, key);

  @override
  Widget build(BuildContext context) {
    final report = _report;
    return Scaffold(
      appBar: AppBar(title: Text(t('store_sales_title'))),
      body: SafeArea(
        child: report == null
            ? (_error != null
                  ? AppErrorState(message: _error!, onRetry: _load)
                  : const AppLoadingState())
            : RefreshIndicator(onRefresh: _load, child: _body(report)),
      ),
    );
  }

  Widget _body(StoreSalesReport report) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final period = switch (_period) {
      _Period.today => report.today,
      _Period.month => report.month,
      _Period.lastMonth => report.lastMonth,
    };
    final top = period.topItems;
    final most = top.isEmpty ? 1 : top.first.quantity.clamp(1, 1 << 30);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        SegmentedButton<_Period>(
          key: const Key('storeSalesPeriod'),
          showSelectedIcon: false,
          segments: [
            ButtonSegment(
              value: _Period.today,
              label: Text(t('store_sales_today')),
            ),
            ButtonSegment(
              value: _Period.month,
              label: Text(t('store_sales_month')),
            ),
            ButtonSegment(
              value: _Period.lastMonth,
              label: Text(t('store_sales_last_month')),
            ),
          ],
          selected: {_period},
          onSelectionChanged: (value) => setState(() => _period = value.first),
        ),
        const SizedBox(height: AppSpacing.lg),
        Row(
          children: [
            Expanded(
              child: _Figure(
                key: const Key('storeSalesOrders'),
                value: '${period.orders}',
                label: t('store_sales_orders'),
                tone: AppTone.primary,
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              child: _Figure(
                key: const Key('storeSalesAmount'),
                value: moneyText(period.sales),
                label: t('store_sales_amount'),
                tone: AppTone.accent,
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              child: _Figure(
                key: const Key('storeSalesMissed'),
                value: '${period.notCompleted}',
                label: t('store_sales_missed'),
                tone: AppTone.neutral,
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpacing.lg),
        SwiforaCard(
          key: const Key('storeSalesTop'),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                t('store_sales_top'),
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              if (top.isEmpty)
                Text(
                  t('store_sales_top_none'),
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                )
              else
                for (final (index, item) in top.indexed)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(
                      bottom: AppSpacing.sm,
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Text(
                              '${index + 1}. ',
                              style: theme.textTheme.bodyMedium,
                            ),
                            Expanded(
                              child: Text(
                                item.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.bodyLarge?.copyWith(
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            Text(
                              '× ${item.quantity}',
                              style: theme.textTheme.bodyLarge?.copyWith(
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: AppSpacing.xxs),
                        ClipRRect(
                          borderRadius: BorderRadius.circular(AppRadius.sm),
                          child: LinearProgressIndicator(
                            value: item.quantity / most,
                            minHeight: 6,
                            backgroundColor: scheme.surfaceContainerHighest,
                          ),
                        ),
                      ],
                    ),
                  ),
            ],
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        Text(
          t('store_sales_note'),
          textAlign: TextAlign.center,
          style: theme.textTheme.bodySmall?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
      ],
    );
  }
}

class _Figure extends StatelessWidget {
  final String value;
  final String label;
  final AppTone tone;

  const _Figure({
    super.key,
    required this.value,
    required this.label,
    required this.tone,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final style = appToneStyle(context, tone);
    return Container(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.sm,
        vertical: AppSpacing.md,
      ),
      decoration: BoxDecoration(
        color: style.background,
        border: Border.all(color: style.border),
        borderRadius: BorderRadius.circular(AppRadius.lg),
      ),
      child: Column(
        children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              value,
              style: theme.textTheme.headlineSmall?.copyWith(
                color: style.foreground,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.xxs),
          Text(
            label,
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall,
          ),
        ],
      ),
    );
  }
}

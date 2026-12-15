import 'package:flutter/material.dart';
import '../models/driver_earnings.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/provider_service.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';

/// Loads the last 12 months (this month first).
typedef EarningsMonthsLoader = Future<List<EarningsMonth>> Function();

/// Loads one month's totals and days ([monthKey] is `YYYY-MM`).
typedef EarningsMonthLoader =
    Future<EarningsMonthDays> Function(String monthKey);

/// Amounts as the home finance card shows them: `12 ILS`, `12.50 ILS`.
String _shekels(double value) {
  final text = value == value.roundToDouble()
      ? value.toStringAsFixed(0)
      : value.toStringAsFixed(2);
  return '$text ILS';
}

String _monthTitle(BuildContext context, int year, int month) =>
    '${AppLocalization.get(context, 'earnings_month_$month')} $year';

String _palestineToday() {
  final now = palestineNow();
  return '${now.year}-${now.month.toString().padLeft(2, '0')}-'
      '${now.day.toString().padLeft(2, '0')}';
}

/// "سجل الأرباح": the driver's orders, earnings and the platform commission
/// for each of the last 12 months; a month opens its days.
class EarningsHistoryScreen extends StatefulWidget {
  final String? token;

  /// Replace the server calls (tests).
  final EarningsMonthsLoader? loadMonths;
  final EarningsMonthLoader? loadMonth;

  const EarningsHistoryScreen({
    super.key,
    this.token,
    this.loadMonths,
    this.loadMonth,
  });

  @override
  State<EarningsHistoryScreen> createState() => _EarningsHistoryScreenState();
}

class _EarningsHistoryScreenState extends State<EarningsHistoryScreen> {
  late Future<List<EarningsMonth>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<List<EarningsMonth>> _load() {
    final loader = widget.loadMonths;
    if (loader != null) return loader();
    return ProviderService().getEarningsHistory(widget.token ?? '');
  }

  void _retry() {
    setState(() {
      _future = _load();
    });
  }

  EarningsMonthLoader get _monthLoader {
    final loader = widget.loadMonth;
    if (loader != null) return loader;
    final token = widget.token ?? '';
    return (key) => ProviderService().getEarningsMonth(token, key);
  }

  void _open(EarningsMonth month) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => EarningsMonthScreen(
          monthKey: month.key,
          year: month.year,
          month: month.month,
          loadMonth: _monthLoader,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'earnings_history')),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: FutureBuilder<List<EarningsMonth>>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const AppLoadingState();
            }
            // A failed load is an error, never a history of zeros.
            if (snapshot.hasError) {
              return AppErrorState(
                message: AppLocalization.get(
                  context,
                  'earnings_history_load_error',
                ),
                onRetry: _retry,
                retryLabel: AppLocalization.get(context, 'retry'),
              );
            }
            final months = snapshot.data ?? const <EarningsMonth>[];
            if (months.every((month) => month.figures.orders == 0)) {
              return AppEmptyState(
                icon: Icons.insights_outlined,
                title: AppLocalization.get(
                  context,
                  'earnings_history_empty_title',
                ),
                message: AppLocalization.get(
                  context,
                  'earnings_history_empty_message',
                ),
              );
            }
            return RefreshIndicator(
              onRefresh: () async {
                _retry();
                await _future.catchError((_) => <EarningsMonth>[]);
              },
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 560),
                  child: ListView.separated(
                    key: const Key('earningsMonthsList'),
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: EdgeInsets.symmetric(
                      horizontal: Responsive.paddingHorizontal(context),
                      vertical: Responsive.paddingVertical(context),
                    ),
                    itemCount: months.length + 1,
                    separatorBuilder: (_, _) =>
                        const SizedBox(height: AppSpacing.md),
                    itemBuilder: (context, index) {
                      if (index == 0) {
                        return _Note(
                          text: AppLocalization.get(
                            context,
                            'earnings_history_note',
                          ),
                        );
                      }
                      final month = months[index - 1];
                      return _PeriodTile(
                        key: Key('earningsMonth_${month.key}'),
                        title: _monthTitle(context, month.year, month.month),
                        chip: index == 1
                            ? AppLocalization.get(
                                context,
                                'earnings_current_month',
                              )
                            : null,
                        icon: Icons.calendar_month_outlined,
                        figures: month.figures,
                        onTap: () => _open(month),
                      );
                    },
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

/// One month: its totals and the days that had orders (latest first).
class EarningsMonthScreen extends StatefulWidget {
  final String monthKey;
  final int year;
  final int month;
  final EarningsMonthLoader loadMonth;

  const EarningsMonthScreen({
    super.key,
    required this.monthKey,
    required this.year,
    required this.month,
    required this.loadMonth,
  });

  @override
  State<EarningsMonthScreen> createState() => _EarningsMonthScreenState();
}

class _EarningsMonthScreenState extends State<EarningsMonthScreen> {
  late Future<EarningsMonthDays> _future;

  @override
  void initState() {
    super.initState();
    _future = widget.loadMonth(widget.monthKey);
  }

  void _retry() {
    setState(() {
      _future = widget.loadMonth(widget.monthKey);
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(_monthTitle(context, widget.year, widget.month)),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: FutureBuilder<EarningsMonthDays>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const AppLoadingState();
            }
            final data = snapshot.data;
            if (snapshot.hasError || data == null) {
              return AppErrorState(
                message: AppLocalization.get(
                  context,
                  'earnings_month_load_error',
                ),
                onRetry: _retry,
                retryLabel: AppLocalization.get(context, 'retry'),
              );
            }
            if (data.days.isEmpty) {
              return AppEmptyState(
                icon: Icons.event_busy_outlined,
                title: AppLocalization.get(
                  context,
                  'earnings_month_empty_title',
                ),
                message: AppLocalization.get(
                  context,
                  'earnings_month_empty_message',
                ),
              );
            }
            final today = _palestineToday();
            return RefreshIndicator(
              onRefresh: () async {
                _retry();
                await _future.catchError(
                  (_) => const EarningsMonthDays(key: ''),
                );
              },
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 560),
                  child: ListView(
                    key: const Key('earningsDaysList'),
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: EdgeInsets.symmetric(
                      horizontal: Responsive.paddingHorizontal(context),
                      vertical: Responsive.paddingVertical(context),
                    ),
                    children: [
                      _MonthTotalCard(figures: data.totals),
                      for (final day in data.days) ...[
                        const SizedBox(height: AppSpacing.md),
                        _PeriodTile(
                          key: Key('earningsDay_${day.date}'),
                          title: formatServerDate(day.date),
                          titleLtr: true,
                          chip: day.date == today
                              ? AppLocalization.get(context, 'earnings_today')
                              : null,
                          icon: Icons.today_outlined,
                          figures: day.figures,
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

/// A month or a day: its title and its three figures.
class _PeriodTile extends StatelessWidget {
  final String title;
  final bool titleLtr;
  final String? chip;
  final IconData icon;
  final EarningsFigures figures;
  final VoidCallback? onTap;

  const _PeriodTile({
    super.key,
    required this.title,
    required this.icon,
    required this.figures,
    this.titleLtr = false,
    this.chip,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final chipText = chip;

    return Material(
      color: scheme.surfaceContainerLow,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadiusDirectional.circular(AppRadius.xl),
        side: BorderSide(color: scheme.outlineVariant),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(icon, size: AppSizes.iconMd, color: scheme.primary),
                  const SizedBox(width: AppSpacing.sm),
                  // The whole width: the month's name on one line.
                  Expanded(
                    child: Text(
                      title,
                      textDirection: titleLtr ? TextDirection.ltr : null,
                      style: theme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                  if (chipText != null) ...[
                    const SizedBox(width: AppSpacing.sm),
                    AppStatusChip(label: chipText, tone: AppTone.info),
                  ],
                  if (onTap != null)
                    Icon(
                      Directionality.of(context) == TextDirection.rtl
                          ? Icons.chevron_left
                          : Icons.chevron_right,
                      color: scheme.onSurfaceVariant,
                    ),
                ],
              ),
              const SizedBox(height: AppSpacing.md),
              _FiguresRow(figures: figures),
            ],
          ),
        ),
      ),
    );
  }
}

/// Orders, the driver's earnings and the platform commission, side by side.
class _FiguresRow extends StatelessWidget {
  final EarningsFigures figures;
  final Color? color;

  const _FiguresRow({required this.figures, this.color});

  @override
  Widget build(BuildContext context) {
    final success = appToneStyle(context, AppTone.success).foreground;
    final warning = appToneStyle(context, AppTone.warning).foreground;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: _Figure(
            label: AppLocalization.get(context, 'earnings_orders'),
            value: '${figures.orders}',
            color: color,
          ),
        ),
        const SizedBox(width: AppSpacing.sm),
        Expanded(
          child: _Figure(
            label: AppLocalization.get(context, 'earnings_driver'),
            value: _shekels(figures.earnings),
            color: color ?? success,
          ),
        ),
        const SizedBox(width: AppSpacing.sm),
        Expanded(
          child: _Figure(
            label: AppLocalization.get(context, 'earnings_commission'),
            value: _shekels(figures.commission),
            color: color ?? warning,
          ),
        ),
      ],
    );
  }
}

class _Figure extends StatelessWidget {
  final String label;
  final String value;
  final Color? color;

  const _Figure({required this.label, required this.value, this.color});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Semantics(
      container: true,
      label: '$label: $value',
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: AppSpacing.xxs),
          // The figures large (approved «واضح وكبير», 2026-12-15).
          Text(
            value,
            textDirection: TextDirection.ltr,
            style: theme.textTheme.titleLarge?.copyWith(color: color),
          ),
        ],
      ),
    );
  }
}

/// The month's totals, above its days.
class _MonthTotalCard extends StatelessWidget {
  final EarningsFigures figures;

  const _MonthTotalCard({required this.figures});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.success);
    return Material(
      key: const Key('earningsMonthTotal'),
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
            Text(
              AppLocalization.get(context, 'earnings_month_total'),
              style: theme.textTheme.titleMedium?.copyWith(
                color: tone.foreground,
                fontWeight: FontWeight.bold,
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            _FiguresRow(figures: figures, color: tone.foreground),
          ],
        ),
      ),
    );
  }
}

class _Note extends StatelessWidget {
  final String text;

  const _Note({required this.text});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.info);
    return Container(
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.md),
        border: Border.all(color: tone.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            Icons.info_outline,
            size: AppSizes.iconSm,
            color: tone.foreground,
          ),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: theme.textTheme.bodySmall?.copyWith(
                color: tone.foreground,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

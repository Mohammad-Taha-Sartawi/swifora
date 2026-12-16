import 'package:flutter/material.dart';

import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/store_hours_view.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_tone.dart';

/// Working hours (ساعات الدوام): a row per day, Saturday first, open or
/// closed, from and to (one or two periods), and "copy to all days". The
/// store sets its own from «حسابي» (customers see them on its page); a
/// driver sets «مواعيد دوامي» with the same editor. With the automatic
/// switch on (owner 2026-12-16) the server opens and closes the store, or
/// turns the driver's availability on and off, at each start and end.
class StoreHoursScreen extends StatefulWidget {
  final String token;

  /// The hours saved before (null: not set yet).
  final StoreHours? initial;

  /// The automatic switch as saved; null shows no switch.
  final bool? initialAuto;

  /// Sends the hours and the automatic switch; the default saves a
  /// store's. Tests and the driver's screen pass their own.
  final Future<StoreHoursSaved> Function(StoreHours? hours, bool auto)? save;

  /// Asks for a time; the default is the 12-hour time picker. Tests pass
  /// their own.
  final Future<TimeOfDay?> Function(BuildContext context, TimeOfDay initial)?
  pickTime;

  /// The words of the page: the store's by default, the driver's on
  /// «مواعيد دوامي».
  final String titleKey;
  final String noteKey;
  final String allClosedKey;
  final String autoTitleKey;
  final String autoBodyKey;

  const StoreHoursScreen({
    super.key,
    required this.token,
    this.initial,
    this.initialAuto,
    this.save,
    this.pickTime,
    this.titleKey = 'store_hours_title',
    this.noteKey = 'store_hours_note',
    this.allClosedKey = 'store_hours_all_closed',
    this.autoTitleKey = 'store_hours_auto_title',
    this.autoBodyKey = 'store_hours_auto_body',
  });

  @override
  State<StoreHoursScreen> createState() => _StoreHoursScreenState();
}

class _Period {
  TimeOfDay from;
  TimeOfDay to;

  _Period(this.from, this.to);

  _Period copy() => _Period(from, to);
}

class _Day {
  bool open;

  /// Kept while the day is closed, so switching it back on restores them.
  List<_Period> periods;

  _Day(this.open, this.periods);
}

class _StoreHoursScreenState extends State<StoreHoursScreen> {
  static const _defaultFrom = TimeOfDay(hour: 9, minute: 0);
  static const _defaultTo = TimeOfDay(hour: 17, minute: 0);

  late final List<_Day> _days = List.generate(StoreHours.days, (index) {
    final ranges = widget.initial?.week[index] ?? const <StoreHoursRange>[];
    return _Day(
      ranges.isNotEmpty,
      ranges.isEmpty
          ? [_Period(_defaultFrom, _defaultTo)]
          : ranges
                .map((range) => _Period(_time(range.from), _time(range.to)))
                .toList(),
    );
  });
  late bool _auto = widget.initialAuto ?? false;
  bool _saving = false;
  String? _error;

  static TimeOfDay _time(String value) {
    final minutes = StoreHoursRange.minutesOf(value) ?? 0;
    return TimeOfDay(hour: minutes ~/ 60, minute: minutes % 60);
  }

  static String _text(TimeOfDay time) =>
      StoreHoursRange.timeOf(time.hour, time.minute);

  String t(String key) => AppLocalization.get(context, key);

  /// What is on screen, as the server keeps it; null when every day is
  /// closed (nothing is shown to customers then).
  StoreHours? _hours() {
    if (!_days.any((day) => day.open)) return null;
    return StoreHours([
      for (final day in _days)
        day.open
            ? [
                for (final period in day.periods)
                  StoreHoursRange(_text(period.from), _text(period.to)),
              ]
            : const <StoreHoursRange>[],
    ]);
  }

  Future<TimeOfDay?> _pick(TimeOfDay initial) {
    final pick = widget.pickTime;
    if (pick != null) return pick(context, initial);
    return showTimePicker(
      context: context,
      initialTime: initial,
      // 12-hour times, as everywhere in the app (date_format.dart).
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(alwaysUse24HourFormat: false),
        child: child!,
      ),
    );
  }

  Future<void> _choose(int day, int index, {required bool start}) async {
    final period = _days[day].periods[index];
    final picked = await _pick(start ? period.from : period.to);
    if (picked == null || !mounted) return;
    setState(() {
      if (start) {
        period.from = picked;
      } else {
        period.to = picked;
      }
      _error = null;
    });
  }

  void _copyToAll(int from) {
    final source = _days[from];
    setState(() {
      for (var day = 0; day < _days.length; day++) {
        if (day == from) continue;
        _days[day]
          ..open = source.open
          ..periods = source.periods.map((period) => period.copy()).toList();
      }
      _error = null;
    });
    AppFeedback.success(
      context,
      t(
        'store_hours_copied',
      ).replaceAll('{day}', storeWeekdayName(context, from)),
    );
  }

  Future<void> _save() async {
    if (_saving) return;
    final hours = _hours();
    final problem = hours?.firstProblem();
    if (problem != null) {
      final (day, kind) = problem;
      setState(
        () => _error = t(
          kind == StoreHoursProblem.sameTime
              ? 'store_hours_same_time'
              : 'store_hours_overlap',
        ).replaceAll('{day}', storeWeekdayName(context, day)),
      );
      return;
    }
    // The automatic switch needs a day to work on.
    if (_auto && hours == null) {
      setState(() => _error = t('work_hours_auto_needs_day'));
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final send =
          widget.save ??
          (StoreHours? value, bool auto) =>
              StoreService().saveHours(widget.token, value, auto: auto);
      final saved = await send(hours, _auto);
      if (!mounted) return;
      AppFeedback.success(context, t('store_hours_saved'));
      Navigator.of(context).pop(saved);
    } on StoreRequestException catch (e) {
      if (mounted) {
        setState(
          () => _error = e.message.isEmpty
              ? t('store_hours_save_failed')
              : e.message,
        );
      }
    } catch (_) {
      if (mounted) setState(() => _error = t('store_hours_save_failed'));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _timeButton(
    int day,
    int index, {
    required bool start,
    required TimeOfDay value,
  }) {
    final label = t(start ? 'store_hours_from' : 'store_hours_to');
    final text = formatClockTime(value.hour, value.minute);
    return OutlinedButton(
      key: Key('${start ? 'storeHoursFrom' : 'storeHoursTo'}:$day:$index'),
      onPressed: _saving ? null : () => _choose(day, index, start: start),
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, 48),
        padding: const EdgeInsetsDirectional.symmetric(
          horizontal: AppSpacing.sm,
        ),
      ),
      child: Semantics(
        label: '$label $text',
        excludeSemantics: true,
        child: Text(
          '$label  $text',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
    );
  }

  Widget _dayCard(BuildContext context, int index) {
    final theme = Theme.of(context);
    final day = _days[index];
    return Card(
      key: Key('storeHoursDayEditor:$index'),
      child: Padding(
        padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SwitchListTile(
              key: Key('storeHoursSwitch:$index'),
              title: Text(
                storeWeekdayName(context, index),
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              subtitle: Text(
                t(day.open ? 'store_hours_open_day' : 'store_hours_closed_day'),
              ),
              value: day.open,
              onChanged: _saving
                  ? null
                  : (open) => setState(() {
                      day.open = open;
                      _error = null;
                    }),
            ),
            if (day.open) ...[
              for (var i = 0; i < day.periods.length; i++)
                Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(
                    AppSpacing.lg,
                    AppSpacing.xs,
                    AppSpacing.sm,
                    0,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: _timeButton(
                              index,
                              i,
                              start: true,
                              value: day.periods[i].from,
                            ),
                          ),
                          const SizedBox(width: AppSpacing.sm),
                          Expanded(
                            child: _timeButton(
                              index,
                              i,
                              start: false,
                              value: day.periods[i].to,
                            ),
                          ),
                          if (i == 1)
                            IconButton(
                              key: Key('storeHoursRemove:$index'),
                              tooltip: t('store_hours_remove_period'),
                              onPressed: _saving
                                  ? null
                                  : () => setState(() {
                                      day.periods.removeAt(1);
                                      _error = null;
                                    }),
                              icon: const Icon(Icons.remove_circle_outline),
                            )
                          else if (day.periods.length == 2)
                            const SizedBox(width: 48),
                        ],
                      ),
                      if (_isOvernight(day.periods[i]))
                        Padding(
                          padding: const EdgeInsetsDirectional.only(
                            top: AppSpacing.xxs,
                          ),
                          child: Text(
                            t('store_hours_next_day'),
                            key: Key('storeHoursNextDay:$index:$i'),
                            style: theme.textTheme.bodySmall,
                          ),
                        ),
                    ],
                  ),
                ),
              Padding(
                padding: const EdgeInsetsDirectional.symmetric(
                  horizontal: AppSpacing.sm,
                ),
                child: Wrap(
                  spacing: AppSpacing.xs,
                  children: [
                    if (day.periods.length == 1)
                      TextButton.icon(
                        key: Key('storeHoursAdd:$index'),
                        onPressed: _saving
                            ? null
                            : () => setState(() {
                                // An hour after the first ends, four hours
                                // long; the store changes it.
                                final start = _plus(day.periods.first.to, 60);
                                day.periods.add(
                                  _Period(start, _plus(start, 240)),
                                );
                                _error = null;
                              }),
                        icon: const Icon(Icons.add, size: 18),
                        label: Text(t('store_hours_add_period')),
                      ),
                    TextButton.icon(
                      key: Key('storeHoursCopy:$index'),
                      onPressed: _saving ? null : () => _copyToAll(index),
                      icon: const Icon(Icons.copy_all_outlined, size: 18),
                      label: Text(t('store_hours_copy_all')),
                    ),
                  ],
                ),
              ),
            ] else
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: Padding(
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.sm,
                  ),
                  child: TextButton.icon(
                    key: Key('storeHoursCopy:$index'),
                    onPressed: _saving ? null : () => _copyToAll(index),
                    icon: const Icon(Icons.copy_all_outlined, size: 18),
                    label: Text(t('store_hours_copy_all')),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  static TimeOfDay _plus(TimeOfDay time, int minutes) {
    final total = (time.hour * 60 + time.minute + minutes) % (24 * 60);
    return TimeOfDay(hour: total ~/ 60, minute: total % 60);
  }

  static bool _isOvernight(_Period period) =>
      period.to.hour * 60 + period.to.minute <
      period.from.hour * 60 + period.from.minute;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final danger = appToneStyle(context, AppTone.danger);
    final allClosed = !_days.any((day) => day.open);
    return Scaffold(
      appBar: AppBar(title: Text(t(widget.titleKey))),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
          children: [
            Text(
              t(widget.noteKey),
              key: const Key('storeHoursNote'),
              style: theme.textTheme.bodySmall,
            ),
            const SizedBox(height: AppSpacing.md),
            if (widget.initialAuto != null) ...[
              Card(
                child: SwitchListTile(
                  key: const Key('workHoursAuto'),
                  secondary: const Icon(Icons.schedule_outlined),
                  title: Text(
                    t(widget.autoTitleKey),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  subtitle: Text(t(widget.autoBodyKey)),
                  isThreeLine: true,
                  value: _auto,
                  onChanged: _saving
                      ? null
                      : (value) => setState(() {
                          _auto = value;
                          _error = null;
                        }),
                ),
              ),
              const SizedBox(height: AppSpacing.md),
            ],
            for (var day = 0; day < _days.length; day++) ...[
              _dayCard(context, day),
              const SizedBox(height: AppSpacing.sm),
            ],
          ],
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(
            AppSpacing.lg,
            AppSpacing.sm,
            AppSpacing.lg,
            AppSpacing.md,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_error != null) ...[
                Semantics(
                  liveRegion: true,
                  child: Text(
                    _error!,
                    key: const Key('storeHoursError'),
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: danger.foreground,
                    ),
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
              ] else if (allClosed) ...[
                Text(
                  t(widget.allClosedKey),
                  key: const Key('storeHoursAllClosed'),
                  style: theme.textTheme.bodySmall,
                ),
                const SizedBox(height: AppSpacing.sm),
              ],
              SizedBox(
                height: 52,
                child: ElevatedButton(
                  key: const Key('storeHoursSave'),
                  onPressed: _saving ? null : _save,
                  child: _saving
                      ? const AppButtonLoadingIndicator()
                      : Text(t('store_hours_save')),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

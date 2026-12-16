import 'package:flutter/material.dart';

import '../models/store_hours.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';

// A store's working hours as customers read them (display only: the store
// opens and closes itself with its own switch).

/// `9:00 AM` for a store's `HH:MM`, as the app writes times.
String storeHoursTimeText(String time) {
  final minutes = StoreHoursRange.minutesOf(time);
  if (minutes == null) return time;
  return formatClockTime(minutes ~/ 60, minutes % 60);
}

/// Today in the hours' week (0 Saturday ... 6 Friday), by the phone's
/// clock.
int storeTodayIndex(DateTime now) => (now.weekday + 1) % 7;

/// The name of [day]: 0 Saturday ... 6 Friday.
String storeWeekdayName(BuildContext context, int day) =>
    AppLocalization.get(context, 'store_hours_day_$day');

/// `9:00 AM – 5:00 PM`, the day's ranges one after the other, or «مغلق».
String storeDayHoursText(BuildContext context, List<StoreHoursRange> ranges) {
  if (ranges.isEmpty) {
    return AppLocalization.get(context, 'store_hours_closed_day');
  }
  return ranges
      .map(
        (range) =>
            '${storeHoursTimeText(range.from)} – ${storeHoursTimeText(range.to)}',
      )
      .join('، ');
}

/// «يفتح اليوم 9:00 AM», «يفتح غداً ...» or «يفتح السبت ...»; null when
/// there is nothing to say.
String? storeNextOpeningText(BuildContext context, StoreNextOpening? next) {
  if (next == null) return null;
  final time = storeHoursTimeText(next.time);
  final text = switch (next.daysAhead) {
    0 => AppLocalization.get(context, 'shop_opens_today'),
    1 => AppLocalization.get(context, 'shop_opens_tomorrow'),
    _ => AppLocalization.get(
      context,
      'shop_opens_on',
    ).replaceAll('{day}', storeWeekdayName(context, next.day)),
  };
  return text.replaceAll('{time}', time);
}

/// The «يفتح ...» line of a closed store, with a clock icon; nothing when
/// the store set no hours.
class StoreNextOpeningLine extends StatelessWidget {
  final StoreNextOpening? next;

  const StoreNextOpeningLine({super.key, required this.next});

  @override
  Widget build(BuildContext context) {
    final text = storeNextOpeningText(context, next);
    if (text == null) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final color = theme.colorScheme.onSurfaceVariant;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.schedule_outlined, size: 14, color: color),
        const SizedBox(width: AppSpacing.xxs),
        Flexible(
          child: Text(
            text,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.bodySmall?.copyWith(
              color: color,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ],
    );
  }
}

/// The week on the store's page, Saturday first: each day and its hours.
class StoreHoursCard extends StatelessWidget {
  final StoreHours hours;

  const StoreHoursCard({super.key, required this.hours});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Card(
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(
          AppSpacing.lg,
          AppSpacing.md,
          AppSpacing.lg,
          AppSpacing.md,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(Icons.schedule_outlined, color: scheme.onSurfaceVariant),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  child: Text(
                    AppLocalization.get(context, 'store_hours_title'),
                    style: theme.textTheme.titleMedium,
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            for (var day = 0; day < hours.week.length; day++)
              Padding(
                key: Key('storeHoursDay:$day'),
                padding: const EdgeInsetsDirectional.symmetric(
                  vertical: AppSpacing.xxs,
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(
                      width: 88,
                      child: Text(
                        storeWeekdayName(context, day),
                        style: theme.textTheme.bodyMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: Text(
                        storeDayHoursText(context, hours.week[day]),
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: hours.week[day].isEmpty
                              ? scheme.onSurfaceVariant
                              : null,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

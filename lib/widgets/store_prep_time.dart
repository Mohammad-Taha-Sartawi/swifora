import 'dart:async';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/store_order_service.dart';
import '../services/theme_service.dart';

/// «وقت التحضير» (the owner, 2026-12-18): the store says how long it needs
/// when it confirms or prices an order; the customer sees about when it is
/// ready, and the store's page how long it usually takes.

/// The time chosen on the open sheet, one of [choices] (the owner's, from
/// the server): starts at the one nearest to [last], the store's last choice.
class StorePrepChoice extends ValueNotifier<int> {
  final List<int> choices;

  StorePrepChoice(int last, {this.choices = StoreOrderTimes.usualPrepChoices})
    : super(
        choices.reduce(
          (best, next) =>
              (next - last).abs() < (best - last).abs() ? next : best,
        ),
      );
}

/// The store's last choice, offered again on the next order.
class StorePrepPreference {
  static const key = 'swifora_store_prep_minutes';
  static const fallback = 20;

  static Future<int> load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getInt(key) ?? fallback;
    } catch (_) {
      return fallback;
    }
  }

  static Future<void> save(
    int minutes, {
    List<int> choices = StoreOrderTimes.usualPrepChoices,
  }) async {
    if (!choices.contains(minutes)) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setInt(key, minutes);
    } catch (_) {
      // Not kept: the next order offers the usual choice again.
    }
  }
}

/// `20 د`, or `ساعة` for 60.
String storePrepLabel(BuildContext context, int minutes) => minutes == 60
    ? AppLocalization.get(context, 'store_prep_hour')
    : AppLocalization.get(
        context,
        'store_prep_minutes',
      ).replaceAll('{n}', '$minutes');

/// «10 دقائق», «30 دقيقة»: how long a side has to answer a store order.
String storeAnswerTimeText(BuildContext context, int minutes) =>
    AppLocalization.get(
      context,
      minutes <= 10 ? 'store_answer_time_few' : 'store_answer_time_many',
    ).replaceAll('{n}', '$minutes');

/// «جاهز تقريباً الساعة 7:40 PM (خلال 18 د)», or «المفروض يكون جاهز هلأ»
/// once that time passed.
String storeReadyByText(
  BuildContext context,
  DateTime readyBy, {
  DateTime? now,
}) {
  final left = readyBy.difference(now ?? DateTime.now()).inSeconds;
  if (left <= 0) return AppLocalization.get(context, 'store_prep_ready_now');
  final minutes = (left / 60).ceil();
  return AppLocalization.get(context, 'store_prep_ready_by')
      .replaceAll('{time}', formatDisplayTime(readyBy))
      .replaceAll('{n}', '$minutes');
}

/// «التحضير عادة 15–25 د».
String storePrepTypicalText(BuildContext context, (int, int) range) =>
    AppLocalization.get(
      context,
      'store_prep_typical',
    ).replaceAll('{from}', '${range.$1}').replaceAll('{to}', '${range.$2}');

/// The chips under «وقت التحضير»: one is always chosen.
class StorePrepChips extends StatelessWidget {
  final List<int> choices;
  final int value;
  final ValueChanged<int> onChanged;

  const StorePrepChips({
    super.key,
    required this.choices,
    required this.value,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(
              Icons.timer_outlined,
              size: 20,
              color: theme.colorScheme.primary,
            ),
            const SizedBox(width: AppSpacing.xs),
            Text(
              AppLocalization.get(context, 'store_prep_title'),
              style: theme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpacing.xs),
        Wrap(
          spacing: AppSpacing.xs,
          runSpacing: AppSpacing.xs,
          children: [
            for (final minutes in choices)
              ChoiceChip(
                key: Key('storePrep-$minutes'),
                label: Text(storePrepLabel(context, minutes)),
                selected: value == minutes,
                onSelected: (_) => onChanged(minutes),
              ),
          ],
        ),
      ],
    );
  }
}

/// [StorePrepChips] that keep their own choice in [notifier] (the sheet
/// and dialog that return only the price).
class StorePrepPicker extends StatelessWidget {
  final StorePrepChoice notifier;

  const StorePrepPicker({super.key, required this.notifier});

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<int>(
    valueListenable: notifier,
    builder: (context, value, _) => StorePrepChips(
      choices: notifier.choices,
      value: value,
      onChanged: (minutes) => notifier.value = minutes,
    ),
  );
}

/// [storeReadyByText] on the customer's order while the store prepares
/// it, kept current each 30 seconds.
class StoreReadyByLine extends StatefulWidget {
  final DateTime readyBy;

  const StoreReadyByLine({super.key, required this.readyBy});

  @override
  State<StoreReadyByLine> createState() => _StoreReadyByLineState();
}

class _StoreReadyByLineState extends State<StoreReadyByLine> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      children: [
        Icon(Icons.timer_outlined, size: 18, color: theme.colorScheme.primary),
        const SizedBox(width: AppSpacing.xs),
        Expanded(
          child: Text(
            storeReadyByText(context, widget.readyBy),
            style: theme.textTheme.bodyMedium?.copyWith(
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
      ],
    );
  }
}

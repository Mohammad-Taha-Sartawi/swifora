// «شو مركبتك؟» and «صور وثائقك» (the owner, 2026-12-25): one look for the
// driver's own page and for the sign-up. They are fields of a form, so what
// is missing is said and shown as in the app's other forms
// (widgets/missing_fields.dart).
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/location_service.dart';
import '../services/papers_draft.dart';
import '../services/theme_service.dart';
import '../services/vehicle_papers.dart';
import 'chat_picture.dart';
import 'ui/app_feedback.dart';
import 'ui/app_tone.dart';
import 'ui/sized_picture.dart';

/// The icon of one of [VehicleChoice.standard].
IconData vehicleIcon(String vehicleType) => switch (vehicleType) {
  'public_car' => Icons.local_taxi,
  'motorcycle' => Icons.two_wheeler,
  'ebike' => Icons.electric_bike,
  _ => Icons.directions_car,
};

/// The vehicle's name in the app's language; [fallback] for one the app has
/// no words for.
String vehicleName(
  BuildContext context,
  String vehicleType, {
  String fallback = '',
}) => VehicleChoice.knows(vehicleType)
    ? AppLocalization.get(context, 'vehicle_$vehicleType')
    : fallback;

/// Which orders it gets, in one line; '' for one the app has no words for.
String vehicleOrders(BuildContext context, String vehicleType) =>
    VehicleChoice.knows(vehicleType)
    ? AppLocalization.get(context, 'vehicle_orders_$vehicleType')
    : '';

/// «رخصة القيادة من قدّام».
String paperPartName(BuildContext context, String part) =>
    AppLocalization.get(context, 'paper_$part');

String _sideOf(String part) => part.endsWith('Front')
    ? 'front'
    : part.endsWith('Back')
    ? 'back'
    : 'whole';

/// A choice of one from a few: an icon, its name and a line about it.
class _ChoiceCard extends StatelessWidget {
  const _ChoiceCard({
    super.key,
    required this.icon,
    required this.title,
    required this.line,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String line;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.md),
      child: Semantics(
        inMutuallyExclusiveGroup: true,
        checked: selected,
        button: true,
        label: '$title. $line',
        excludeSemantics: true,
        onTap: onTap,
        child: Material(
          color: selected
              ? scheme.primaryContainer.withValues(alpha: 0.45)
              : scheme.surfaceContainerLow,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.xl),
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
                children: [
                  Container(
                    width: 52,
                    height: 52,
                    decoration: BoxDecoration(
                      color: selected
                          ? scheme.primary
                          : scheme.surfaceContainerHigh,
                      borderRadius: BorderRadius.circular(AppRadius.lg),
                    ),
                    child: Icon(
                      icon,
                      size: 26,
                      color: selected ? scheme.onPrimary : scheme.primary,
                    ),
                  ),
                  const SizedBox(width: AppSpacing.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.xxs),
                        Text(
                          line,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Icon(
                    selected
                        ? Icons.check_circle
                        : Icons.radio_button_unchecked,
                    color: selected ? scheme.primary : scheme.outline,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A title inside the form («شو بدك تبعت؟»).
class _Heading extends StatelessWidget {
  const _Heading(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: AppSpacing.xs, bottom: AppSpacing.sm),
    child: Text(
      text,
      style: Theme.of(
        context,
      ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
    ),
  );
}

class _ErrorLine extends StatelessWidget {
  const _ErrorLine(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: AppSpacing.sm),
    child: Text(
      text,
      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
        color: Theme.of(context).colorScheme.error,
        fontWeight: FontWeight.w700,
      ),
    ),
  );
}

/// «شو مركبتك؟»: each vehicle with the orders it gets. He chooses.
class VehiclePicker extends StatelessWidget {
  const VehiclePicker({super.key, required this.draft, required this.choices});

  final PapersDraft draft;
  final List<VehicleChoice> choices;

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    return ListenableBuilder(
      listenable: draft,
      builder: (context, _) => FormField<String>(
        validator: (_) =>
            draft.waysIn(choices).isEmpty ? t('vehicle_type_required') : null,
        builder: (field) => Column(
          key: const Key('vehiclePicker'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _Heading(t('vehicle_question')),
            Text(
              t('vehicle_question_hint'),
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            for (final VehicleChoice(:vehicleType) in choices)
              _ChoiceCard(
                key: Key('vehicle:$vehicleType'),
                icon: vehicleIcon(vehicleType),
                title: vehicleName(context, vehicleType),
                line: vehicleOrders(context, vehicleType),
                selected: draft.vehicleType == vehicleType,
                onTap: () => draft.chooseVehicle(vehicleType),
              ),
            if (field.hasError && draft.waysIn(choices).isEmpty)
              _ErrorLine(field.errorText!),
          ],
        ),
      ),
    );
  }
}

/// «شو بدك تبعت؟», the pictures of it, and the day the licence ends.
class PapersPicker extends StatelessWidget {
  const PapersPicker({
    super.key,
    required this.draft,
    required this.choices,
    this.enabled = true,
  });

  final PapersDraft draft;
  final List<VehicleChoice> choices;

  /// Off while it is being sent.
  final bool enabled;

  /// The pictures of each paper together: how their parts begin, and title.
  static const _groups = {
    'licence': 'papers_pictures_licence',
    'identity': 'papers_pictures_identity',
    'vehicle': 'papers_pictures_vehicle',
  };

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    return ListenableBuilder(
      listenable: draft,
      builder: (context, _) {
        final ways = draft.waysIn(choices);
        final chosen = draft.wayIn(choices);
        if (chosen == null) return const SizedBox.shrink();
        return Column(
          key: const Key('papersPicker'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (ways.length > 1) ...[
              _Heading(t('papers_way_question')),
              for (final way in ways)
                _ChoiceCard(
                  key: Key('papersWay:${way.way}'),
                  icon: way.way == PaperWay.licence
                      ? Icons.badge
                      : Icons.person_outline,
                  title: t('papers_way_${way.way}'),
                  // The team asked for the vehicle's licence beside his own.
                  line: t(
                    way.way == PaperWay.licence &&
                            way.parts.contains('vehicleLicence')
                        ? 'papers_way_licence_both'
                        : 'papers_way_${way.way}_hint',
                  ),
                  selected: way.way == chosen.way,
                  onTap: enabled ? () => draft.chooseWay(way.way) : null,
                ),
            ],
            for (final MapEntry(key: group, value: title) in _groups.entries)
              if (chosen.parts.where((part) => part.startsWith(group)).toList()
                  case final parts when parts.isNotEmpty) ...[
                _Heading(t(title)),
                _tiles(parts),
                const SizedBox(height: AppSpacing.md),
              ],
            if (chosen.licenceDay) ...[
              _LicenceDay(draft: draft, enabled: enabled),
              const SizedBox(height: AppSpacing.sm),
            ],
            Text(
              t('papers_private_note'),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _tiles(List<String> parts) => LayoutBuilder(
    builder: (context, constraints) {
      const gap = AppSpacing.md;
      // Both sides beside each other; one over the other where large words
      // would not fit in half of a small phone.
      final words = MediaQuery.textScalerOf(context).scale(16) / 16;
      final beside = parts.length == 2 && constraints.maxWidth / words >= 200;
      final width = beside
          ? (constraints.maxWidth - gap) / 2
          : constraints.maxWidth;
      return Wrap(
        spacing: gap,
        runSpacing: gap,
        children: [
          for (final part in parts)
            SizedBox(
              width: width,
              child: _PaperTile(
                key: Key('paperTile:$part'),
                draft: draft,
                part: part,
                width: width,
                enabled: enabled,
              ),
            ),
        ],
      );
    },
  );
}

/// «الرخصة بتخلص يوم …».
class _LicenceDay extends StatelessWidget {
  const _LicenceDay({required this.draft, required this.enabled});

  final PapersDraft draft;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    return FormField<String>(
      validator: (_) =>
          draft.licenceDay.isEmpty ? t('papers_day_required') : null,
      builder: (field) {
        final error = draft.problemPart == 'licenceDay'
            ? draft.problem
            : draft.licenceDay.isEmpty
            ? field.errorText ?? ''
            : '';
        final label = t('papers_day_label');
        final day = draft.licenceDay.isEmpty
            ? t('papers_day_pick')
            : formatServerDate(draft.licenceDay);
        final onTap = enabled ? () => _pick(context) : null;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              button: true,
              label: '$label. $day',
              excludeSemantics: true,
              onTap: onTap,
              child: Material(
                color: scheme.surfaceContainerLow,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(AppRadius.lg),
                  side: BorderSide(
                    color: error.isEmpty ? scheme.outlineVariant : scheme.error,
                    width: error.isEmpty ? 1 : 2,
                  ),
                ),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  key: const Key('papersLicenceDay'),
                  onTap: onTap,
                  child: Padding(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    child: Row(
                      children: [
                        Expanded(
                          child: Wrap(
                            alignment: WrapAlignment.spaceBetween,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: AppSpacing.sm,
                            children: [
                              Text(label, style: theme.textTheme.bodyLarge),
                              Text(
                                day,
                                style: theme.textTheme.titleMedium?.copyWith(
                                  fontWeight: FontWeight.w800,
                                  color: draft.licenceDay.isEmpty
                                      ? scheme.primary
                                      : null,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: AppSpacing.md),
                        Icon(Icons.calendar_today, color: scheme.primary),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            if (error.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.xs),
              _ErrorLine(error),
            ],
          ],
        );
      },
    );
  }

  Future<void> _pick(BuildContext context) async {
    final day = await showDialog<DateTime>(
      context: context,
      builder: (_) => _DayDialog(chosen: DateTime.tryParse(draft.licenceDay)),
    );
    if (day != null) draft.chooseLicenceDay(day);
  }
}

/// The day, the month and the year, each chosen as it is written on the
/// licence. Not a calendar: that one takes a day by itself once the year is
/// pressed, and the wrong day would go to the team as his.
class _DayDialog extends StatefulWidget {
  const _DayDialog({required this.chosen});

  final DateTime? chosen;

  @override
  State<_DayDialog> createState() => _DayDialogState();
}

class _DayDialogState extends State<_DayDialog> {
  late final DateTime _today = () {
    final now = palestineNow();
    return DateTime(now.year, now.month, now.day);
  }();
  int? _day;
  int? _month;
  int? _year;

  @override
  void initState() {
    super.initState();
    final chosen = widget.chosen;
    if (chosen == null || chosen.isBefore(_today)) return;
    _day = chosen.day;
    _month = chosen.month;
    _year = chosen.year;
  }

  /// What he chose, once all three are there; 31/02 is another day in it.
  DateTime? get _date => switch ((_year, _month, _day)) {
    (final year?, final month?, final day?) => DateTime(year, month, day),
    _ => null,
  };

  String? get _problem => switch (_date) {
    final date? when date.day != _day => 'papers_day_not_real',
    // A licence is good on its last day too.
    final date? when date.isBefore(_today) => 'papers_day_past',
    _ => null,
  };

  Widget _choice(
    String name,
    int? value,
    Iterable<int> values,
    ValueChanged<int?> onChanged,
  ) => Padding(
    padding: const EdgeInsets.only(top: AppSpacing.md),
    child: DropdownButtonFormField<int>(
      key: Key('licenceDay:$name'),
      initialValue: value,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: AppLocalization.get(context, 'papers_day_$name'),
      ),
      items: [
        for (final value in values)
          DropdownMenuItem(
            key: Key('licenceDay:$name:$value'),
            value: value,
            child: Text('$value'),
          ),
      ],
      onChanged: (value) => setState(() => onChanged(value)),
    ),
  );

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final problem = _problem;
    return AlertDialog(
      key: const Key('licenceDayDialog'),
      scrollable: true,
      title: Text(t('papers_day_label')),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(t('papers_day_as_written')),
          _choice('day', _day, [
            for (var day = 1; day <= 31; day++) day,
          ], (day) => _day = day),
          _choice('month', _month, [
            for (var month = 1; month <= 12; month++) month,
          ], (month) => _month = month),
          _choice('year', _year, [
            for (var ahead = 0; ahead <= 20; ahead++) _today.year + ahead,
            // One chosen before that is further still.
            if (_year case final year? when year > _today.year + 20) year,
          ], (year) => _year = year),
          if (problem != null) ...[
            const SizedBox(height: AppSpacing.md),
            _ErrorLine(t(problem)),
          ],
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: const Key('licenceDayOk'),
          onPressed: _date == null || problem != null
              ? null
              : () => Navigator.pop(context, _date),
          child: Text(t('ok')),
        ),
      ],
    );
  }
}

/// One side of a paper: press it to photograph it. Once there it shows, and
/// a press looks at it or changes it.
class _PaperTile extends StatelessWidget {
  const _PaperTile({
    super.key,
    required this.draft,
    required this.part,
    required this.width,
    required this.enabled,
  });

  final PapersDraft draft;
  final String part;
  final double width;
  final bool enabled;

  Future<void> _press(BuildContext context) async {
    final bytes = draft.picture(part);
    final source = await askPictureSource(
      context,
      onView: bytes == null ? null : () => showPaper(context, bytes),
    );
    if (source == null) return;
    try {
      await draft.take(part, source);
    } on PaperTroubleException catch (error) {
      if (!context.mounted) return;
      final settings = error.trouble == PaperTrouble.permission && !kIsWeb;
      AppFeedback.error(
        context,
        AppLocalization.get(context, switch (error.trouble) {
          PaperTrouble.permission => 'papers_camera_permission',
          PaperTrouble.noCamera => 'papers_no_camera',
          PaperTrouble.notPicture => 'papers_not_picture',
          PaperTrouble.failed => 'papers_camera_failed',
        }),
        actionLabel: settings
            ? AppLocalization.get(context, 'papers_open_settings')
            : null,
        onAction: settings
            ? () => LocationService.openSettingsFor(LocationAccess.denied)
            : null,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final done = appToneStyle(context, AppTone.success).solid;
    final name = paperPartName(context, part);
    final bytes = draft.picture(part);
    final height = (width / 1.586).clamp(80.0, 190.0);
    return FormField<bool>(
      validator: (_) => draft.picture(part) == null
          ? AppLocalization.get(
              context,
              'papers_picture_missing',
            ).replaceFirst('{name}', name)
          : null,
      builder: (field) {
        final server = draft.problemPart == part ? draft.problem : '';
        final wrong = server.isNotEmpty || (field.hasError && bytes == null);
        final color = wrong
            ? scheme.error
            : bytes == null
            ? scheme.primary
            : done;
        final onTap = enabled ? () => _press(context) : null;
        return Semantics(
          button: true,
          label: [
            name,
            AppLocalization.get(
              context,
              bytes == null ? 'papers_tile_empty' : 'papers_tile_done',
            ),
            if (server.isNotEmpty) server,
          ].join('. '),
          excludeSemantics: true,
          onTap: onTap,
          child: CustomPaint(
            foregroundPainter: _BorderPainter(
              color: bytes == null && !wrong ? scheme.outline : color,
              dashed: bytes == null && !wrong,
            ),
            child: Material(
              color: scheme.surfaceContainerLow,
              borderRadius: BorderRadius.circular(AppRadius.xl),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: onTap,
                child: Padding(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  child: Column(
                    children: [
                      SizedBox(
                        height: height * 0.78,
                        width: double.infinity,
                        child: bytes == null
                            ? Icon(Icons.photo_camera, size: 38, color: color)
                            : _face(context, bytes, height),
                      ),
                      const SizedBox(height: AppSpacing.sm),
                      Text.rich(
                        TextSpan(
                          children: [
                            TextSpan(
                              text: AppLocalization.get(
                                context,
                                '${bytes == null ? 'paper_take' : 'paper_side'}_${_sideOf(part)}',
                              ),
                            ),
                            if (bytes != null && !wrong)
                              WidgetSpan(
                                alignment: PlaceholderAlignment.middle,
                                child: Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    start: AppSpacing.xs,
                                  ),
                                  child: Icon(
                                    Icons.check,
                                    size: 18,
                                    color: color,
                                  ),
                                ),
                              ),
                          ],
                        ),
                        textAlign: TextAlign.center,
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w800,
                          color: color,
                        ),
                      ),
                      if (server.isNotEmpty) ...[
                        const SizedBox(height: AppSpacing.xs),
                        Text(
                          server,
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.error,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _face(BuildContext context, Uint8List bytes, double height) =>
      ClipRRect(
        borderRadius: BorderRadius.circular(AppRadius.sm),
        child: Image(
          image: sizedPicture(
            context,
            MemoryImage(bytes),
            width: width,
            height: height,
          ),
          fit: BoxFit.cover,
          errorBuilder: (_, _, _) =>
              const Icon(Icons.broken_image_outlined, size: 38),
        ),
      );
}

/// The picture large, to read what is on it.
void showPaper(BuildContext context, Uint8List bytes) => showDialog<void>(
  context: context,
  builder: (_) => Dialog(
    insetPadding: const EdgeInsets.all(12),
    child: InteractiveViewer(child: Image.memory(bytes)),
  ),
);

/// Dashed around an empty place, solid around a picture.
class _BorderPainter extends CustomPainter {
  const _BorderPainter({required this.color, required this.dashed});

  final Color color;
  final bool dashed;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    final border = RRect.fromRectAndRadius(
      (Offset.zero & size).deflate(1),
      const Radius.circular(AppRadius.xl),
    );
    if (!dashed) {
      canvas.drawRRect(border, paint);
      return;
    }
    for (final line in (Path()..addRRect(border)).computeMetrics()) {
      for (var at = 0.0; at < line.length; at += 11) {
        canvas.drawPath(line.extractPath(at, at + 6), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_BorderPainter old) =>
      old.color != color || old.dashed != dashed;
}

/// «عم تنبعت… 40%», with a bar that moves.
class PapersProgress extends StatelessWidget {
  const PapersProgress({super.key, required this.value});

  /// From 0 to 1.
  final double value;

  @override
  Widget build(BuildContext context) => Column(
    key: const Key('papersProgress'),
    crossAxisAlignment: CrossAxisAlignment.stretch,
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        AppLocalization.get(
          context,
          // All of it went out: the server is saving it.
          value >= 1 ? 'papers_sending_last' : 'papers_sending',
        ).replaceFirst('{percent}', '${(value * 100).floor()}'),
        style: Theme.of(context).textTheme.bodyMedium,
      ),
      const SizedBox(height: AppSpacing.sm),
      ClipRRect(
        borderRadius: BorderRadius.circular(AppRadius.pill),
        child: LinearProgressIndicator(
          value: value >= 1 ? null : value,
          minHeight: 8,
        ),
      ),
    ],
  );
}

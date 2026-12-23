import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'ui/app_button_loading_indicator.dart';
import 'ui/app_tone.dart';

/// The parts of the driver's home (the look the owner approved 2026-12-23):
/// everything on one screen, and one big button in the same place at the
/// bottom whose words follow what the driver should do now.

/// Receiving orders or not; the whole strip is the switch.
class DriverAvailabilityStrip extends StatelessWidget {
  final bool available;
  final bool updating;
  final ValueChanged<bool> onChanged;

  const DriverAvailabilityStrip({
    super.key,
    required this.available,
    required this.updating,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(
      context,
      available ? AppTone.success : AppTone.neutral,
    );
    String t(String key) => AppLocalization.get(context, key);
    final title = t(
      available ? 'availability_on_title' : 'availability_off_title',
    );
    final status = t(
      available ? 'availability_on_short' : 'availability_off_short',
    );
    return Semantics(
      button: true,
      toggled: available,
      enabled: !updating,
      label: '${t('availability_title')}. $title. $status',
      excludeSemantics: true,
      child: Material(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.xl),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: const Key('providerAvailabilityToggle'),
          onTap: updating ? null : () => onChanged(!available),
          child: Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              AppSpacing.lg,
              AppSpacing.xs,
              AppSpacing.md,
              AppSpacing.xs,
            ),
            child: Row(
              children: [
                Icon(
                  available
                      ? Icons.check_circle_rounded
                      : Icons.pause_circle_rounded,
                  color: tone.solid,
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    title,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      color: tone.foreground,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                // Visual state only; the whole strip is the tap target.
                ExcludeSemantics(
                  child: IgnorePointer(
                    child: Switch(
                      activeTrackColor: tone.solid,
                      activeThumbColor: tone.onSolid,
                      value: available,
                      onChanged: updating ? null : (_) {},
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// What is going on now: one card, coloured by the state.
class DriverNowCard extends StatelessWidget {
  final AppTone? tone;
  final String title;

  /// A big number before the title (new orders).
  final int? count;
  final List<Widget> children;

  const DriverNowCard({
    super.key,
    required this.title,
    this.tone,
    this.count,
    this.children = const [],
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final style = tone == null ? null : appToneStyle(context, tone!);
    final text = style?.foreground ?? scheme.onSurface;
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          header: true,
          child: Text(
            title,
            style: theme.textTheme.headlineSmall?.copyWith(
              color: text,
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
        for (final child in children) ...[
          const SizedBox(height: AppSpacing.sm),
          child,
        ],
      ],
    );
    return Container(
      constraints: const BoxConstraints(minHeight: 132),
      alignment: AlignmentDirectional.centerStart,
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: style?.background ?? scheme.surfaceContainerLow,
        borderRadius: BorderRadius.circular(AppRadius.xl),
        border: Border.all(color: style?.border ?? scheme.outlineVariant),
      ),
      child: DefaultTextStyle.merge(
        style: theme.textTheme.bodyLarge?.copyWith(color: text, height: 1.5),
        child: count == null
            ? body
            : MergeSemantics(
                child: Row(
                  children: [
                    Text(
                      '$count',
                      style: theme.textTheme.displayMedium?.copyWith(
                        color: style?.solid,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(width: AppSpacing.lg),
                    Expanded(child: body),
                  ],
                ),
              ),
      ),
    );
  }
}

/// A place on the delivery's way: where from, or where to.
class DriverPlaceLine extends StatelessWidget {
  final IconData icon;
  final String text;

  const DriverPlaceLine({super.key, required this.icon, required this.text});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      children: [
        Icon(icon, color: theme.colorScheme.primary),
        const SizedBox(width: AppSpacing.sm),
        Expanded(
          child: Text(
            text,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    );
  }
}

/// One of the three counts; a tap opens its list. Coloured only when there
/// is something in it.
class DriverCountTile extends StatelessWidget {
  final Key tapKey;
  final int count;
  final String label;
  final String semanticTitle;
  final AppTone tone;
  final bool loading;
  final VoidCallback onTap;

  const DriverCountTile({
    super.key,
    required this.tapKey,
    required this.count,
    required this.label,
    required this.semanticTitle,
    required this.tone,
    required this.onTap,
    this.loading = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final style = appToneStyle(context, count > 0 ? tone : AppTone.neutral);
    return Semantics(
      button: true,
      label: '$semanticTitle: $count',
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: style.background,
        borderRadius: BorderRadius.circular(AppRadius.xl),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: tapKey,
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: AppSpacing.xs,
              vertical: AppSpacing.lg,
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                // The number keeps its place while its list loads.
                Stack(
                  alignment: Alignment.center,
                  children: [
                    Visibility.maintain(
                      visible: !loading,
                      child: Text(
                        '$count',
                        style: theme.textTheme.headlineLarge?.copyWith(
                          color: style.solid,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    if (loading) const AppButtonLoadingIndicator(size: 24),
                  ],
                ),
                const SizedBox(height: AppSpacing.xxs),
                Text(
                  label,
                  textAlign: TextAlign.center,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: style.foreground,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The one big button, always in the same place above the navigation. With
/// no [onPressed] it only says what the driver is waiting for.
class DriverMainAction extends StatelessWidget {
  final Key? buttonKey;
  final String label;
  final IconData? icon;
  final AppTone tone;
  final bool busy;
  final VoidCallback? onPressed;

  const DriverMainAction({
    super.key,
    required this.label,
    this.buttonKey,
    this.icon,
    this.tone = AppTone.primary,
    this.busy = false,
    this.onPressed,
  });

  static const double height = 60;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final style = appToneStyle(context, tone);
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(AppRadius.xl),
    );
    if (onPressed == null) {
      return Container(
        key: buttonKey,
        constraints: const BoxConstraints(minHeight: height),
        alignment: Alignment.center,
        padding: const EdgeInsets.all(AppSpacing.sm),
        decoration: ShapeDecoration(
          color: scheme.surfaceContainerHigh,
          shape: shape,
        ),
        child: Text(
          label,
          textAlign: TextAlign.center,
          style: theme.textTheme.titleMedium?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
      );
    }
    final primary = tone == AppTone.primary;
    return FilledButton(
      key: buttonKey,
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(height),
        shape: shape,
        backgroundColor: primary ? scheme.primary : style.solid,
        foregroundColor: primary ? scheme.onPrimary : style.onSolid,
        textStyle: theme.textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w800,
        ),
      ),
      onPressed: busy ? null : onPressed,
      child: busy
          ? const AppButtonLoadingIndicator()
          : Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                if (icon != null) ...[
                  Icon(icon, size: 26),
                  const SizedBox(width: AppSpacing.sm),
                ],
                Flexible(child: Text(label, textAlign: TextAlign.center)),
              ],
            ),
    );
  }
}

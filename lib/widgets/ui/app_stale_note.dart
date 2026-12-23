import 'package:flutter/material.dart';

import '../../services/localization_service.dart';
import '../../services/theme_service.dart';
import 'app_tone.dart';

/// A thin line over a list whose last refresh failed: what is shown is the
/// last answer, not an empty or a new one. A tap tries again.
class AppStaleNote extends StatelessWidget {
  const AppStaleNote({super.key, required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.warning);
    return Semantics(
      liveRegion: true,
      child: Material(
        color: tone.background,
        child: InkWell(
          key: const Key('staleNoteRetry'),
          onTap: onRetry,
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minHeight: AppSizes.minTouchTarget,
            ),
            child: Padding(
              padding: const EdgeInsetsDirectional.symmetric(
                horizontal: AppSpacing.lg,
                vertical: AppSpacing.xs,
              ),
              child: Row(
                children: [
                  Icon(
                    Icons.cloud_off_outlined,
                    size: AppSizes.iconSm,
                    color: tone.foreground,
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Text(
                      AppLocalization.get(context, 'stale_note'),
                      style: Theme.of(
                        context,
                      ).textTheme.bodySmall?.copyWith(color: tone.foreground),
                    ),
                  ),
                  Icon(
                    Icons.refresh,
                    size: AppSizes.iconSm,
                    color: tone.foreground,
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

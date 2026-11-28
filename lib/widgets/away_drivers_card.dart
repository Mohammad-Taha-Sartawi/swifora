import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import '../services/user_service.dart';
import 'brand/swifora_brand.dart';
import 'ui/app_tone.dart';

/// The customer's home: how many drivers are registered in the customer's
/// governorate and, under it, how many of them are in other governorates
/// right now (one row per governorate). Shown only when some are elsewhere.
class AwayDriversCard extends StatelessWidget {
  const AwayDriversCard({super.key, required this.summary});

  final AwayDriversSummary summary;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final arabic = Localizations.localeOf(context).languageCode == 'ar';
    final total = AppLocalization.get(context, 'away_drivers_total')
        .replaceAll('%d', '${summary.total}')
        .replaceAll('%s', summary.homeDisplayName(arabic));
    final elsewhere = AppLocalization.get(
      context,
      'away_drivers_now_elsewhere',
    );

    String row(AwayGovernorate g) => AppLocalization.get(
      context,
      'away_drivers_row',
    ).replaceAll('%d', '${g.count}');

    return Semantics(
      container: true,
      label: [
        AppLocalization.get(context, 'away_drivers_title'),
        total,
        elsewhere,
        for (final g in summary.away) '${g.displayName(arabic)}: ${row(g)}',
      ].join('. '),
      excludeSemantics: true,
      child: SwiforaCard(
        key: const Key('awayDriversCard'),
        color: appToneStyle(
          context,
          AppTone.info,
        ).background.withValues(alpha: 0.55),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const SwiforaIconTile(
                  icon: Icons.groups_2_outlined,
                  tone: AppTone.info,
                  size: 52,
                ),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        AppLocalization.get(context, 'away_drivers_title'),
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.xxs),
                      Text(
                        total,
                        key: const Key('awayDriversTotal'),
                        style: theme.textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: AppSpacing.sm),
                SwiforaCountChip(count: summary.total, tone: AppTone.info),
              ],
            ),
            const SizedBox(height: AppSpacing.md),
            Text(
              elsewhere,
              style: theme.textTheme.labelLarge?.copyWith(
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: AppSpacing.xs),
            for (final g in summary.away)
              Padding(
                key: Key('awayDriversRow:${g.governorate}'),
                padding: const EdgeInsetsDirectional.only(
                  bottom: AppSpacing.xs,
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.place_outlined,
                      size: AppSizes.iconSm,
                      color: theme.colorScheme.primary,
                    ),
                    const SizedBox(width: AppSpacing.xs),
                    Expanded(
                      child: Text(
                        g.displayName(arabic),
                        style: theme.textTheme.bodyMedium,
                      ),
                    ),
                    Text(
                      row(g),
                      style: theme.textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              AppLocalization.get(context, 'away_drivers_hint'),
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

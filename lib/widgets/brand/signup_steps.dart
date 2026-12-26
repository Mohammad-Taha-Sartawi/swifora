// The look of a sign-up in steps (owner's pick «ب», 2026-12-22), shared by
// the customer's and the driver's sign-up (login_screen.dart) and the
// store's (store_register_screen.dart): a top with the logo and the title
// over a quieter city, a card, the step's name with «الخطوة 1 من 3» and a
// bar, and «السابق» beside the step's main button.
import 'package:flutter/material.dart';

import '../../services/localization_service.dart';
import '../../services/theme_service.dart';
import 'login_city_backdrop.dart';
import 'swifora_brand.dart';

/// The top of a sign-up: a back button, an optional [trailing] (the
/// language), and the logo with [title] and [subtitle].
class SignupStepsHeader extends StatelessWidget {
  final String title;
  final String subtitle;

  /// Null while the account is being sent.
  final VoidCallback? onBack;
  final Key backKey;
  final Widget? trailing;

  const SignupStepsHeader({
    super.key = const Key('signupHeader'),
    required this.title,
    required this.subtitle,
    required this.onBack,
    this.backKey = const Key('signupBack'),
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final dark = theme.brightness == Brightness.dark;
    final top = MediaQuery.paddingOf(context).top;
    return SizedBox(
      height: top + 210,
      child: Stack(
        children: [
          const Positioned.fill(child: LoginCityBackdrop(faded: true)),
          PositionedDirectional(
            top: top + AppSpacing.md,
            start: AppSpacing.md,
            child: IconButton(
              key: backKey,
              tooltip: AppLocalization.get(context, 'back'),
              onPressed: onBack,
              style: IconButton.styleFrom(
                backgroundColor: scheme.surfaceContainerLow,
                side: BorderSide(color: scheme.outlineVariant),
                fixedSize: const Size(48, 48),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              icon: const Icon(Icons.arrow_back),
            ),
          ),
          if (trailing != null)
            PositionedDirectional(
              top: top + AppSpacing.md,
              end: AppSpacing.md,
              child: trailing!,
            ),
          PositionedDirectional(
            top: top + 82,
            start: AppSpacing.lg,
            end: AppSpacing.lg,
            child: Row(
              children: [
                DecoratedBox(
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(18),
                    border: dark
                        ? Border.all(
                            color: scheme.primary.withValues(alpha: 0.45),
                            width: 1.5,
                          )
                        : null,
                  ),
                  child: const Padding(
                    padding: EdgeInsets.all(2),
                    child: SwiforaMark(size: 52, tile: true),
                  ),
                ),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.headlineSmall?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      Text(
                        subtitle,
                        style: theme.textTheme.bodyLarge?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The card under the top, with its shadow.
class SignupCard extends StatelessWidget {
  final Widget child;

  const SignupCard({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final dark = theme.brightness == Brightness.dark;
    return Container(
      padding: const EdgeInsets.all(AppSpacing.md + 2),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLow,
        borderRadius: BorderRadius.circular(26),
        border: Border.all(color: scheme.outlineVariant),
        boxShadow: [
          BoxShadow(
            color: scheme.shadow.withValues(alpha: dark ? 0.35 : 0.08),
            blurRadius: 34,
            offset: const Offset(0, 14),
          ),
        ],
      ),
      child: child,
    );
  }
}

/// «معلوماتك · الخطوة 1 من 3» and a bar of the steps.
class SignupProgress extends StatelessWidget {
  final String stepName;

  /// From 0.
  final int index;
  final int total;

  const SignupProgress({
    super.key = const Key('signupProgress'),
    required this.stepName,
    required this.index,
    required this.total,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final count = AppLocalization.get(
      context,
      'signup_step_of',
    ).replaceAll('{n}', '${index + 1}').replaceAll('{total}', '$total');
    return Semantics(
      container: true,
      label: '$stepName. $count',
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // One under the other where large words leave no room beside.
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: AppSpacing.sm,
            children: [
              Text(
                stepName,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              Text(
                count,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Row(
            children: [
              for (var i = 0; i < total; i++) ...[
                if (i > 0) const SizedBox(width: AppSpacing.xs),
                Expanded(
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 200),
                    height: 6,
                    decoration: BoxDecoration(
                      color: i <= index
                          ? scheme.primary
                          : scheme.outlineVariant,
                      borderRadius: BorderRadius.circular(3),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}

/// The step's main button, with «السابق» beside it when [onPrevious] is
/// given (after the first step).
class SignupStepButtons extends StatelessWidget {
  final Widget primary;
  final VoidCallback? onPrevious;

  const SignupStepButtons({super.key, required this.primary, this.onPrevious});

  @override
  Widget build(BuildContext context) {
    if (onPrevious == null) return primary;
    return Row(
      children: [
        Expanded(
          child: OutlinedButton(
            key: const Key('signupPrevious'),
            onPressed: onPrevious,
            style: OutlinedButton.styleFrom(
              minimumSize: const Size.fromHeight(52),
            ),
            child: Text(AppLocalization.get(context, 'signup_previous')),
          ),
        ),
        const SizedBox(width: AppSpacing.sm),
        Expanded(flex: 2, child: primary),
      ],
    );
  }
}

/// «التالي ←».
class SignupNextButton extends StatelessWidget {
  final VoidCallback onPressed;

  const SignupNextButton({
    super.key = const Key('signupNext'),
    required this.onPressed,
  });

  @override
  Widget build(BuildContext context) {
    return ElevatedButton(
      onPressed: onPressed,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(AppLocalization.get(context, 'signup_next')),
          const SizedBox(width: AppSpacing.sm),
          const Icon(Icons.arrow_forward_rounded, size: AppSizes.iconMd),
        ],
      ),
    );
  }
}

import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/location_service.dart';
import '../services/theme_service.dart';
import '../services/user_service.dart';
import 'ui/app_confirm_dialog.dart';
import 'ui/app_feedback.dart';
import 'ui/app_tone.dart';

/// The driver's switch for "receive orders while I am in other
/// governorates". Turning it on first asks for consent to the GPS use (it
/// increases battery use), then for the location permission; only then is
/// the choice saved. Turning it off needs no question.
class CrossGovernorateCard extends StatefulWidget {
  const CrossGovernorateCard({
    super.key,
    required this.token,
    required this.initialEnabled,
    this.onChanged,
    this.userService,
    this.requestAccess = LocationService.ensureAccess,
    this.openSettings = LocationService.openSettingsFor,
  });

  final String token;
  final bool initialEnabled;
  final ValueChanged<bool>? onChanged;
  final UserService? userService;
  final Future<LocationAccess> Function() requestAccess;
  final Future<void> Function(LocationAccess) openSettings;

  @override
  State<CrossGovernorateCard> createState() => _CrossGovernorateCardState();
}

class _CrossGovernorateCardState extends State<CrossGovernorateCard> {
  late bool _enabled = widget.initialEnabled;
  late final UserService _userService = widget.userService ?? UserService();
  bool _saving = false;

  @override
  void didUpdateWidget(covariant CrossGovernorateCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialEnabled != widget.initialEnabled && !_saving) {
      _enabled = widget.initialEnabled;
    }
  }

  Future<void> _setEnabled(bool value) async {
    if (_saving) return;
    if (value) {
      final agreed = await showAppConfirmDialog(
        context,
        title: AppLocalization.get(context, 'cross_gov_consent_title'),
        message: AppLocalization.get(context, 'cross_gov_consent_message'),
        confirmLabel: AppLocalization.get(context, 'cross_gov_consent_allow'),
        cancelLabel: AppLocalization.get(context, 'cancel'),
      );
      if (!agreed || !mounted) return;

      setState(() => _saving = true);
      final access = await widget.requestAccess();
      if (!mounted) return;
      if (access != LocationAccess.granted) {
        setState(() => _saving = false);
        AppFeedback.error(
          context,
          AppLocalization.get(
            context,
            access == LocationAccess.serviceDisabled
                ? 'cross_gov_service_disabled'
                : 'cross_gov_permission_denied',
          ),
          actionLabel: AppLocalization.get(context, 'open_settings'),
          onAction: () => widget.openSettings(access),
        );
        return;
      }
    }

    final previous = _enabled;
    setState(() {
      _enabled = value;
      _saving = true;
    });
    try {
      final saved = await _userService.setCrossGovernorate(
        widget.token,
        value,
        batteryConsent: value,
      );
      if (!mounted) return;
      setState(() => _enabled = saved);
      widget.onChanged?.call(saved);
      AppFeedback.success(
        context,
        AppLocalization.get(
          context,
          saved ? 'cross_gov_enabled' : 'cross_gov_disabled',
        ),
      );
    } catch (_) {
      if (!mounted) return;
      setState(() => _enabled = previous);
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'cross_gov_failed'),
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = appToneStyle(
      context,
      _enabled ? AppTone.info : AppTone.neutral,
    );
    final title = AppLocalization.get(context, 'cross_gov_title');

    return Semantics(
      container: true,
      label: title,
      child: Container(
        key: const Key('crossGovernorateCard'),
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        decoration: BoxDecoration(
          color: tone.background,
          borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
          border: Border.all(color: tone.border, width: _enabled ? 1.5 : 1),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              Icons.share_location_rounded,
              color: tone.foreground,
              size: AppSizes.iconLg,
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: tone.foreground,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xs),
                  Text(
                    AppLocalization.get(context, 'cross_gov_subtitle'),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                      height: 1.45,
                    ),
                  ),
                  if (_saving) ...[
                    const SizedBox(height: AppSpacing.sm),
                    Text(
                      AppLocalization.get(context, 'cross_gov_saving'),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: tone.foreground,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            Switch(
              key: const Key('crossGovernorateSwitch'),
              value: _enabled,
              onChanged: _saving ? null : _setEnabled,
            ),
          ],
        ),
      ),
    );
  }
}

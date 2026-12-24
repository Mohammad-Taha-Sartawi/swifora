import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/location_service.dart';
import '../services/theme_service.dart';
import '../services/user_service.dart';
import 'ui/app_confirm_dialog.dart';
import 'ui/app_feedback.dart';
import 'ui/app_tone.dart';

/// The driver's switch for "receive orders while I am in other
/// governorates", shown right under the governorate-level switch and built
/// the same way.
///
/// Turning it on first explains that the app collects the location with GPS
/// every 10 minutes, even when closed, for orders from customers of the
/// driver's governorate, and that it uses battery; after the driver agrees,
/// the location permission must be "all the time". Only then is it saved.
/// Turning it off first says what the driver gives up.
class CrossGovernorateCard extends StatefulWidget {
  const CrossGovernorateCard({
    super.key,
    required this.token,
    required this.initialEnabled,
    required this.governorateName,
    this.forbiddenReason,
    this.onChanged,
    this.userService,
    this.requestAccess = _requestBackgroundAccess,
    this.openSettings = LocationService.openSettingsFor,
  });

  final String token;
  final bool initialEnabled;

  /// Why the team forbids it for this driver; null while it may be used.
  /// The switch is then off and does not move.
  final String? forbiddenReason;

  /// The driver's own governorate, named in the messages.
  final String governorateName;
  final ValueChanged<bool>? onChanged;
  final UserService? userService;
  final Future<LocationAccess> Function() requestAccess;
  final Future<void> Function(LocationAccess) openSettings;

  static Future<LocationAccess> _requestBackgroundAccess() =>
      LocationService.ensureAccess(background: true);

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

  String get _governorate => widget.governorateName.trim().isEmpty
      ? AppLocalization.get(context, 'your_governorate')
      : widget.governorateName.trim();

  String _text(String key) =>
      AppLocalization.get(context, key).replaceAll('%s', _governorate);

  /// iPhone asks "all the time" only in its Settings, never in a prompt.
  static bool get _onIos =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  Future<void> _setEnabled(bool value) async {
    if (_saving) return;
    if (value) {
      final agreed = await showAppConfirmDialog(
        context,
        title: _text('cross_gov_consent_title'),
        message: _text(
          _onIos
              ? 'cross_gov_consent_message_ios'
              : 'cross_gov_consent_message',
        ),
        confirmLabel: _text('cross_gov_consent_allow'),
        cancelLabel: _text('cancel'),
      );
      if (!agreed || !mounted) return;

      setState(() => _saving = true);
      final access = await widget.requestAccess();
      if (!mounted) return;
      if (access != LocationAccess.granted) {
        setState(() => _saving = false);
        AppFeedback.error(
          context,
          _text(switch (access) {
            LocationAccess.serviceDisabled => 'cross_gov_service_disabled',
            LocationAccess.foregroundOnly when _onIos =>
              'cross_gov_foreground_only_ios',
            LocationAccess.foregroundOnly => 'cross_gov_foreground_only',
            _ => 'cross_gov_permission_denied',
          }),
          actionLabel: _text('open_settings'),
          onAction: () => widget.openSettings(access),
        );
        return;
      }
    } else {
      final confirmed = await showAppConfirmDialog(
        context,
        title: _text('cross_gov_disable_title'),
        message: _text('cross_gov_disable_message'),
        confirmLabel: _text('cross_gov_disable_confirm'),
        cancelLabel: _text('cancel'),
        destructive: true,
      );
      if (!confirmed || !mounted) return;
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
        _text(saved ? 'cross_gov_enabled' : 'cross_gov_disabled'),
      );
    } catch (error) {
      if (!mounted) return;
      // Forbidden by the team this moment: off, with its reason.
      final forbidden = error is OutsideForbidden;
      setState(() => _enabled = forbidden ? false : previous);
      AppFeedback.error(
        context,
        forbidden && error.message.isNotEmpty
            ? error.message
            : _text('cross_gov_failed'),
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  bool get _forbidden => widget.forbiddenReason != null;

  /// What the card is for, or that the team forbids it and why.
  String get _subtitle {
    if (!_forbidden) return _text('cross_gov_subtitle');
    final reason = widget.forbiddenReason!.trim();
    return [
      _text('cross_gov_forbidden'),
      if (reason.isNotEmpty)
        _text('cross_gov_forbidden_reason').replaceAll('{reason}', reason),
    ].join(' ');
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final enabled = _enabled && !_forbidden;
    // The same look as the governorate-level switch above it.
    final tone = appToneStyle(
      context,
      enabled ? AppTone.warning : AppTone.neutral,
    );
    final title = _text('cross_gov_title');

    return Semantics(
      container: true,
      label: title,
      child: Container(
        key: const Key('crossGovernorateCard'),
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        decoration: BoxDecoration(
          color: tone.background,
          borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
          border: Border.all(color: tone.border, width: enabled ? 1.5 : 1),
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
                    _subtitle,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                      height: 1.45,
                    ),
                  ),
                  if (_saving) ...[
                    const SizedBox(height: AppSpacing.sm),
                    Text(
                      _text('cross_gov_saving'),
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
              value: enabled,
              onChanged: _saving || _forbidden ? null : _setEnabled,
            ),
          ],
        ),
      ),
    );
  }
}

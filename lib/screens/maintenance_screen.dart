import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_tone.dart';

/// Maintenance mode is on (services/maintenance_service.dart): a full page
/// above the whole app with the owner's message and "حاول مرة أخرى".
/// [onRetry] asks the server: true while it is still on, false once it is
/// over (the page then goes and the app is as it was), null without an
/// answer.
class MaintenanceScreen extends StatefulWidget {
  const MaintenanceScreen({
    super.key,
    required this.message,
    required this.onRetry,
  });

  /// The owner's message; empty for the app's own text.
  final String message;
  final Future<bool?> Function() onRetry;

  @override
  State<MaintenanceScreen> createState() => _MaintenanceScreenState();
}

enum _RetryResult { none, stillOn, noAnswer }

class _MaintenanceScreenState extends State<MaintenanceScreen> {
  bool _checking = false;
  _RetryResult _result = _RetryResult.none;

  Future<void> _retry() async {
    if (_checking) return;
    setState(() {
      _checking = true;
      _result = _RetryResult.none;
    });
    final on = await widget.onRetry();
    if (!mounted) return;
    setState(() {
      _checking = false;
      _result = on == null
          ? _RetryResult.noAnswer
          : on
          ? _RetryResult.stillOn
          : _RetryResult.none;
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.warning);
    final message = widget.message.trim().isEmpty
        ? AppLocalization.get(context, 'maintenance_default_message')
        : widget.message.trim();
    final resultKey = switch (_result) {
      _RetryResult.stillOn => 'maintenance_still_on',
      _RetryResult.noAnswer => 'maintenance_no_connection',
      _RetryResult.none => null,
    };
    return Material(
      key: const Key('maintenanceScreen'),
      color: theme.colorScheme.surface,
      child: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(AppSpacing.xl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                maxWidth: AppSizes.authMaxWidth,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 64,
                    height: 64,
                    decoration: BoxDecoration(
                      color: tone.background,
                      borderRadius: BorderRadius.circular(AppRadius.lg),
                    ),
                    child: Icon(
                      Icons.build_circle_outlined,
                      size: AppSizes.iconLg + 4,
                      color: tone.foreground,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  Semantics(
                    header: true,
                    child: Text(
                      AppLocalization.get(context, 'maintenance_title'),
                      textAlign: TextAlign.center,
                      style: theme.textTheme.headlineSmall?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  Text(
                    message,
                    key: const Key('maintenanceMessage'),
                    textAlign: TextAlign.center,
                    style: theme.textTheme.bodyLarge?.copyWith(height: 1.6),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  Text(
                    AppLocalization.get(context, 'maintenance_note'),
                    textAlign: TextAlign.center,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton.icon(
                      key: const Key('maintenanceRetryButton'),
                      onPressed: _checking ? null : _retry,
                      icon: _checking
                          ? const AppButtonLoadingIndicator()
                          : const Icon(Icons.refresh),
                      label: Text(
                        AppLocalization.get(context, 'maintenance_retry'),
                      ),
                    ),
                  ),
                  if (resultKey != null)
                    Padding(
                      padding: const EdgeInsets.only(top: AppSpacing.md),
                      child: Semantics(
                        liveRegion: true,
                        child: Text(
                          AppLocalization.get(context, resultKey),
                          key: Key('maintenanceResult_$resultKey'),
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            color: appToneStyle(
                              context,
                              resultKey == 'maintenance_still_on'
                                  ? AppTone.warning
                                  : AppTone.danger,
                            ).foreground,
                          ),
                        ),
                      ),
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

import 'dart:async';

import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/poll_gate.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_tone.dart';

/// The app was opened without internet while an account is signed in on this
/// phone (the owner, 2026-12-23): it says so, that the account is still in,
/// and goes in by itself as soon as the internet is back. The sign-in form
/// never shows for a network failure.
///
/// [serverAnswered]: the internet works and the server had a fault; the
/// words say that instead, and [onSignInAgain] offers the sign-in form.
class OfflineStartScreen extends StatefulWidget {
  const OfflineStartScreen({
    super.key,
    this.serverAnswered = false,
    this.checking = false,
    required this.onRetry,
    this.onSignInAgain,
  });

  final bool serverAnswered;

  /// An attempt is on its way.
  final bool checking;
  final VoidCallback onRetry;
  final VoidCallback? onSignInAgain;

  /// How often it tries by itself.
  static const retryEvery = Duration(seconds: 5);

  @override
  State<OfflineStartScreen> createState() => _OfflineStartScreenState();
}

class _OfflineStartScreenState extends State<OfflineStartScreen>
    with WidgetsBindingObserver {
  Timer? _timer;

  /// «جرّب مرة ثانية» was pressed: its attempt shows on the button, and what
  /// came of it under it. The automatic ones show nothing.
  bool _asked = false;
  bool _stillOff = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _timer = Timer.periodic(OfflineStartScreen.retryEvery, (_) {
      if (PollGate.appInForeground) _try();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _try();
  }

  @override
  void didUpdateWidget(OfflineStartScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.checking && !widget.checking && _asked) {
      _asked = false;
      _stillOff = true;
    }
  }

  void _try() {
    if (!widget.checking) widget.onRetry();
  }

  void _pressed() {
    setState(() {
      _asked = true;
      _stillOff = false;
    });
    _try();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodyMedium?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final answered = widget.serverAnswered;
    String t(String key) => AppLocalization.get(context, key);
    return Material(
      key: const Key('offlineStartScreen'),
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
                  SwiforaIconTile(
                    icon: answered
                        ? Icons.cloud_off_outlined
                        : Icons.wifi_off_rounded,
                    tone: AppTone.warning,
                    size: 88,
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  Semantics(
                    header: true,
                    child: Text(
                      t(answered ? 'offline_server_title' : 'offline_title'),
                      textAlign: TextAlign.center,
                      style: theme.textTheme.headlineSmall?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  Text(
                    t(answered ? 'offline_server_body' : 'offline_body'),
                    textAlign: TextAlign.center,
                    style: theme.textTheme.bodyLarge?.copyWith(height: 1.6),
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton.icon(
                      key: const Key('offlineRetryButton'),
                      onPressed: _asked ? null : _pressed,
                      icon: _asked
                          ? const AppButtonLoadingIndicator()
                          : const Icon(Icons.refresh),
                      label: Text(t('offline_retry')),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  Semantics(
                    liveRegion: _stillOff,
                    child: Text(
                      t(
                        !_stillOff
                            ? 'offline_auto'
                            : answered
                            ? 'offline_server_still'
                            : 'offline_still',
                      ),
                      key: const Key('offlineNote'),
                      textAlign: TextAlign.center,
                      style: _stillOff
                          ? muted?.copyWith(
                              color: appToneStyle(
                                context,
                                AppTone.danger,
                              ).foreground,
                            )
                          : muted,
                    ),
                  ),
                  if (answered && widget.onSignInAgain != null) ...[
                    const SizedBox(height: AppSpacing.md),
                    TextButton(
                      key: const Key('offlineSignInAgain'),
                      onPressed: widget.onSignInAgain,
                      child: Text(t('offline_sign_in_again')),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

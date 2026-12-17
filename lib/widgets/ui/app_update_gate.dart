import 'dart:async';

import 'package:flutter/material.dart';

import '../../services/app_update_service.dart';
import '../../services/localization_service.dart';
import '../../services/theme_service.dart';
import 'app_tone.dart';

/// Offers a newer version of the app from Google Play (the App Store on
/// iPhone), above every screen
/// (sign-in and homes alike). Asks the server when the app starts, when it
/// comes back to the foreground (at most every [recheckAfter]) and when an
/// update notice arrives by push.
///
/// An optional update is a message with "Update now" and "Later" ("Later"
/// hides that version for a day). A mandatory one covers the whole app
/// until it is updated: there is nothing to use behind it.
class AppUpdateGate extends StatefulWidget {
  const AppUpdateGate({
    super.key,
    required this.child,
    this.holdOptional = false,
    this.service,
  });

  final Widget child;

  /// While true (the saved session is being checked behind the logo), an
  /// optional update waits; a mandatory one does not.
  final bool holdOptional;

  final AppUpdateService? service;

  static const recheckAfter = Duration(minutes: 10);

  @override
  State<AppUpdateGate> createState() => _AppUpdateGateState();
}

class _AppUpdateGateState extends State<AppUpdateGate>
    with WidgetsBindingObserver {
  AppUpdateService get _service => widget.service ?? AppUpdateService.instance;

  StreamSubscription<void>? _requests;
  AppUpdateInfo? _info;
  bool _showOptional = false;
  bool _checking = false;
  bool _opening = false;
  bool _storeFailed = false;
  DateTime? _lastCheck;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _requests = _service.onCheckRequested.listen((_) => _check(force: true));
    WidgetsBinding.instance.addPostFrameCallback((_) => _check());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _requests?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    final last = _lastCheck;
    if (last == null ||
        DateTime.now().difference(last) >= AppUpdateGate.recheckAfter) {
      _check();
    }
  }

  /// [force]: a notice was just sent or tapped, so an optional update shows
  /// even if it was put off with "Later".
  Future<void> _check({bool force = false}) async {
    if (_checking) return;
    _checking = true;
    _lastCheck = DateTime.now();
    try {
      final info = await _service.check();
      var showOptional = false;
      if (info != null && !info.mandatory) {
        showOptional = force || !await _service.isSnoozed(info.versionCode);
      }
      if (!mounted) return;
      setState(() {
        _info = info;
        _showOptional = showOptional;
        _storeFailed = false;
      });
    } finally {
      _checking = false;
    }
  }

  Future<void> _later() async {
    final info = _info;
    setState(() => _showOptional = false);
    if (info != null) await _service.snooze(info.versionCode);
  }

  Future<void> _update() async {
    final info = _info;
    if (info == null || _opening) return;
    setState(() {
      _opening = true;
      _storeFailed = false;
    });
    final opened = await _service.openStore(info);
    if (!mounted) return;
    setState(() {
      _opening = false;
      _storeFailed = !opened;
    });
  }

  @override
  Widget build(BuildContext context) {
    final info = _info;
    Widget? cover;
    if (info != null && info.mandatory) {
      cover = _MandatoryUpdate(
        info: info,
        opening: _opening,
        storeFailed: _storeFailed,
        onUpdate: _update,
      );
    } else if (info != null && _showOptional && !widget.holdOptional) {
      cover = Stack(
        fit: StackFit.expand,
        children: [
          ModalBarrier(
            dismissible: false,
            color: Theme.of(context).colorScheme.scrim.withValues(alpha: 0.54),
          ),
          Center(
            child: _OptionalUpdate(
              info: info,
              opening: _opening,
              storeFailed: _storeFailed,
              onUpdate: _update,
              onLater: _later,
            ),
          ),
        ],
      );
    }
    // The app stays the first child either way, so it keeps its state when
    // the message comes and goes.
    return Stack(
      fit: StackFit.expand,
      children: [
        widget.child,
        if (cover != null) BlockSemantics(child: cover),
      ],
    );
  }
}

/// Texts that name the store: the App Store on iPhone.
String _storeText(BuildContext context, String key, String iosKey) =>
    AppLocalization.get(
      context,
      AppUpdateService.platformName == 'ios' ? iosKey : key,
    );

String _titleOf(BuildContext context, AppUpdateInfo info) => info.title.isEmpty
    ? AppLocalization.get(context, 'app_update_default_title')
    : info.title;

String _bodyOf(BuildContext context, AppUpdateInfo info) => info.body.isEmpty
    ? _storeText(
        context,
        'app_update_default_body',
        'app_update_default_body_ios',
      )
    : info.body;

class _UpdateIcon extends StatelessWidget {
  const _UpdateIcon();

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.primary);
    return Container(
      width: 56,
      height: 56,
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.lg),
      ),
      child: Icon(Icons.system_update_outlined, color: tone.foreground),
    );
  }
}

class _UpdateButton extends StatelessWidget {
  const _UpdateButton({required this.opening, required this.onUpdate});

  final bool opening;
  final VoidCallback onUpdate;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: double.infinity,
      child: ElevatedButton.icon(
        key: const Key('appUpdateNowButton'),
        onPressed: opening ? null : onUpdate,
        icon: const Icon(Icons.shop_outlined),
        label: Text(AppLocalization.get(context, 'app_update_now')),
      ),
    );
  }
}

class _StoreFailed extends StatelessWidget {
  const _StoreFailed();

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.danger);
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.sm),
      child: Text(
        _storeText(
          context,
          'app_update_store_failed',
          'app_update_store_failed_ios',
        ),
        key: const Key('appUpdateStoreFailed'),
        textAlign: TextAlign.center,
        style: Theme.of(
          context,
        ).textTheme.bodyMedium?.copyWith(color: tone.foreground),
      ),
    );
  }
}

class _OptionalUpdate extends StatelessWidget {
  const _OptionalUpdate({
    required this.info,
    required this.opening,
    required this.storeFailed,
    required this.onUpdate,
    required this.onLater,
  });

  final AppUpdateInfo info;
  final bool opening;
  final bool storeFailed;
  final VoidCallback onUpdate;
  final VoidCallback onLater;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return AlertDialog(
      key: const Key('appUpdateDialog'),
      icon: const Center(child: _UpdateIcon()),
      title: Text(
        _titleOf(context, info),
        textAlign: TextAlign.center,
        style: theme.textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w800,
        ),
      ),
      content: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.4,
        ),
        child: SingleChildScrollView(
          child: Text(
            _bodyOf(context, info),
            style: theme.textTheme.bodyLarge?.copyWith(height: 1.6),
          ),
        ),
      ),
      actions: [
        Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _UpdateButton(opening: opening, onUpdate: onUpdate),
            if (storeFailed) const _StoreFailed(),
            const SizedBox(height: AppSpacing.sm),
            SizedBox(
              width: double.infinity,
              child: TextButton(
                key: const Key('appUpdateLaterButton'),
                onPressed: onLater,
                child: Text(AppLocalization.get(context, 'app_update_later')),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _MandatoryUpdate extends StatelessWidget {
  const _MandatoryUpdate({
    required this.info,
    required this.opening,
    required this.storeFailed,
    required this.onUpdate,
  });

  final AppUpdateInfo info;
  final bool opening;
  final bool storeFailed;
  final VoidCallback onUpdate;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.warning);
    return Material(
      key: const Key('appUpdateRequired'),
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
                  const _UpdateIcon(),
                  const SizedBox(height: AppSpacing.lg),
                  Text(
                    _titleOf(context, info),
                    textAlign: TextAlign.center,
                    style: theme.textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  Text(
                    _bodyOf(context, info),
                    textAlign: TextAlign.center,
                    style: theme.textTheme.bodyLarge?.copyWith(height: 1.6),
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  Container(
                    padding: const EdgeInsets.all(AppSpacing.md),
                    decoration: BoxDecoration(
                      color: tone.background,
                      borderRadius: BorderRadius.circular(AppRadius.md),
                      border: Border.all(color: tone.border),
                    ),
                    child: Row(
                      children: [
                        Icon(Icons.info_outline, color: tone.foreground),
                        const SizedBox(width: AppSpacing.sm),
                        Expanded(
                          child: Text(
                            AppLocalization.get(
                              context,
                              'app_update_required_note',
                            ),
                            style: theme.textTheme.bodyMedium?.copyWith(
                              color: tone.foreground,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xl),
                  _UpdateButton(opening: opening, onUpdate: onUpdate),
                  if (storeFailed) const _StoreFailed(),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

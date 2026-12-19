import 'dart:async';

import 'package:flutter/material.dart';

import '../../services/localization_service.dart';
import '../../services/theme_service.dart';
import 'app_tone.dart';
import 'broadcast_popup.dart' show broadcastConfirmDelay;

/// The red window for what the user must not miss (the owner, 2026-12-16):
/// the account was frozen or deleted, a request was refused, the service
/// was stopped. A line at the bottom of the screen could go unseen, so it
/// is a window: red, in the middle, it cannot be closed by tapping outside
/// or with the back button, and «موافق» unlocks after [broadcastConfirmDelay]
/// (5 seconds, counted down on the button). Returns once the user pressed it.
Future<void> showImportantAlert(
  BuildContext context, {
  required String title,
  required String message,
  IconData icon = Icons.error_outline_rounded,
}) {
  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) =>
        _ImportantAlertDialog(title: title, message: message, icon: icon),
  );
}

class _ImportantAlertDialog extends StatefulWidget {
  final String title;
  final String message;
  final IconData icon;

  const _ImportantAlertDialog({
    required this.title,
    required this.message,
    required this.icon,
  });

  @override
  State<_ImportantAlertDialog> createState() => _ImportantAlertDialogState();
}

class _ImportantAlertDialogState extends State<_ImportantAlertDialog> {
  late int _secondsLeft = broadcastConfirmDelay.inSeconds;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return;
      setState(() => _secondsLeft -= 1);
      if (_secondsLeft <= 0) timer.cancel();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.danger);
    final locked = _secondsLeft > 0;
    final ok = AppLocalization.get(context, 'important_alert_ok');

    return PopScope(
      canPop: false,
      child: AlertDialog(
        key: const Key('importantAlert'),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          side: BorderSide(color: tone.solid, width: 2),
        ),
        icon: Center(
          child: Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              color: tone.background,
              borderRadius: BorderRadius.circular(AppRadius.lg),
            ),
            child: Icon(widget.icon, color: tone.foreground, size: 30),
          ),
        ),
        title: Text(
          widget.title,
          textAlign: TextAlign.center,
          style: theme.textTheme.titleLarge?.copyWith(
            fontWeight: FontWeight.w800,
            color: tone.solid,
          ),
        ),
        content: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * 0.45,
          ),
          child: SingleChildScrollView(
            child: Text(
              widget.message,
              style: theme.textTheme.bodyLarge?.copyWith(height: 1.6),
            ),
          ),
        ),
        actions: [
          SizedBox(
            width: double.infinity,
            child: ElevatedButton(
              key: const Key('importantAlertOkButton'),
              style: ElevatedButton.styleFrom(
                backgroundColor: tone.solid,
                foregroundColor: tone.onSolid,
              ),
              onPressed: locked ? null : () => Navigator.of(context).pop(),
              child: Text(
                locked
                    ? AppLocalization.get(context, 'broadcast_confirm_in')
                          .replaceFirst('%s', ok)
                          .replaceFirst('%d', '$_secondsLeft')
                    : ok,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The notices that open the red window when they arrive while the app is
/// open (socket 'notification_new'), with their icon: the team refused the
/// request to delete the account, or the service stopped for an unpaid
/// commission (a driver) or unpaid dues (a store). The notice also stays in
/// the notifications list and reaches the phone as a push.
const Map<String, IconData> importantNoticeIcons = {
  'account_deletion_declined': Icons.cancel_outlined,
  'commission_frozen': Icons.lock_outline_rounded,
  'store_billing_frozen': Icons.lock_outline_rounded,
};

/// Shows [importantNoticeIcons] notices in the red window, one after
/// another, on a home screen that calls [listenForImportantNotices].
mixin ImportantAlertHost<T extends StatefulWidget> on State<T> {
  StreamSubscription<Map<String, dynamic>>? _importantSub;
  final List<Map<String, dynamic>> _importantQueue = [];
  bool _importantShowing = false;

  /// A red window is on screen (screens that open by themselves wait).
  bool get isImportantAlertShowing => _importantShowing;

  void listenForImportantNotices(Stream<Map<String, dynamic>> notices) {
    _importantSub?.cancel();
    _importantSub = notices.listen((notice) {
      if (!importantNoticeIcons.containsKey(notice['type'])) return;
      _importantQueue.add(notice);
      unawaited(_showImportantNotices());
    });
  }

  Future<void> _showImportantNotices() async {
    if (_importantShowing) return;
    _importantShowing = true;
    try {
      while (_importantQueue.isNotEmpty && mounted) {
        final notice = _importantQueue.removeAt(0);
        final title = notice['title'];
        final body = notice['body'];
        await showImportantAlert(
          context,
          title: title is String ? title : '',
          message: body is String ? body : '',
          icon: importantNoticeIcons[notice['type']]!,
        );
      }
    } finally {
      _importantShowing = false;
    }
  }

  @override
  void dispose() {
    _importantSub?.cancel();
    super.dispose();
  }
}

import 'dart:async';

import 'package:flutter/material.dart';

import '../../models/notification_model.dart';
import '../../services/api_config.dart';
import '../../services/app_link_opener.dart';
import '../../services/localization_service.dart';
import '../../services/notification_service.dart';
import '../../services/theme_service.dart';
import 'app_tone.dart';

/// How long the confirm button of a broadcast pop-up stays locked, so the
/// message is read before it can be dismissed.
const broadcastConfirmDelay = Duration(seconds: 5);

/// Shows a message sent from the dashboard (to all drivers or customers) as a
/// pop-up on the home screen. It cannot be dismissed by tapping outside or
/// with the back button; the confirm button unlocks after
/// [broadcastConfirmDelay], and with it the message's own button when
/// [buttonLabel] is given. Returns once the user confirmed: true when it was
/// by the message's own button.
Future<bool> showBroadcastPopup(
  BuildContext context, {
  required String title,
  required String body,
  String image = '',
  String buttonLabel = '',
}) async {
  final opened = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _BroadcastDialog(
      title: title,
      body: body,
      image: image,
      buttonLabel: buttonLabel,
    ),
  );
  return opened ?? false;
}

/// The picture of a group message (when it has one) over its text.
class BroadcastContent extends StatelessWidget {
  final String image;
  final String body;
  final TextStyle? style;

  const BroadcastContent({
    super.key,
    required this.image,
    required this.body,
    this.style,
  });

  @override
  Widget build(BuildContext context) {
    final text = Text(body, style: style);
    if (image.isEmpty) return text;
    final scheme = Theme.of(context).colorScheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(AppRadius.md),
          // Its place is kept while it loads: the text does not jump.
          child: AspectRatio(
            aspectRatio: 1200 / 540,
            child: ColoredBox(
              color: scheme.surfaceContainerHighest,
              child: Image.network(
                ApiConfig.resolveMediaUrl(image),
                fit: BoxFit.contain,
                semanticLabel: AppLocalization.get(
                  context,
                  'broadcast_picture',
                ),
                errorBuilder: (_, _, _) => Icon(
                  Icons.image_not_supported_outlined,
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        text,
      ],
    );
  }
}

class _BroadcastDialog extends StatefulWidget {
  final String title;
  final String body;
  final String image;
  final String buttonLabel;

  const _BroadcastDialog({
    required this.title,
    required this.body,
    required this.image,
    required this.buttonLabel,
  });

  @override
  State<_BroadcastDialog> createState() => _BroadcastDialogState();
}

class _BroadcastDialogState extends State<_BroadcastDialog> {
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
    final tone = appToneStyle(context, AppTone.primary);
    final locked = _secondsLeft > 0;
    final confirm = AppLocalization.get(context, 'broadcast_confirm');

    return PopScope(
      canPop: false,
      child: AlertDialog(
        icon: Center(
          child: Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              color: tone.background,
              borderRadius: BorderRadius.circular(AppRadius.lg),
            ),
            child: Icon(Icons.campaign_outlined, color: tone.foreground),
          ),
        ),
        title: Text(
          widget.title,
          textAlign: TextAlign.center,
          style: theme.textTheme.titleLarge?.copyWith(
            fontWeight: FontWeight.w800,
          ),
        ),
        content: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * 0.45,
          ),
          child: SingleChildScrollView(
            child: BroadcastContent(
              image: widget.image,
              body: widget.body,
              style: theme.textTheme.bodyLarge?.copyWith(height: 1.6),
            ),
          ),
        ),
        actions: [
          if (widget.buttonLabel.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: AppSpacing.sm),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton(
                  key: const Key('broadcastOpenButton'),
                  onPressed: locked
                      ? null
                      : () => Navigator.of(context).pop(true),
                  child: Text(widget.buttonLabel, textAlign: TextAlign.center),
                ),
              ),
            ),
          SizedBox(
            width: double.infinity,
            child: ElevatedButton(
              key: const Key('broadcastConfirmButton'),
              onPressed: locked ? null : () => Navigator.of(context).pop(false),
              child: Text(
                locked
                    ? AppLocalization.get(context, 'broadcast_confirm_in')
                          .replaceFirst('%s', confirm)
                          .replaceFirst('%d', '$_secondsLeft')
                    : confirm,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Shows unconfirmed broadcast messages one after another on a home screen:
/// when the screen opens (messages sent while the app was closed) and when a
/// new one arrives live. Confirming stops the pop-up; the message stays
/// pinned in the notifications list until it expires (72 hours).
mixin BroadcastPopupHost<T extends StatefulWidget> on State<T> {
  final NotificationService _broadcastService = NotificationService();
  final Set<String> _confirmedBroadcasts = <String>{};
  bool _broadcastPopupOpen = false;
  bool _broadcastCheckAgain = false;
  bool _broadcastDialogShowing = false;

  /// A message pop-up is on screen: screens that open by themselves must
  /// wait, or they would cover it (the home calls them after
  /// [onBroadcastsConfirmed]).
  bool get isBroadcastDialogShowing => _broadcastDialogShowing;

  /// What a message's button can open from this home; without it, messages
  /// show no button.
  AppLinkOpener? get broadcastLinks => null;

  /// Called after the user confirmed one or more pop-ups (e.g. to refresh
  /// the notifications badge).
  void onBroadcastsConfirmed() {}

  Future<void> showPendingBroadcasts(String token) async {
    if (_broadcastPopupOpen) {
      _broadcastCheckAgain = true;
      return;
    }
    _broadcastPopupOpen = true;
    var confirmedAny = false;
    try {
      do {
        _broadcastCheckAgain = false;
        List<NotificationModel> notifications;
        try {
          notifications = await _broadcastService.getNotifications(token);
        } catch (_) {
          return; // Shown next time the home screen checks.
        }
        final pending =
            notifications
                .where(
                  (n) =>
                      n.type == 'broadcast' &&
                      !n.acknowledged &&
                      n.id.isNotEmpty &&
                      !_confirmedBroadcasts.contains(n.id),
                )
                .toList()
              // Oldest first, so messages read in the order they were sent.
              ..sort((a, b) => a.createdAt.compareTo(b.createdAt));

        for (final message in pending) {
          if (!mounted) return;
          final links = broadcastLinks;
          final canOpen =
              message.buttonLabel.isNotEmpty &&
              (links?.canOpen(message.link) ?? false);
          final bool opened;
          _broadcastDialogShowing = true;
          try {
            opened = await showBroadcastPopup(
              context,
              title: message.title,
              body: message.body,
              image: message.image,
              buttonLabel: canOpen ? message.buttonLabel : '',
            );
          } finally {
            _broadcastDialogShowing = false;
          }
          _confirmedBroadcasts.add(message.id);
          confirmedAny = true;
          if (opened && mounted) {
            unawaited(
              _broadcastService
                  .acknowledge(token, message.id)
                  .catchError((Object _) {}),
            );
            // What it opens covers the home: the messages after it wait for
            // the next check.
            links?.open(message.link);
            return;
          }
          try {
            await _broadcastService.acknowledge(token, message.id);
          } catch (_) {
            // Not shown again in this session; the server will offer it
            // again next session if the confirmation did not reach it.
          }
        }
      } while (_broadcastCheckAgain && mounted);
    } finally {
      _broadcastPopupOpen = false;
      if (confirmedAny && mounted) onBroadcastsConfirmed();
    }
  }
}

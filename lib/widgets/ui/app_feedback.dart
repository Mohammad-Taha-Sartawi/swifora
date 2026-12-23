import 'package:flutter/material.dart';
import '../../services/theme_service.dart';
import 'app_tone.dart';

abstract final class AppFeedback {
  static void success(BuildContext context, String message) {
    _show(context, message, AppTone.success, Icons.check_circle_outline);
  }

  /// An error; [actionLabel]/[onAction] add a button (e.g. open settings).
  /// [duration] keeps a long message (a list of fields, say) up longer.
  static void error(
    BuildContext context,
    String message, {
    String? actionLabel,
    VoidCallback? onAction,
    Duration? duration,
  }) {
    _show(
      context,
      message,
      AppTone.danger,
      Icons.error_outline,
      actionLabel: actionLabel,
      onAction: onAction,
      duration: duration,
    );
  }

  static void warning(
    BuildContext context,
    String message, {
    String? actionLabel,
    VoidCallback? onAction,
  }) {
    _show(
      context,
      message,
      AppTone.warning,
      Icons.warning_amber_outlined,
      actionLabel: actionLabel,
      onAction: onAction,
    );
  }

  /// A note; [actionLabel]/[onAction] add a button (e.g. open what changed),
  /// shown longer so there is time to press it.
  static void info(
    BuildContext context,
    String message, {
    String? actionLabel,
    VoidCallback? onAction,
  }) {
    _show(
      context,
      message,
      AppTone.info,
      Icons.info_outline,
      actionLabel: actionLabel,
      onAction: onAction,
    );
  }

  static void _show(
    BuildContext context,
    String message,
    AppTone tone,
    IconData icon, {
    String? actionLabel,
    VoidCallback? onAction,
    Duration? duration,
  }) {
    final messenger = ScaffoldMessenger.maybeOf(context);
    if (messenger == null) {
      return;
    }

    final toneStyle = appToneStyle(context, tone);
    final textStyle = Theme.of(
      context,
    ).textTheme.bodyMedium?.copyWith(color: toneStyle.foreground);

    messenger.showSnackBar(
      SnackBar(
        backgroundColor: toneStyle.background,
        duration:
            duration ??
            (onAction != null
                ? const Duration(seconds: 8)
                : const Duration(milliseconds: 4000)),
        content: Row(
          children: [
            Icon(icon, color: toneStyle.foreground, size: AppSizes.iconMd),
            const SizedBox(width: AppSpacing.md),
            Expanded(child: Text(message, style: textStyle)),
          ],
        ),
        action: actionLabel != null && onAction != null
            ? SnackBarAction(
                label: actionLabel,
                textColor: toneStyle.foreground,
                onPressed: onAction,
              )
            : null,
      ),
    );
  }
}

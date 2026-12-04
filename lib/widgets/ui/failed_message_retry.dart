import 'package:flutter/material.dart';

import '../../services/localization_service.dart';
import '../../services/theme_service.dart';

/// Under a message that failed to send: says so, and sends it again on tap.
class FailedMessageRetry extends StatelessWidget {
  const FailedMessageRetry({super.key, required this.color, this.onRetry});

  final Color color;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final label = AppLocalization.get(context, 'message_failed_retry');
    return Semantics(
      button: onRetry != null,
      label: label,
      excludeSemantics: true,
      child: InkWell(
        onTap: onRetry,
        borderRadius: BorderRadius.circular(AppRadius.sm),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: AppSizes.minTouchTarget),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.refresh, size: 16, color: color),
                const SizedBox(width: AppSpacing.xs),
                Flexible(
                  child: Text(
                    label,
                    style: TextStyle(color: color, fontSize: 12),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

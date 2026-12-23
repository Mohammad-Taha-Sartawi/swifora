import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'ui/app_tone.dart';

/// The driver's order while the customer is asked to confirm the delivery.
/// One finished without its code waits for the customer or the team (it
/// never completes by itself), and the driver may still type the code.
class AwaitingConfirmationBox extends StatelessWidget {
  const AwaitingConfirmationBox({
    super.key,
    required this.order,
    required this.onCode,
  });

  final Map<dynamic, dynamic> order;

  /// Opens the code box; null while a step is being sent.
  final VoidCallback? onCode;

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final tone = appToneStyle(context, AppTone.warning);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.sm),
        border: Border.all(color: tone.border),
      ),
      child: Column(
        children: [
          Text(
            t('awaiting_delivery_confirmation'),
            textAlign: TextAlign.center,
            style: TextStyle(
              fontWeight: FontWeight.bold,
              color: tone.foreground,
            ),
          ),
          if (order['customerMustConfirm'] == true) ...[
            const SizedBox(height: AppSpacing.xs),
            Text(
              t('awaiting_confirmation_no_code_note'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tone.foreground,
                height: 1.5,
              ),
            ),
          ],
          if (order['deliveryCodeRequired'] == true) ...[
            const SizedBox(height: AppSpacing.sm),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                key: const Key('codeWhileAwaiting'),
                onPressed: onCode,
                icon: const Icon(Icons.dialpad_rounded, size: 18),
                label: Text(t('awaiting_confirmation_type_code')),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

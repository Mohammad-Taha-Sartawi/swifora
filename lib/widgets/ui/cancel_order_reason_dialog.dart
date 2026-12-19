import 'package:flutter/material.dart';
import '../../services/localization_service.dart';

/// The reasons a customer can give for cancelling an order, as the codes the
/// server accepts (`POST /offers/:orderId/cancel` with `{reason}`).
const List<String> customerCancelReasons = [
  'changed_mind',
  'found_alternative',
  'driver_late',
  'other',
];

/// Asks the customer why they cancel, and to confirm it.
///
/// Returns the chosen reason code, or `null` when the customer keeps the
/// order. The confirm button stays disabled until a reason is picked.
/// [driverAssigned] is for an accepted order: the message then says the
/// driver will be told. [fromStore] is for an order a store prepared: the
/// store is told the reason, and it stays on the customer's account.
Future<String?> showCancelOrderReasonDialog(
  BuildContext context, {
  bool driverAssigned = false,
  bool fromStore = false,
}) {
  return showDialog<String>(
    context: context,
    builder: (dialogContext) {
      String? chosen;
      return StatefulBuilder(
        builder: (dialogContext, setDialogState) {
          final scheme = Theme.of(dialogContext).colorScheme;
          return AlertDialog(
            key: const Key('cancelOrderReasonDialog'),
            title: Text(AppLocalization.get(dialogContext, 'cancel_order')),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    AppLocalization.get(
                      dialogContext,
                      driverAssigned
                          ? 'cancel_order_accepted_confirm'
                          : 'cancel_order_confirm',
                    ),
                  ),
                  if (fromStore) ...[
                    const SizedBox(height: 8),
                    Text(
                      AppLocalization.get(dialogContext, 'cancel_order_store'),
                      key: const Key('cancelOrderStoreNote'),
                      style: TextStyle(
                        color: scheme.error,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                  const SizedBox(height: 12),
                  Text(
                    AppLocalization.get(dialogContext, 'cancel_reason_title'),
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 4),
                  for (final reason in customerCancelReasons)
                    Semantics(
                      selected: chosen == reason,
                      inMutuallyExclusiveGroup: true,
                      child: ListTile(
                        key: Key('cancelReason:$reason'),
                        contentPadding: EdgeInsets.zero,
                        minTileHeight: 48,
                        selected: chosen == reason,
                        leading: Icon(
                          chosen == reason
                              ? Icons.radio_button_checked
                              : Icons.radio_button_unchecked,
                        ),
                        title: Text(
                          AppLocalization.get(
                            dialogContext,
                            'cancel_reason_$reason',
                          ),
                        ),
                        onTap: () => setDialogState(() => chosen = reason),
                      ),
                    ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: Text(AppLocalization.get(dialogContext, 'keep_order')),
              ),
              ElevatedButton(
                key: const Key('confirmCancelOrder'),
                onPressed: chosen == null
                    ? null
                    : () => Navigator.pop(dialogContext, chosen),
                style: ElevatedButton.styleFrom(
                  backgroundColor: scheme.error,
                  foregroundColor: scheme.onError,
                ),
                child: Text(AppLocalization.get(dialogContext, 'cancel_order')),
              ),
            ],
          );
        },
      );
    },
  );
}

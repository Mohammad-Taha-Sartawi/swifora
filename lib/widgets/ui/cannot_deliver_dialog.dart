import 'package:flutter/material.dart';
import '../../services/localization_service.dart';

/// The reasons a driver can give for not delivering an order, as the codes
/// the server accepts (`POST /orders/:id/cannot-deliver` with `{reason}`).
const List<String> cannotDeliverReasons = [
  'customer_unreachable',
  'item_unavailable',
  'vehicle_breakdown',
  'other',
];

/// After the start the customer can also refuse it at the door; counted
/// against the customer once the store takes the goods back.
const List<String> cannotDeliverReasonsStarted = [
  'customer_refused',
  ...cannotDeliverReasons,
];

/// Asks the driver why they cannot deliver, and to confirm it.
///
/// Returns the chosen reason code, or `null` when the driver goes back.
/// [started]: the delivery already started, so this reports a problem to
/// the team instead of returning the order.
Future<String?> showCannotDeliverDialog(
  BuildContext context, {
  required bool started,
}) {
  return showDialog<String>(
    context: context,
    builder: (dialogContext) {
      String? chosen;
      return StatefulBuilder(
        builder: (dialogContext, setDialogState) {
          final scheme = Theme.of(dialogContext).colorScheme;
          return AlertDialog(
            key: const Key('cannotDeliverDialog'),
            title: Text(
              AppLocalization.get(
                dialogContext,
                started ? 'delivery_problem' : 'cannot_deliver',
              ),
            ),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    AppLocalization.get(
                      dialogContext,
                      started
                          ? 'delivery_problem_message'
                          : 'cannot_deliver_message',
                    ),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    AppLocalization.get(dialogContext, 'return_reason_title'),
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 4),
                  for (final reason
                      in started
                          ? cannotDeliverReasonsStarted
                          : cannotDeliverReasons)
                    Semantics(
                      selected: chosen == reason,
                      inMutuallyExclusiveGroup: true,
                      child: ListTile(
                        key: Key('returnReason:$reason'),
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
                            'return_reason_$reason',
                          ),
                        ),
                        onTap: () => setDialogState(() => chosen = reason),
                      ),
                    ),
                  if (chosen == 'customer_unreachable' ||
                      chosen == 'item_unavailable')
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(
                        AppLocalization.get(
                          dialogContext,
                          'cannot_deliver_chat_hint',
                        ),
                        key: const Key('cannotDeliverChatHint'),
                        style: TextStyle(color: scheme.primary, fontSize: 13),
                      ),
                    ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: Text(AppLocalization.get(dialogContext, 'back')),
              ),
              ElevatedButton(
                key: const Key('confirmCannotDeliver'),
                onPressed: chosen == null
                    ? null
                    : () => Navigator.pop(dialogContext, chosen),
                style: ElevatedButton.styleFrom(
                  backgroundColor: scheme.error,
                  foregroundColor: scheme.onError,
                ),
                child: Text(AppLocalization.get(dialogContext, 'send')),
              ),
            ],
          );
        },
      );
    },
  );
}

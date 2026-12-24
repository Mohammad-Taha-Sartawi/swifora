import 'package:flutter/material.dart';
import '../../services/localization_service.dart';
import '../../services/provider_service.dart' show CannotDeliverStatus;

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

/// The driver's answer: the reason code, and for «سبب آخر» what they wrote.
typedef CannotDeliverAnswer = ({String reason, String note});

/// The most the driver may write for «سبب آخر» (the server's limit).
const cannotDeliverNoteMax = 200;

/// «استعملته 1 من 3 خلال آخر 7 أيام», with the numbers the server sent; null
/// when it sent none.
String? cannotDeliverUse(BuildContext context, CannotDeliverStatus? status) {
  final (used, limit, days) = (status?.used, status?.limit, status?.days);
  if (used == null || limit == null || days == null) return null;
  final arabic = Localizations.localeOf(context).languageCode == 'ar';
  final period = arabic
      ? switch (days) {
          1 => 'يوم',
          2 => 'يومين',
          <= 10 => '$days أيام',
          _ => '$days يوماً',
        }
      : (days == 1 ? 'day' : '$days days');
  return AppLocalization.get(context, 'cannot_deliver_use')
      .replaceFirst('{used}', '$used')
      .replaceFirst('{limit}', '$limit')
      .replaceFirst('{days}', period);
}

/// Asks the driver why they cannot deliver, and to confirm it.
///
/// Returns the chosen reason (with the driver's words for «سبب آخر», which
/// must be written first: the owner, 2026-12-18), or `null` when the driver
/// goes back. [started]: the delivery already started, so this reports a
/// problem to the team instead of returning the order. [status]: how many
/// times are left, told with it.
Future<CannotDeliverAnswer?> showCannotDeliverDialog(
  BuildContext context, {
  required bool started,
  CannotDeliverStatus? status,
}) {
  final note = TextEditingController();
  return showDialog<CannotDeliverAnswer>(
    context: context,
    builder: (dialogContext) {
      String? chosen;
      return StatefulBuilder(
        builder: (dialogContext, setDialogState) {
          final scheme = Theme.of(dialogContext).colorScheme;
          final ready =
              chosen != null &&
              (chosen != 'other' || note.text.trim().isNotEmpty);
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
                  if (cannotDeliverUse(dialogContext, status) case final use?)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text(use, key: const Key('cannotDeliverUse')),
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
                  if (chosen == 'other')
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: TextField(
                        key: const Key('returnReasonNote'),
                        controller: note,
                        autofocus: true,
                        minLines: 2,
                        maxLines: 4,
                        maxLength: cannotDeliverNoteMax,
                        textInputAction: TextInputAction.newline,
                        decoration: InputDecoration(
                          hintText: AppLocalization.get(
                            dialogContext,
                            'return_reason_other_hint',
                          ),
                        ),
                        onChanged: (_) => setDialogState(() {}),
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
                onPressed: !ready
                    ? null
                    : () => Navigator.pop(dialogContext, (
                        reason: chosen!,
                        note: chosen == 'other' ? note.text.trim() : '',
                      )),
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

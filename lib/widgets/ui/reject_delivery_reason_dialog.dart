import 'package:flutter/material.dart';

import '../../services/localization_service.dart';

/// Why a customer does not confirm a delivery, as offered in the dialog.
const List<String> rejectDeliveryReasons = [
  'not_received',
  'not_as_ordered',
  'damaged_or_missing',
  'other',
];

/// The longest reason a customer may write (the server keeps 500).
const int rejectDeliveryReasonMaxLength = 300;

/// The reason text sent to the server for a listed [code]. It is always the
/// Arabic wording: the driver reads it in a notification and the dashboard
/// shows it, whatever language the customer's app uses.
String rejectDeliveryReasonText(String code) =>
    AppLocalization.getForLanguage('ar', 'reject_reason_$code');

/// Asks the customer why they do not confirm the delivery, and to confirm.
///
/// Returns the reason to send (a listed reason, or the customer's own words
/// for "another reason"), or `null` when the customer goes back. The confirm
/// button stays disabled until there is a reason.
Future<String?> showRejectDeliveryReasonDialog(BuildContext context) {
  return showDialog<String>(
    context: context,
    builder: (_) => const _RejectDeliveryReasonDialog(),
  );
}

class _RejectDeliveryReasonDialog extends StatefulWidget {
  const _RejectDeliveryReasonDialog();

  @override
  State<_RejectDeliveryReasonDialog> createState() =>
      _RejectDeliveryReasonDialogState();
}

class _RejectDeliveryReasonDialogState
    extends State<_RejectDeliveryReasonDialog> {
  String? _chosen;
  final _otherController = TextEditingController();

  @override
  void dispose() {
    _otherController.dispose();
    super.dispose();
  }

  String? get _reason {
    final chosen = _chosen;
    if (chosen == null) return null;
    if (chosen == 'other') {
      final text = _otherController.text.trim();
      return text.isEmpty ? null : text;
    }
    return rejectDeliveryReasonText(chosen);
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final reason = _reason;
    return AlertDialog(
      key: const Key('rejectDeliveryReasonDialog'),
      title: Text(
        AppLocalization.get(context, 'reject_delivery_confirm_title'),
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              AppLocalization.get(context, 'reject_delivery_confirm_message'),
            ),
            const SizedBox(height: 12),
            Text(
              AppLocalization.get(context, 'reject_reason_title'),
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 4),
            for (final code in rejectDeliveryReasons)
              Semantics(
                selected: _chosen == code,
                inMutuallyExclusiveGroup: true,
                child: ListTile(
                  key: Key('rejectReason:$code'),
                  contentPadding: EdgeInsets.zero,
                  minTileHeight: 48,
                  selected: _chosen == code,
                  leading: Icon(
                    _chosen == code
                        ? Icons.radio_button_checked
                        : Icons.radio_button_unchecked,
                  ),
                  title: Text(
                    AppLocalization.get(context, 'reject_reason_$code'),
                  ),
                  onTap: () => setState(() => _chosen = code),
                ),
              ),
            if (_chosen == 'other')
              TextField(
                key: const Key('rejectReasonOther'),
                controller: _otherController,
                autofocus: true,
                maxLength: rejectDeliveryReasonMaxLength,
                minLines: 2,
                maxLines: 4,
                textInputAction: TextInputAction.done,
                decoration: InputDecoration(
                  labelText: AppLocalization.get(
                    context,
                    'reject_reason_other_label',
                  ),
                ),
                onChanged: (_) => setState(() {}),
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(AppLocalization.get(context, 'cancel')),
        ),
        ElevatedButton(
          key: const Key('confirmRejectDelivery'),
          onPressed: reason == null
              ? null
              : () => Navigator.pop(context, reason),
          style: ElevatedButton.styleFrom(
            backgroundColor: scheme.error,
            foregroundColor: scheme.onError,
          ),
          child: Text(AppLocalization.get(context, 'reject_delivery')),
        ),
      ],
    );
  }
}

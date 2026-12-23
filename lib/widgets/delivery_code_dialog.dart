import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'ui/app_confirm_dialog.dart';
import 'ui/copyable_id.dart';

/// How the driver finishes a delivery that has a customer delivery code:
/// the code the customer gave them, or "the customer has no code".
class DeliveryCodeAnswer {
  const DeliveryCodeAnswer.code(String this.code) : withoutCode = false;
  const DeliveryCodeAnswer.withoutCode() : code = null, withoutCode = true;

  final String? code;
  final bool withoutCode;
}

/// The driver hands the order over: once the customer has it, they ask for
/// the 4-digit delivery code and type it to finish. Without it the
/// customer is asked to confirm instead. Null when the driver went back.
Future<DeliveryCodeAnswer?> showDeliveryCodeDialog(
  BuildContext context, {
  bool allowWithoutCode = true,
}) {
  return showDialog<DeliveryCodeAnswer>(
    context: context,
    builder: (_) => _DeliveryCodeDialog(allowWithoutCode: allowWithoutCode),
  );
}

class _DeliveryCodeDialog extends StatefulWidget {
  const _DeliveryCodeDialog({required this.allowWithoutCode});

  /// Whether «الزبون ما معه الرمز» is offered (not once it was sent).
  final bool allowWithoutCode;

  @override
  State<_DeliveryCodeDialog> createState() => _DeliveryCodeDialogState();
}

class _DeliveryCodeDialogState extends State<_DeliveryCodeDialog> {
  final _code = TextEditingController();

  @override
  void initState() {
    super.initState();
    _code.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  /// The code in western digits (Arabic digits typed too).
  String get _typed {
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    return _code.text.trim().split('').map((ch) {
      final index = arabic.indexOf(ch);
      return index >= 0 ? '$index' : ch;
    }).join();
  }

  bool get _valid => RegExp(r'^\d{4}$').hasMatch(_typed);

  void _submit() {
    if (_valid) Navigator.pop(context, DeliveryCodeAnswer.code(_typed));
  }

  Future<void> _withoutCode() async {
    final sure = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'delivery_without_code_title'),
      message: AppLocalization.get(context, 'delivery_without_code_message'),
      confirmLabel: AppLocalization.get(context, 'delivery_without_code_send'),
    );
    if (!sure || !mounted) return;
    Navigator.pop(context, const DeliveryCodeAnswer.withoutCode());
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final theme = Theme.of(context);
    return AlertDialog(
      key: const Key('deliveryCodeDialog'),
      title: Text(t('delivery_code_dialog_title')),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text.rich(
              TextSpan(
                children: [
                  TextSpan(text: t('delivery_code_dialog_note_start')),
                  TextSpan(
                    text: t('delivery_code_title'),
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                  TextSpan(text: t('delivery_code_dialog_note_end')),
                ],
              ),
              style: theme.textTheme.bodyMedium?.copyWith(height: 1.5),
            ),
            const SizedBox(height: AppSpacing.md),
            Directionality(
              textDirection: TextDirection.ltr,
              child: TextField(
                key: const Key('deliveryCodeField'),
                controller: _code,
                autofocus: true,
                maxLength: 4,
                textAlign: TextAlign.center,
                keyboardType: TextInputType.number,
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9٠-٩]')),
                ],
                style: theme.textTheme.headlineSmall?.copyWith(
                  letterSpacing: 10,
                  fontWeight: FontWeight.w800,
                ),
                decoration: InputDecoration(
                  hintText: '0000',
                  counterText: '',
                  labelText: t('delivery_code_title'),
                  suffixIcon: IconButton(
                    key: const Key('deliveryCodePaste'),
                    tooltip: t('code_paste'),
                    icon: const Icon(Icons.content_paste_rounded, size: 20),
                    onPressed: () => pasteAccountId(_code, maxLength: 4),
                  ),
                ),
                onSubmitted: (_) => _submit(),
              ),
            ),
            if (widget.allowWithoutCode) ...[
              const SizedBox(height: AppSpacing.xs),
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: TextButton(
                  key: const Key('deliveryWithoutCode'),
                  onPressed: _withoutCode,
                  child: Text(t('delivery_without_code_link')),
                ),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: const Key('deliveryCodeSend'),
          onPressed: _valid ? _submit : null,
          child: Text(t('delivery_code_send')),
        ),
      ],
    );
  }
}

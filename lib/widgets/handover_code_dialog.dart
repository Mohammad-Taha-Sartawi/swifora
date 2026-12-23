import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/theme_service.dart';
import 'ui/copyable_id.dart';

/// Picking a store order up (docs/stores/requirements.md, "The hand-over"):
/// the driver pays the store the goods price and types the 4-digit code
/// the store gives them, which starts the delivery. Returns the code, or
/// null when the driver did not pick it up yet.
Future<String?> showHandoverCodeDialog(
  BuildContext context, {
  required Map<String, dynamic> order,
}) {
  return showDialog<String>(
    context: context,
    builder: (_) => _HandoverCodeDialog(order: order),
  );
}

/// Taking a store order's goods back (services/storeReturns.js on the
/// server): the store pays the driver back the goods price and gives them
/// the 4-digit return code. Returns the code, or null.
Future<String?> showReturnCodeDialog(
  BuildContext context, {
  required Map<String, dynamic> order,
}) {
  return showDialog<String>(
    context: context,
    builder: (_) => _HandoverCodeDialog(order: order, returning: true),
  );
}

class _HandoverCodeDialog extends StatefulWidget {
  final Map<String, dynamic> order;

  /// The return code instead of the hand-over code.
  final bool returning;

  const _HandoverCodeDialog({required this.order, this.returning = false});

  @override
  State<_HandoverCodeDialog> createState() => _HandoverCodeDialogState();
}

class _HandoverCodeDialogState extends State<_HandoverCodeDialog> {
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
    if (_valid) Navigator.pop(context, _typed);
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final store = widget.order['store'];
    final storeName = store is Map ? (store['name'] ?? '').toString() : '';
    // With the insurance on the goods, paid to the store with them.
    final goods = widget.order['goodsPrice'];
    final storeFee = widget.order['storeInsuranceFee'];
    final price = goods is num && storeFee is num ? goods + storeFee : goods;
    final priceText = price is num ? moneyNumber(price) : '';
    final r = widget.returning;
    final note = t(r ? 'return_code_note' : 'handover_code_note')
        .replaceAll(
          '{store}',
          storeName.isEmpty ? t('handover_the_store') : storeName,
        )
        .replaceAll('{price}', priceText);
    return AlertDialog(
      key: Key(r ? 'returnCodeDialog' : 'handoverCodeDialog'),
      title: Text(t(r ? 'return_code_title' : 'handover_code_title')),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(note),
          const SizedBox(height: AppSpacing.md),
          Directionality(
            textDirection: TextDirection.ltr,
            child: TextField(
              key: Key(r ? 'returnCodeField' : 'handoverCodeField'),
              controller: _code,
              autofocus: true,
              maxLength: 4,
              textAlign: TextAlign.center,
              keyboardType: TextInputType.number,
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[0-9٠-٩]')),
              ],
              style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                letterSpacing: 10,
                fontWeight: FontWeight.w800,
              ),
              decoration: InputDecoration(
                hintText: '0000',
                counterText: '',
                labelText: t(r ? 'return_code_label' : 'handover_code_label'),
                suffixIcon: IconButton(
                  key: const Key('handoverCodePaste'),
                  tooltip: t('code_paste'),
                  icon: const Icon(Icons.content_paste_rounded, size: 20),
                  onPressed: () => pasteAccountId(_code, maxLength: 4),
                ),
              ),
              onSubmitted: (_) => _submit(),
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: Key(r ? 'returnCodeSend' : 'handoverCodeSend'),
          onPressed: _valid ? _submit : null,
          child: Text(t(r ? 'return_code_send' : 'handover_code_send')),
        ),
      ],
    );
  }
}

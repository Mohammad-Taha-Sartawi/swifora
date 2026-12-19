import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../services/localization_service.dart';

/// Whether the customer chose «لا تسألني مرة ثانية» when taking an item out
/// of the cart or emptying it (the owner, 2026-12-17): kept on this device.
abstract final class StoreCartRemovePreference {
  static const storageKey = 'swifora_cart_remove_no_ask';

  static Future<bool> skipAsking() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getBool(storageKey) ?? false;
    } catch (_) {
      return false;
    }
  }

  static Future<void> stopAsking() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(storageKey, true);
    } catch (_) {
      // Not kept: it asks again next time.
    }
  }
}

/// Asks before taking [itemName] out of the cart, or before emptying it
/// (no [itemName]). True when it may go ahead: confirmed, or the customer
/// chose «لا تسألني مرة ثانية» before.
Future<bool> confirmStoreCartRemove(
  BuildContext context, {
  String? itemName,
}) async {
  if (await StoreCartRemovePreference.skipAsking()) return true;
  if (!context.mounted) return false;
  final answer = await showDialog<({bool ok, bool stop})>(
    context: context,
    builder: (_) => _RemoveDialog(itemName: itemName),
  );
  if (answer == null || !answer.ok) return false;
  if (answer.stop) await StoreCartRemovePreference.stopAsking();
  return true;
}

class _RemoveDialog extends StatefulWidget {
  final String? itemName;

  const _RemoveDialog({this.itemName});

  @override
  State<_RemoveDialog> createState() => _RemoveDialogState();
}

class _RemoveDialogState extends State<_RemoveDialog> {
  bool _stop = false;

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final scheme = Theme.of(context).colorScheme;
    final one = widget.itemName != null;
    return AlertDialog(
      key: const Key('storeCartRemoveDialog'),
      title: Text(
        one
            ? t(
                'store_cart_remove_title',
              ).replaceAll('{item}', widget.itemName!)
            : t('store_cart_clear_title'),
      ),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(t(one ? 'store_cart_remove_body' : 'store_cart_clear_body')),
          const SizedBox(height: 8),
          CheckboxListTile(
            key: const Key('storeCartRemoveNoAsk'),
            value: _stop,
            onChanged: (value) => setState(() => _stop = value ?? false),
            title: Text(t('store_cart_remove_no_ask')),
            controlAffinity: ListTileControlAffinity.leading,
            contentPadding: EdgeInsets.zero,
            dense: true,
          ),
        ],
      ),
      actions: [
        TextButton(
          key: const Key('storeCartRemoveCancel'),
          onPressed: () => Navigator.pop(context, (ok: false, stop: false)),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: const Key('storeCartRemoveOk'),
          onPressed: () => Navigator.pop(context, (ok: true, stop: _stop)),
          style: ElevatedButton.styleFrom(
            backgroundColor: scheme.error,
            foregroundColor: scheme.onError,
          ),
          child: Text(t(one ? 'store_cart_remove_ok' : 'store_cart_clear_ok')),
        ),
      ],
    );
  }
}

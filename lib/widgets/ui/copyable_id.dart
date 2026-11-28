import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../services/localization_service.dart';
import 'app_feedback.dart';

/// An account ID (a customer's or a driver's) that copies itself: a tap or a
/// long press puts the digits on the clipboard, ready to paste, for example
/// in the report screen. [child] is the ID as the screen already shows it;
/// a small copy icon next to it shows that it can be copied.
class CopyableId extends StatelessWidget {
  const CopyableId({super.key, required this.id, required this.child});

  final String id;
  final Widget child;

  Future<void> _copy(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: id));
    if (!context.mounted) return;
    HapticFeedback.selectionClick();
    AppFeedback.success(
      context,
      AppLocalization.get(context, 'id_copied').replaceFirst('%s', id),
    );
  }

  @override
  Widget build(BuildContext context) {
    final label = AppLocalization.get(context, 'copy_id');
    return Semantics(
      button: true,
      label: '$label $id',
      excludeSemantics: true,
      child: Tooltip(
        message: label,
        child: InkWell(
          key: Key('copyId:$id'),
          borderRadius: BorderRadius.circular(8),
          onTap: () => _copy(context),
          onLongPress: () => _copy(context),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                child,
                const SizedBox(width: 4),
                Icon(
                  Icons.copy_rounded,
                  size: 14,
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Pastes an account ID from the clipboard into [controller]: digits only
/// (Arabic-Indic digits become Latin ones), so "ID 81001" pastes as 81001.
Future<bool> pasteAccountId(
  TextEditingController controller, {
  int maxLength = 12,
}) async {
  final data = await Clipboard.getData(Clipboard.kTextPlain);
  final digits = StringBuffer();
  for (final rune in (data?.text ?? '').runes) {
    if (rune >= 0x30 && rune <= 0x39) {
      digits.writeCharCode(rune);
    } else if (rune >= 0x660 && rune <= 0x669) {
      digits.writeCharCode(0x30 + rune - 0x660);
    } else if (rune >= 0x6F0 && rune <= 0x6F9) {
      digits.writeCharCode(0x30 + rune - 0x6F0);
    }
  }
  var text = digits.toString();
  if (text.isEmpty) return false;
  if (text.length > maxLength) text = text.substring(0, maxLength);
  controller.value = TextEditingValue(
    text: text,
    selection: TextSelection.collapsed(offset: text.length),
  );
  return true;
}

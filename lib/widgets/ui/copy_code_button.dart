import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../services/localization_service.dart';
import 'app_feedback.dart';

/// Copies a 4-digit [code] (the store's hand-over or return code), ready to
/// paste in a chat with the driver.
class CopyCodeButton extends StatelessWidget {
  const CopyCodeButton({super.key, required this.code, this.color});

  final String code;
  final Color? color;

  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: AppLocalization.get(context, 'delivery_code_copy'),
    color: color,
    icon: const Icon(Icons.copy_outlined, size: 20),
    onPressed: () async {
      await Clipboard.setData(ClipboardData(text: code));
      if (!context.mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'delivery_code_copied'),
      );
    },
  );
}

import 'package:flutter/material.dart';

import '../../services/localization_service.dart';
import 'app_confirm_dialog.dart';

/// Asks before a form that was written in is left by «رجوع» (the owner,
/// 2026-12-23): what was typed is not lost by one wrong tap. An untouched
/// form is left at once, and so is one that was sent or saved.
class LeaveGuard extends StatelessWidget {
  /// Whether something was typed or changed since the form was opened.
  final bool Function() changed;

  /// What the typing is in: the guard looks again when one of them moves.
  final List<Listenable> fields;
  final Widget child;

  const LeaveGuard({
    super.key,
    required this.changed,
    this.fields = const [],
    required this.child,
  });

  Future<void> _ask(BuildContext context) async {
    final leave = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'leave_form_title'),
      message: AppLocalization.get(context, 'leave_form_body'),
      confirmLabel: AppLocalization.get(context, 'leave_form_leave'),
      cancelLabel: AppLocalization.get(context, 'leave_form_stay'),
      destructive: true,
    );
    if (leave && context.mounted) Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge(fields),
    builder: (context, child) => PopScope(
      canPop: !changed(),
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _ask(context);
      },
      child: child!,
    ),
    child: child,
  );
}

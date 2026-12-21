import 'package:flutter/material.dart';
import '../../services/driver_vehicle.dart';
import '../../services/localization_service.dart';
import '../../services/theme_service.dart';

/// Before a driver with a private car prices a ride (the owner,
/// 2026-12-21): a red «احذر» that needs the box ticked before going on.
/// True when there is nothing to warn about or the driver chose to go on.
Future<bool> confirmPrivateCarRide(
  BuildContext context,
  Map<String, dynamic> order,
) async {
  if (!DriverVehicle.warnsFor(order)) return true;
  final result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (_) => const PrivateCarWarningDialog(),
  );
  return result == true;
}

class PrivateCarWarningDialog extends StatefulWidget {
  const PrivateCarWarningDialog({super.key});

  @override
  State<PrivateCarWarningDialog> createState() =>
      _PrivateCarWarningDialogState();
}

class _PrivateCarWarningDialogState extends State<PrivateCarWarningDialog> {
  bool _read = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    return AlertDialog(
      key: const Key('privateCarWarning'),
      icon: Icon(Icons.warning_amber_rounded, color: scheme.error, size: 48),
      title: Text(
        t('private_car_warning_title'),
        style: theme.textTheme.headlineSmall?.copyWith(
          color: scheme.error,
          fontWeight: FontWeight.w800,
        ),
      ),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            t('private_car_warning_body'),
            textAlign: TextAlign.center,
            style: theme.textTheme.bodyLarge,
          ),
          const SizedBox(height: AppSpacing.md),
          CheckboxListTile(
            key: const Key('privateCarWarningRead'),
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            value: _read,
            onChanged: (value) => setState(() => _read = value == true),
            title: Text(t('private_car_warning_check')),
          ),
        ],
      ),
      actionsAlignment: MainAxisAlignment.center,
      actions: [
        TextButton(
          key: const Key('privateCarWarningBack'),
          onPressed: () => Navigator.of(context).pop(false),
          child: Text(t('back')),
        ),
        FilledButton(
          key: const Key('privateCarWarningGo'),
          style: FilledButton.styleFrom(
            backgroundColor: scheme.error,
            foregroundColor: scheme.onError,
          ),
          onPressed: _read ? () => Navigator.of(context).pop(true) : null,
          child: Text(t('private_car_warning_go')),
        ),
      ],
    );
  }
}

import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'ui/app_tone.dart';

/// Before the driver's app asks for the location (the owner, 2026-12-18;
/// Google Play's prominent disclosure): what it is for, that it goes on
/// during a delivery also with the app closed, and that it stops when they
/// are not available. «موافق، كمّل» asks the phone; «مش هلأ» asks nothing.
Future<bool> showDriverLocationDisclosure(BuildContext context) async {
  final agreed = await showModalBottomSheet<bool>(
    context: context,
    isDismissible: false,
    enableDrag: false,
    isScrollControlled: true,
    builder: (_) => const DriverLocationDisclosure(),
  );
  return agreed == true;
}

/// When the driver's home opens: [needsAsking] (the permission was not
/// given yet) → the window; agreed → [ask] (the phone's own question) and
/// [sync]; already decided → [sync] as before. «مش هلأ» asks nothing
/// until the app starts again.
Future<void> startDriverLocation({
  required Future<bool> Function() needsAsking,
  required Future<bool> Function() disclose,
  required Future<void> Function() ask,
  required void Function() sync,
}) async {
  if (!await needsAsking()) {
    sync();
    return;
  }
  if (DriverLocationDisclosure.declinedThisRun) return;
  if (!await disclose()) {
    DriverLocationDisclosure.declinedThisRun = true;
    return;
  }
  await ask();
  sync();
}

class DriverLocationDisclosure extends StatelessWidget {
  const DriverLocationDisclosure({super.key});

  /// «مش هلأ» this time the app runs.
  static bool declinedThisRun = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.primary);
    String t(String key) => AppLocalization.get(context, key);
    Widget point(IconData icon, String key) => Padding(
      padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.md),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 22, color: tone.foreground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(child: Text(t(key), style: theme.textTheme.bodyLarge)),
        ],
      ),
    );
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsetsDirectional.fromSTEB(
          AppSpacing.lg,
          AppSpacing.xl,
          AppSpacing.lg,
          AppSpacing.lg,
        ),
        child: Column(
          key: const Key('driverLocationDisclosure'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: CircleAvatar(
                radius: 34,
                backgroundColor: tone.background,
                child: Icon(
                  Icons.location_on_rounded,
                  size: 36,
                  color: tone.foreground,
                ),
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            Text(
              t('driver_location_disclosure_title'),
              textAlign: TextAlign.center,
              style: theme.textTheme.titleLarge?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: AppSpacing.lg),
            point(Icons.near_me_outlined, 'driver_location_disclosure_1'),
            point(
              Icons.delivery_dining_outlined,
              'driver_location_disclosure_2',
            ),
            point(Icons.pause_circle_outline, 'driver_location_disclosure_3'),
            const SizedBox(height: AppSpacing.sm),
            SizedBox(
              height: 56,
              child: ElevatedButton(
                key: const Key('driverLocationDisclosureOk'),
                onPressed: () => Navigator.pop(context, true),
                child: Text(t('driver_location_disclosure_ok')),
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            SizedBox(
              height: 48,
              child: TextButton(
                key: const Key('driverLocationDisclosureLater'),
                onPressed: () => Navigator.pop(context, false),
                child: Text(t('driver_location_disclosure_later')),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

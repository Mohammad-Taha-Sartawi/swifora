import 'package:flutter/material.dart';

import '../screens/report_screen.dart';
import '../services/localization_service.dart';
import '../services/report_service.dart';

/// A report about a customer ('user'), a driver ('driver') or a store
/// ('store'): stores report customers and drivers (the owner, 2026-12-08),
/// customers and drivers can report a store too (audit 2026-12-10).
/// From an order the ID is already filled in.
Future<void> openStoreReport(
  BuildContext context, {
  required String token,
  required String type,
  String publicId = '',
  ReportService? service,
}) {
  return Navigator.push(
    context,
    MaterialPageRoute(
      builder: (_) => ReportScreen(
        token: token,
        reportType: type,
        title: AppLocalization.get(context, reportTitleKey(type)),
        initialPublicId: publicId,
        service: service,
      ),
    ),
  );
}

/// The title of a report about [type].
String reportTitleKey(String type) => switch (type) {
  'driver' => 'report_driver',
  'store' => 'report_store',
  _ => 'report_customer',
};

const _reportIcons = {
  'user': Icons.person_outline,
  'driver': Icons.local_shipping_outlined,
  'store': Icons.storefront_outlined,
};

/// "الإبلاغ": picks who the report is about among [types], then opens it.
Future<void> showReportChooser(
  BuildContext context, {
  required String token,
  required List<String> types,
  ReportService? service,
}) async {
  final type = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    builder: (sheetContext) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final type in types)
            ListTile(
              key: Key('reportAbout:$type'),
              leading: Icon(_reportIcons[type]),
              title: Text(
                AppLocalization.get(sheetContext, reportTitleKey(type)),
              ),
              onTap: () => Navigator.pop(sheetContext, type),
            ),
        ],
      ),
    ),
  );
  if (type == null || !context.mounted) return;
  await openStoreReport(context, token: token, type: type, service: service);
}

/// "الإبلاغ" from the store's home: about a customer or a driver.
Future<void> showStoreReportChooser(
  BuildContext context, {
  required String token,
  ReportService? service,
}) async {
  final type = await showModalBottomSheet<String>(
    context: context,
    showDragHandle: true,
    builder: (sheetContext) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            key: const Key('storeReportCustomer'),
            leading: const Icon(Icons.person_outline),
            title: Text(AppLocalization.get(sheetContext, 'report_customer')),
            onTap: () => Navigator.pop(sheetContext, 'user'),
          ),
          ListTile(
            key: const Key('storeReportDriver'),
            leading: const Icon(Icons.local_shipping_outlined),
            title: Text(AppLocalization.get(sheetContext, 'report_driver')),
            onTap: () => Navigator.pop(sheetContext, 'driver'),
          ),
        ],
      ),
    ),
  );
  if (type == null || !context.mounted) return;
  await openStoreReport(context, token: token, type: type, service: service);
}

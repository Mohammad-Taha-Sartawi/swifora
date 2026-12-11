import 'package:flutter/material.dart';

import '../screens/report_screen.dart';
import '../services/localization_service.dart';
import '../services/report_service.dart';

/// A store reports a customer or a driver (the owner, 2026-12-08), as the
/// customers and drivers do: [type] is 'user' (a customer) or 'driver'.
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
        title: AppLocalization.get(
          context,
          type == 'driver' ? 'report_driver' : 'report_customer',
        ),
        initialPublicId: publicId,
        service: service,
      ),
    ),
  );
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

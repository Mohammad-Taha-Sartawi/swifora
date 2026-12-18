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

/// «بلّغ» from where it happened (the owner, 2026-12-18): a store's page, an
/// item or an order. [about] says where ({'storeId': …}, {'itemId': …},
/// {'orderId': …} or {'storeOrderId': …}); the server finds who it is
/// about, so nobody types an ID. [label] is shown at the top.
Future<void> openReportAbout(
  BuildContext context, {
  required String token,
  required String type,
  required Map<String, String> about,
  required String label,
  ReportService? service,
}) {
  return Navigator.push(
    context,
    MaterialPageRoute(
      builder: (_) => ReportScreen(
        token: token,
        reportType: type,
        title: AppLocalization.get(context, reportTitleKey(type)),
        about: about,
        aboutLabel: label,
        service: service,
      ),
    ),
  );
}

/// The label of «بلّغ عن …» from an order: «سائق هالطلب», «زبون هالطلب»,
/// «متجر هالطلب».
String reportOrderLabelKey(String type) => switch (type) {
  'driver' => 'report_order_driver',
  'store' => 'report_order_store',
  _ => 'report_order_customer',
};

/// The button text «بلّغ عن السائق / الزبون / المتجر».
String reportButtonKey(String type) => switch (type) {
  'driver' => 'report_the_driver',
  'store' => 'report_the_store',
  _ => 'report_the_customer',
};

/// «بلّغ عن …» under an order (the owner, 2026-12-18): one small button per
/// side of the order the user can report; [about] is the order.
class ReportOrderButtons extends StatelessWidget {
  final String token;
  final Map<String, String> about;
  final List<String> types;
  final ReportService? service;

  const ReportOrderButtons({
    super.key,
    required this.token,
    required this.about,
    required this.types,
    this.service,
  });

  @override
  Widget build(BuildContext context) {
    final muted = Theme.of(context).colorScheme.onSurfaceVariant;
    return Wrap(
      spacing: 4,
      children: [
        for (final type in types)
          TextButton.icon(
            key: Key('reportOrder:$type:${about.values.join()}'),
            onPressed: () => openReportAbout(
              context,
              token: token,
              type: type,
              about: about,
              label: AppLocalization.get(context, reportOrderLabelKey(type)),
              service: service,
            ),
            icon: const Icon(Icons.flag_outlined, size: 18),
            label: Text(AppLocalization.get(context, reportButtonKey(type))),
            style: TextButton.styleFrom(foregroundColor: muted),
          ),
      ],
    );
  }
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

import 'package:flutter/material.dart';

import '../screens/report_screen.dart';
import '../services/localization_service.dart';
import '../services/report_service.dart';
import '../services/store_order_service.dart';
import '../services/theme_service.dart';
import 'order_card_parts.dart';
import 'order_report_parts.dart';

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

/// An order to report from the «الإبلاغ» icon: who it can be about, and
/// where the server finds them. Nobody types an ID (the owner, 2026-12-23).
class ReportableOrder {
  final Map<String, String> about;
  final List<String> types;
  final String Function(BuildContext context) titleOf;
  final String what;
  final DateTime? at;

  const ReportableOrder({
    required this.about,
    required this.types,
    required this.titleOf,
    required this.what,
    required this.at,
  });
}

/// How many recent orders the «الإبلاغ» icon offers.
const reportRecentOrders = 10;

List<ReportableOrder> _newestFirst(List<ReportableOrder> orders) {
  final old = DateTime.fromMillisecondsSinceEpoch(0);
  orders.sort((a, b) => (b.at ?? old).compareTo(a.at ?? old));
  return orders.take(reportRecentOrders).toList();
}

String _oneLine(String text) => text.replaceAll('\n', ' ').trim();

DateTime? _timeOf(Object? value) => DateTime.tryParse((value ?? '').toString());

/// A customer's orders with someone to report: those a driver took, and
/// those from a store.
List<ReportableOrder> customerReportOrders(
  List<Map<String, dynamic>> own,
  List<StoreOrderItem> fromStores,
) => _newestFirst([
  for (final order in own)
    // A store's order is in the other list.
    if (order['providerId'] != null && !OrderCardParts.isStoreOrder(order))
      ReportableOrder(
        about: {'orderId': order['_id']?.toString() ?? ''},
        types: const ['driver'],
        titleOf: (context) => reportTitleOf(context, order),
        what: _oneLine(OrderCardParts.itemsOf(order)),
        at: _timeOf(order['createdAt']),
      ),
  for (final order in fromStores)
    ReportableOrder(
      about: {'storeOrderId': order.id},
      types: ['store', if (order.driverName.isNotEmpty) 'driver'],
      titleOf: (_) => order.storeName,
      what: _oneLine(order.description),
      at: order.createdAt,
    ),
]);

/// A driver's orders: those under way and those delivered.
List<ReportableOrder> driverReportOrders(
  List<Map<String, dynamic>> active,
  List<Map<String, dynamic>> report,
) => _newestFirst([
  for (final order in [
    ...active,
    ...report.where((order) => order['recordType'] == 'delivered'),
  ])
    ReportableOrder(
      about: {'orderId': order['_id']?.toString() ?? ''},
      types: ['user', if (order['storeOrderId'] != null) 'store'],
      titleOf: (context) => reportTitleOf(context, order),
      what: _oneLine(OrderCardParts.itemsOf(order)),
      at: _timeOf(order['reportAt'] ?? order['createdAt']),
    ),
]);

class _OrderChoice {
  final ReportableOrder order;
  final String type;
  const _OrderChoice(this.order, this.type);
}

/// The recent orders, then «أو برقم ID» for anyone else. An order with two
/// sides (the driver and the store) asks which one.
class _ReportSheet extends StatefulWidget {
  final List<String> types;
  final Future<List<ReportableOrder>> Function() load;

  const _ReportSheet({required this.types, required this.load});

  @override
  State<_ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends State<_ReportSheet> {
  List<ReportableOrder>? _orders;
  bool _failed = false;
  ReportableOrder? _picked;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final orders = await widget.load();
      if (mounted) setState(() => _orders = orders);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  void _pick(ReportableOrder order) {
    if (order.types.length == 1) {
      Navigator.pop(context, _OrderChoice(order, order.types.single));
    } else {
      setState(() => _picked = order);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    Widget title(String text) => Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        0,
        AppSpacing.lg,
        AppSpacing.xs,
      ),
      child: Text(
        text,
        style: theme.textTheme.titleMedium?.copyWith(
          fontWeight: FontWeight.w800,
        ),
      ),
    );
    final picked = _picked;
    final orders = _orders;
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.75,
        ),
        child: ListView(
          shrinkWrap: true,
          children: picked != null
              ? [
                  title(t('report_pick_who')),
                  for (final type in picked.types)
                    ListTile(
                      key: Key('reportSide:$type'),
                      leading: Icon(_reportIcons[type]),
                      title: Text(t(reportButtonKey(type))),
                      onTap: () =>
                          Navigator.pop(context, _OrderChoice(picked, type)),
                    ),
                ]
              : [
                  title(t('report_pick_order')),
                  if (orders == null && !_failed)
                    const Padding(
                      padding: EdgeInsets.all(AppSpacing.xl),
                      child: Center(child: CircularProgressIndicator()),
                    ),
                  if (_failed || (orders?.isEmpty ?? false))
                    Padding(
                      padding: const EdgeInsetsDirectional.symmetric(
                        horizontal: AppSpacing.lg,
                        vertical: AppSpacing.sm,
                      ),
                      child: Text(
                        t(_failed ? 'orders_load_failed' : 'report_no_orders'),
                      ),
                    ),
                  for (final order in orders ?? const <ReportableOrder>[])
                    ListTile(
                      key: Key('reportPick:${order.about.values.join()}'),
                      leading: const Icon(Icons.flag_outlined),
                      title: Text(
                        order.titleOf(context),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      subtitle: Text(
                        [
                          if (order.at != null)
                            '${reportDayLabel(context, order.at)} ${reportTimeOf(order.at)}',
                          if (order.what.isNotEmpty) order.what,
                        ].join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      onTap: () => _pick(order),
                    ),
                  const Divider(),
                  title(t('report_by_id')),
                  for (final type in widget.types)
                    ListTile(
                      key: Key('reportAbout:$type'),
                      leading: Icon(_reportIcons[type]),
                      title: Text(t(reportTitleKey(type))),
                      onTap: () => Navigator.pop(context, type),
                    ),
                ],
        ),
      ),
    );
  }
}

/// "الإبلاغ": picks who the report is about among [types], then opens it.
/// With [recentOrders] the reporter picks the order instead of typing an ID.
Future<void> showReportChooser(
  BuildContext context, {
  required String token,
  required List<String> types,
  ReportService? service,
  Future<List<ReportableOrder>> Function()? recentOrders,
}) async {
  if (recentOrders != null) {
    final choice = await showModalBottomSheet<Object>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => _ReportSheet(types: types, load: recentOrders),
    );
    if (choice == null || !context.mounted) return;
    if (choice is _OrderChoice) {
      final side = AppLocalization.get(
        context,
        reportOrderLabelKey(choice.type),
      );
      await openReportAbout(
        context,
        token: token,
        type: choice.type,
        about: choice.order.about,
        label: '$side: ${choice.order.titleOf(context)}',
        service: service,
      );
    } else {
      await openStoreReport(
        context,
        token: token,
        type: choice as String,
        service: service,
      );
    }
    return;
  }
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

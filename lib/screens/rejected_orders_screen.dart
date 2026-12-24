import 'dart:async';
import '../services/poll_gate.dart';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../bloc/app/app_bloc.dart';
import '../services/localization_service.dart';
import '../services/provider_service.dart';
import '../services/responsive.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/order_card_parts.dart';
import '../widgets/order_report_parts.dart';
import '../widgets/store_report.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/star_rating_dialog.dart';
import '../services/list_screen_navigation.dart';
import '../services/error_text.dart';
import '../services/money.dart';
import '../services/app_features.dart';
import '../widgets/ui/feature_on.dart';

class RejectedOrdersScreen extends StatefulWidget {
  final String token;
  const RejectedOrdersScreen({super.key, required this.token});

  @override
  State<RejectedOrdersScreen> createState() => _RejectedOrdersScreenState();
}

class _RejectedOrdersScreenState extends State<RejectedOrdersScreen>
    with ListScreenNavigation {
  final ProviderService _providerService = ProviderService();

  List<Map<String, dynamic>> _orders = [];
  _DriverReportFilter _filter = _DriverReportFilter.all;

  /// The records opened to show the whole order.
  final Set<String> _expanded = {};
  bool _loading = true;
  String? _error;
  Timer? _refreshTimer;
  final PollGate _poll = PollGate();

  @override
  void initState() {
    super.initState();
    _load();
    // Reflect server-side deletions (reports) without closing the screen.
    _refreshTimer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted && _poll.shouldRun(context)) {
        _load(showLoading: false);
      }
    });
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    super.dispose();
  }

  Future<void> _rateCustomer(String orderId) async {
    final rating = await showStarRatingDialog(
      context,
      title: AppLocalization.get(context, 'rate_customer_title'),
      body: AppLocalization.get(context, 'rate_customer_body'),
    );
    if (rating == null || !mounted) return;
    try {
      await _providerService.rateCustomer(widget.token, orderId, rating);
      if (!mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'rating_thanks'),
      );
      await _load(showLoading: false);
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  Future<void> _load({bool showLoading = true}) async {
    if (showLoading) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }

    try {
      final orders = await _providerService.getRejectedOrders(widget.token);

      if (!mounted) {
        return;
      }

      setState(() {
        _orders = orders;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }

      setState(() {
        _error = ErrorText.of(error);
        _loading = false;
      });
    }
  }

  @override
  String get listScreenTag => 'driver:rejected';

  @override
  Widget build(BuildContext context) {
    trackListItems(_loading || _error != null ? null : _orders.length);
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final typeLabels = {
      'product': AppLocalization.get(context, 'product'),
      'people': AppLocalization.get(context, 'people'),
      'goods': AppLocalization.get(context, 'goods'),
    };

    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(AppLocalization.get(context, 'rejected_orders_btn')),
          centerTitle: true,
        ),
        body: SafeArea(
          top: false,
          child: RefreshIndicator(
            onRefresh: _load,
            child: _buildBody(context, typeLabels),
          ),
        ),
      ),
    );
  }

  Widget _buildBody(BuildContext context, Map<String, String> typeLabels) {
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }

    if (_error != null) {
      return ListView(
        children: [AppErrorState(message: _error!, onRetry: _load)],
      );
    }

    if (_orders.isEmpty) {
      return ListView(
        children: [
          AppEmptyState(
            icon: Icons.block_outlined,
            title: AppLocalization.get(context, 'no_rejected_orders'),
          ),
        ],
      );
    }

    final records = _orders;
    int count(_DriverReportFilter f) => f == _DriverReportFilter.all
        ? records.length
        : records.where((o) => _DriverReportFilter.of(o) == f).length;
    final shown = _filter == _DriverReportFilter.all
        ? records
        : records.where((o) => _DriverReportFilter.of(o) == _filter).toList();

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: EdgeInsets.symmetric(
        horizontal: Responsive.paddingHorizontal(context),
        vertical: Responsive.paddingVertical(context),
      ),
      children: [
        ReportFilterBar(
          filters: [
            for (final filter in _DriverReportFilter.values)
              (
                key: filter.name,
                label: AppLocalization.get(context, filter.labelKey),
                count: count(filter),
              ),
          ],
          selected: _filter.name,
          onSelected: (name) =>
              setState(() => _filter = _DriverReportFilter.values.byName(name)),
        ),
        const SizedBox(height: AppSpacing.sm),
        ...reportDayGroups(
          context,
          orders: shown,
          dateOf: _dateOf,
          card: (order) => _card(context, order),
          emptyTitle: AppLocalization.get(context, 'report_filter_empty'),
        ),
      ],
    );
  }

  DateTime? _dateOf(Map<String, dynamic> order) => DateTime.tryParse(
    (order['reportAt'] ?? order['createdAt'] ?? '').toString(),
  );

  /// One record, short; a tap shows the whole order under it (the way,
  /// the goods price, the customer and why it ended so).
  Widget _card(BuildContext context, Map<String, dynamic> order) {
    final kind = _DriverReportFilter.of(order);
    final delivered = kind == _DriverReportFilter.delivered;
    final notSelected = kind == _DriverReportFilter.notSelected;
    final id = '${order['recordType'] ?? ''}:${order['_id'] ?? ''}';
    final orderId = order['_id']?.toString() ?? '';
    final price = (order['price'] as num?)?.toDouble() ?? 0;
    final offeredPrice = moneyOf(order['offeredPrice']);
    final goods = OrderCardParts.goodsPriceOf(order);
    final details = [
      reportTimeOf(_dateOf(order)),
      if (delivered && price > 0)
        AppLocalization.get(
          context,
          'report_delivery_price',
        ).replaceAll('%s', moneyNumber(price)),
      if (notSelected && offeredPrice > 0)
        AppLocalization.get(
          context,
          'your_offer_price',
        ).replaceAll('%s', moneyNumber(offeredPrice)),
      if (goods != null)
        AppLocalization.get(
          context,
          'report_goods_price',
        ).replaceAll('%s', moneyNumber(goods)),
    ].where((part) => part.isNotEmpty).join(' · ');
    final open = _expanded.contains(id);

    return ReportOrderCard(
      id: id,
      order: order,
      statusLabel: AppLocalization.get(
        context,
        delivered
            ? 'status_completed'
            : notSelected
            ? 'offer_not_selected_status'
            : 'rejected',
      ),
      statusTone: delivered
          ? AppTone.success
          : notSelected
          ? AppTone.warning
          : AppTone.danger,
      details: details,
      onTap: () => setState(() {
        if (!_expanded.remove(id)) _expanded.add(id);
      }),
      actions: [
        if (delivered && order['customerRating'] is num)
          ReportRatingMark(
            id: id,
            rating: (order['customerRating'] as num).toInt(),
          )
        else if (delivered)
          FeatureOn(
            AppFeature.ratings,
            child: TextButton.icon(
              key: Key('rateCustomer:$orderId'),
              onPressed: () => _rateCustomer(orderId),
              icon: const Icon(Icons.star_border_rounded, size: 18),
              label: Text(AppLocalization.get(context, 'report_rate')),
            ),
          ),
        Icon(
          open ? Icons.expand_less : Icons.expand_more,
          color: Theme.of(context).colorScheme.onSurfaceVariant,
        ),
      ],
      expanded: open ? _more(context, order, kind) : null,
    );
  }

  Widget _more(
    BuildContext context,
    Map<String, dynamic> order,
    _DriverReportFilter kind,
  ) {
    final scheme = Theme.of(context).colorScheme;
    final phone = order['phone']?.toString() ?? '';
    final acceptedPrice = moneyOf(order['acceptedPrice']);
    final warning = appToneStyle(context, AppTone.warning).foreground;
    Widget reason(String text, Color color) => Row(
      children: [
        Icon(Icons.info_outline, size: 13, color: color),
        const SizedBox(width: 4),
        Expanded(
          child: Text(
            text,
            style: TextStyle(
              fontSize: 12,
              color: color,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
      ],
    );
    return Column(
      key: Key('reportMore:${order['recordType']}:${order['_id']}'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        OrderItemsBox(order: order, maxLines: 3),
        const SizedBox(height: 8),
        OrderRoute(order: order),
        if (OrderCardParts.goodsPriceOf(order) != null) ...[
          const SizedBox(height: 8),
          GoodsPriceStrip(order: order, forDriver: true),
        ],
        if (order['customerId'] is Map) ...[
          const SizedBox(height: 10),
          OrderPersonRow.customerOf(
            context,
            order,
            contact: phone.isEmpty
                ? null
                : Text(
                    phone,
                    textDirection: TextDirection.ltr,
                    style: TextStyle(
                      fontSize: 13,
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
          ),
        ],
        if (kind == _DriverReportFilter.notSelected) ...[
          const SizedBox(height: 6),
          reason(
            AppLocalization.get(context, 'offer_not_selected_reason'),
            warning,
          ),
          if (acceptedPrice > 0) ...[
            const SizedBox(height: 4),
            Text(
              AppLocalization.get(
                context,
                'winning_offer_price',
              ).replaceAll('%s', moneyNumber(acceptedPrice)),
              style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant),
            ),
          ],
        ] else if (kind == _DriverReportFilter.rejected) ...[
          const SizedBox(height: 6),
          reason(
            AppLocalization.get(
              context,
              order['reason'] == 'offer_expired'
                  ? 'reject_reason_expired'
                  : 'reject_reason_driver',
            ),
            scheme.error,
          ),
        ],
        // «بلّغ» on a delivered order too (the owner, 2026-12-23).
        if (kind == _DriverReportFilter.delivered)
          ReportOrderButtons(
            token: widget.token,
            about: {'orderId': order['_id']?.toString() ?? ''},
            types: ['user', if (order['storeOrderId'] != null) 'store'],
          ),
        const SizedBox(height: AppSpacing.sm),
      ],
    );
  }
}

/// The driver's report filters (the owner, 2026-12-08): all, delivered,
/// offers not chosen, refused.
enum _DriverReportFilter {
  all('report_filter_all'),
  delivered('report_filter_delivered'),
  notSelected('report_filter_not_selected'),
  rejected('report_filter_rejected');

  const _DriverReportFilter(this.labelKey);
  final String labelKey;

  static _DriverReportFilter of(Map<String, dynamic> order) =>
      switch (order['recordType']) {
        'delivered' => delivered,
        'offer_not_selected' => notSelected,
        _ => rejected,
      };
}

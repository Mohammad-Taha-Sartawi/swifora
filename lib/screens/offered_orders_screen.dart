import 'dart:async';
import '../services/poll_gate.dart';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../bloc/app/app_bloc.dart';
import '../bloc/notification/notification_bloc.dart';
import '../bloc/notification/notification_event.dart';
import '../services/localization_service.dart';
import '../services/provider_service.dart';
import '../services/responsive.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../services/error_text.dart';
import '../widgets/order_card_parts.dart';
import '../widgets/price_change.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_notification_bell.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/rating_summary_bar.dart';
import 'rejected_orders_screen.dart';
import '../services/list_screen_navigation.dart';
import '../services/money.dart';
import '../services/money_settings_service.dart';
import '../services/offer_service.dart';

class OfferedOrdersScreen extends StatefulWidget {
  final List<Map<String, dynamic>> orders;
  final String token;
  final VoidCallback? onRefresh;
  const OfferedOrdersScreen({
    super.key,
    required this.orders,
    required this.token,
    this.onRefresh,
  });

  @override
  State<OfferedOrdersScreen> createState() => _OfferedOrdersScreenState();
}

class _OfferedOrdersScreenState extends State<OfferedOrdersScreen>
    with ListScreenNavigation {
  final ProviderService _providerService = ProviderService();
  late final List<Map<String, dynamic>> _orders = List.of(widget.orders);
  StreamSubscription? _offerNotSelectedSub;
  StreamSubscription? _offerAcceptedSub;
  Timer? _refreshTimer;
  final PollGate _poll = PollGate();
  bool _refreshing = false;
  final Set<String> _withdrawing = {};

  /// Offers whose new price is being sent.
  final Set<String> _changingPrice = {};

  @override
  void initState() {
    super.initState();
    unawaited(MoneySettingsService().refreshPricing(widget.token));

    context.read<NotificationBloc>().add(
      LoadNotifications(token: widget.token),
    );

    _offerNotSelectedSub = SocketService.instance.onOfferNotSelected.listen((
      data,
    ) {
      if (!mounted) return;

      final orderId = data['orderId']?.toString();
      if (orderId == null || orderId.isEmpty) return;

      final wasListed = _orders.any(
        (order) => order['_id']?.toString() == orderId,
      );
      setState(
        () =>
            _orders.removeWhere((order) => order['_id']?.toString() == orderId),
      );
      widget.onRefresh?.call();

      if (!wasListed) return;

      final price = moneyOf(data['price']);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            data['byAdmin'] == true
                ? AppLocalization.get(context, 'offer_rejected_by_team_body')
                : AppLocalization.get(
                    context,
                    'another_driver_selected_body',
                  ).replaceAll('%s', moneyNumber(price)),
          ),
          action: SnackBarAction(
            label: AppLocalization.get(context, 'view_reports'),
            onPressed: _openReports,
          ),
        ),
      );
    });

    _offerAcceptedSub = SocketService.instance.onOfferAccepted.listen((data) {
      if (!mounted) return;

      final orderId = data['orderId']?.toString();
      if (orderId != null && orderId.isNotEmpty) {
        setState(
          () => _orders.removeWhere(
            (order) => order['_id']?.toString() == orderId,
          ),
        );
      }
      widget.onRefresh?.call();
      _refresh();
    });

    _refreshTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (_poll.shouldRun(context)) _refresh();
    });
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    _offerNotSelectedSub?.cancel();
    _offerAcceptedSub?.cancel();
    super.dispose();
  }

  Future<void> _refresh({bool userInitiated = false}) async {
    if (_refreshing) return;
    _refreshing = true;

    try {
      final orders = await _providerService.getOfferedOrders(widget.token);
      if (!mounted) return;

      setState(() {
        _orders
          ..clear()
          ..addAll(orders);
      });
    } catch (_) {
      // Keep the current list; the next refresh retries.
      if (userInitiated && mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'refresh_failed'),
        );
      }
    } finally {
      _refreshing = false;
    }
  }

  void _openReports() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => RejectedOrdersScreen(token: widget.token),
      ),
    );
  }

  @override
  String get listScreenTag => 'driver:offered';

  @override
  Widget build(BuildContext context) {
    trackListItems(_orders.length);
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final scheme = Theme.of(context).colorScheme;

    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          backgroundColor: scheme.surface,
          elevation: 0,
          title: Text(
            AppLocalization.get(context, 'offered_orders_btn'),
            style: TextStyle(
              color: scheme.onSurface,
              fontWeight: FontWeight.bold,
              fontSize: 15,
            ),
          ),
          centerTitle: true,
          leading: IconButton(
            icon: Icon(Icons.arrow_back, color: scheme.onSurface),
            onPressed: () => Navigator.pop(context),
          ),
          actions: [AppNotificationBell(token: widget.token)],
        ),
        body: SafeArea(
          top: false,
          child: RefreshIndicator(
            onRefresh: () async {
              await _refresh(userInitiated: true);
              widget.onRefresh?.call();
            },
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 600),
                child: _orders.isEmpty
                    ? ListView(
                        children: [
                          Padding(
                            padding: const EdgeInsets.all(40),
                            child: Column(
                              children: [
                                Icon(
                                  Icons.local_offer_outlined,
                                  size: 48,
                                  color: scheme.onSurfaceVariant,
                                ),
                                const SizedBox(height: 12),
                                Text(
                                  AppLocalization.get(
                                    context,
                                    'no_offered_orders',
                                  ),
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                    fontSize: 16,
                                    color: scheme.onSurfaceVariant,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      )
                    : ListView.builder(
                        padding: EdgeInsets.symmetric(
                          horizontal: Responsive.paddingHorizontal(context),
                          vertical: Responsive.paddingVertical(context),
                        ),
                        itemCount: _orders.length,
                        itemBuilder: (context, index) {
                          final o = _orders[index];
                          return _buildOrderCard(context, o, scheme);
                        },
                      ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// An offer waiting for the customer, read as a new order is (the owner,
  /// 2026-12-08): the way, what was asked for, the goods price, the
  /// customer, then the offer and its actions.
  Widget _buildOrderCard(
    BuildContext context,
    Map<String, dynamic> o,
    ColorScheme scheme,
  ) {
    final phone = (o['phone'] ?? '').toString();
    final offeredPrice = (o['offeredPrice'] as num?)?.toDouble() ?? 0;
    final offeredTime = (o['offeredTime'] as num?)?.toInt() ?? 0;
    final goodsPrice = OrderCardParts.goodsPriceOf(o);

    return Card(
      margin: const EdgeInsets.only(bottom: 16),
      elevation: 0,
      color: Theme.of(context).cardColor,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: scheme.outlineVariant),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            OrderCardHeader(
              order: o,
              trailing: AppStatusChip(
                label: AppLocalization.get(context, 'awaiting_response'),
                tone: AppTone.info,
              ),
            ),
            const SizedBox(height: 14),
            OrderRoute(order: o, storeActions: true),
            const SizedBox(height: 12),
            OrderItemsBox(order: o),
            if (goodsPrice != null) ...[
              const SizedBox(height: 12),
              GoodsPriceStrip(order: o, forDriver: true),
            ],
            const SizedBox(height: 12),
            Divider(height: 1, color: scheme.outlineVariant),
            const SizedBox(height: 12),
            // How other drivers rated this customer.
            OrderPersonRow.customerOf(
              context,
              o,
              below: RatingSummaryBar.fromSummary(
                o['customerRatingSummary'],
                positiveLabelKey: 'positive_ratings_by_drivers',
                noRatingsKey: 'customer_no_ratings',
              ),
              contact: Text(
                phone.isNotEmpty
                    ? phone
                    : AppLocalization.get(context, 'hidden_phone'),
                textDirection: TextDirection.ltr,
                style: TextStyle(color: scheme.onSurfaceVariant),
              ),
            ),
            const SizedBox(height: 4),
            _buildOfferHighlight(context, scheme, offeredPrice, offeredTime),
            _buildChangePriceButton(context, o),
            _buildWithdrawButton(context, scheme, (o['_id'] ?? '').toString()),
          ],
        ),
      ),
    );
  }

  /// "تعديل السعر" on an offer still waiting for the customer: the new
  /// price replaces it and the customer's offers show it at once.
  Widget _buildChangePriceButton(BuildContext context, Map<String, dynamic> o) {
    final offerId = o['offerId']?.toString() ?? '';
    if (offerId.isEmpty) return const SizedBox.shrink();
    final busy = _changingPrice.contains(offerId);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: SizedBox(
        width: double.infinity,
        height: AppSizes.buttonHeight,
        child: OutlinedButton.icon(
          key: Key('changeOfferPrice:${o['_id']}'),
          onPressed: busy ? null : () => _changeOfferPrice(o),
          icon: busy
              ? const SizedBox.shrink()
              : const Icon(Icons.edit_outlined),
          label: busy
              ? const AppButtonLoadingIndicator()
              : Text(AppLocalization.get(context, 'store_price_change_button')),
        ),
      ),
    );
  }

  Future<void> _changeOfferPrice(Map<String, dynamic> o) async {
    final offerId = o['offerId']?.toString() ?? '';
    final change = await showPriceChangeDialog(
      context,
      current: (o['offeredPrice'] as num?)?.toDouble(),
      min: MoneySettingsService.pricing.value.minPrice.toDouble(),
      max: OfferService.maxOfferPrice.toDouble(),
      invalidKey: 'driver_price_change_invalid',
      infoKey: 'driver_offer_price_info',
      sendKey: 'store_price_change_send',
    );
    if (change == null || !mounted) return;
    setState(() => _changingPrice.add(offerId));
    try {
      await _providerService.changeOfferPrice(
        widget.token,
        offerId,
        change.price,
      );
      if (!mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'driver_offer_price_changed'),
      );
    } catch (e) {
      if (mounted) AppFeedback.error(context, ErrorText.of(e));
    } finally {
      if (mounted) setState(() => _changingPrice.remove(offerId));
    }
    unawaited(_refresh());
  }

  Widget _buildWithdrawButton(
    BuildContext context,
    ColorScheme scheme,
    String orderId,
  ) {
    final busy = _withdrawing.contains(orderId);
    return SizedBox(
      width: double.infinity,
      height: AppSizes.buttonHeight,
      child: OutlinedButton.icon(
        key: Key('withdrawOffer:$orderId'),
        onPressed: busy || orderId.isEmpty ? null : () => _withdraw(orderId),
        style: OutlinedButton.styleFrom(
          foregroundColor: scheme.error,
          side: BorderSide(color: scheme.error.withValues(alpha: 0.6)),
        ),
        icon: busy ? const SizedBox.shrink() : const Icon(Icons.undo),
        label: busy
            ? const AppButtonLoadingIndicator()
            : Text(AppLocalization.get(context, 'withdraw_offer')),
      ),
    );
  }

  Future<void> _withdraw(String orderId) async {
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'withdraw_offer_confirm_title'),
      message: AppLocalization.get(context, 'withdraw_offer_confirm'),
      confirmLabel: AppLocalization.get(context, 'withdraw_offer'),
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    setState(() => _withdrawing.add(orderId));
    try {
      await _providerService.withdrawOffer(widget.token, orderId);
      if (!mounted) return;
      setState(
        () => _orders.removeWhere((o) => o['_id']?.toString() == orderId),
      );
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'withdraw_offer_done'),
      );
    } on OfferNoLongerOpen {
      if (!mounted) return;
      AppFeedback.warning(
        context,
        AppLocalization.get(context, 'withdraw_offer_gone'),
      );
      unawaited(_refresh());
    } catch (_) {
      if (!mounted) return;
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'something_went_wrong'),
      );
    } finally {
      if (mounted) setState(() => _withdrawing.remove(orderId));
    }
    widget.onRefresh?.call();
  }

  Widget _buildOfferHighlight(
    BuildContext context,
    ColorScheme scheme,
    double price,
    int time,
  ) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: scheme.secondaryContainer,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  AppLocalization.get(context, 'your_price'),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: scheme.onSecondaryContainer,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  moneyText(price),
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                    color: scheme.onSecondaryContainer,
                  ),
                ),
              ],
            ),
          ),
          if (time > 0) ...[
            Container(
              width: 1,
              height: 44,
              color: scheme.onSecondaryContainer.withValues(alpha: 0.25),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    AppLocalization.get(context, 'offer_time'),
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: scheme.onSecondaryContainer,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '$time ${AppLocalization.get(context, 'minutes_suffix')}',
                    style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.bold,
                      color: scheme.onSecondaryContainer,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

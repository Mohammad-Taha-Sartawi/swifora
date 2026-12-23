import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'dart:async';
import '../bloc/app/app_bloc.dart';
import '../bloc/offer/offer_bloc.dart';
import '../services/live_refresh.dart';
import '../services/location_catalog.dart';
import '../services/localization_service.dart';
import '../services/order_service.dart';
import '../services/provider_service.dart';
import '../services/responsive.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_busy_actions.dart';
import '../widgets/delivery_code_dialog.dart';
import '../widgets/handover_code_dialog.dart';
import '../widgets/order_card_parts.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_phone_link.dart';
import '../widgets/ui/app_stale_note.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/rating_summary_bar.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/governorate_scope_warning.dart';
import '../widgets/ui/private_car_warning.dart';
import 'submit_offer_screen.dart';
import '../services/error_text.dart';

class OrderDetailScreen extends StatefulWidget {
  final String token;
  final String orderId;
  const OrderDetailScreen({
    super.key,
    required this.token,
    required this.orderId,
  });

  @override
  State<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends State<OrderDetailScreen>
    with AppBusyActions, LiveRefresh {
  final OrderService _orderService = OrderService();
  final ProviderService _providerService = ProviderService();

  Map<String, dynamic>? _order;
  bool _loading = true;
  String? _error;
  final List<StreamSubscription> _socketSubs = [];

  @override
  void initState() {
    super.initState();
    _load();
    for (final stream in [
      SocketService.instance.onNewOffer,
      SocketService.instance.onOfferAccepted,
      SocketService.instance.onOrderStatusChanged,
    ]) {
      _socketSubs.add(
        stream.listen((_) {
          if (mounted) _load();
        }),
      );
    }
    _socketSubs.add(
      SocketService.instance.onDeliveryConfirmationResult.listen((data) {
        if (!mounted) return;
        _load();
        final approved = data['approved'] == true;
        if (approved) {
          AppFeedback.success(
            context,
            AppLocalization.get(context, 'delivery_confirmed_provider'),
          );
        } else {
          AppFeedback.warning(
            context,
            AppLocalization.get(context, 'delivery_rejected_provider'),
          );
        }
      }),
    );
    _socketSubs.add(
      SocketService.instance.onOfferNotSelected.listen((data) {
        if (!mounted) return;
        if (data['orderId']?.toString() != widget.orderId) return;

        _load();
        final price = (data['price'] as num?)?.toInt() ?? 0;
        AppFeedback.warning(
          context,
          AppLocalization.get(
            context,
            'another_driver_selected_body',
          ).replaceAll('%d', '$price'),
        );
      }),
    );
  }

  @override
  void dispose() {
    for (final subscription in _socketSubs) {
      subscription.cancel();
    }
    super.dispose();
  }

  @override
  Future<void> refreshLive() => _load();

  /// Once the order is on screen a reload is silent; one that fails keeps
  /// it, with the "not refreshed" line above.
  Future<void> _load() async {
    if (_order == null) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }

    try {
      final order = await _orderService.getOrder(widget.token, widget.orderId);
      if (!mounted) return;
      setState(() {
        _order = order;
        _error = null;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = ErrorText.of(error);
        _loading = false;
      });
    }
  }

  String _statusLabel(String? status) {
    switch (status) {
      case 'pending':
        return AppLocalization.get(context, 'status_pending');
      case 'offered':
        return AppLocalization.get(context, 'status_offered');
      case 'accepted':
        return AppLocalization.get(context, 'status_accepted');
      case 'fulfilling':
        return AppLocalization.get(context, 'status_fulfilling');
      case 'completed':
        return AppLocalization.get(context, 'status_completed');
      default:
        return status ?? '';
    }
  }

  AppTone _statusTone(String? status) {
    switch (status) {
      case 'pending':
        return AppTone.warning;
      case 'offered':
        return AppTone.info;
      case 'accepted':
        return AppTone.primary;
      case 'fulfilling':
        return AppTone.accent;
      case 'completed':
        return AppTone.success;
      default:
        return AppTone.neutral;
    }
  }

  Future<void> _markFulfilling() async {
    // A store order starts with the store's hand-over code.
    if (_order?['storeOrderId'] != null) {
      final code = await showHandoverCodeDialog(context, order: _order!);
      if (code == null || !mounted) return;
      await runBusyAction('trip', () => _sendFulfilling(code: code));
      return;
    }
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'start_delivery_confirm_title'),
      message: AppLocalization.get(context, 'start_delivery_confirm_message'),
      confirmLabel: AppLocalization.get(context, 'start_delivery'),
    );
    if (!confirmed || !mounted) return;
    await runBusyAction('trip', _sendFulfilling);
  }

  Future<void> _sendFulfilling({String? code}) async {
    try {
      await _providerService.markFulfilling(
        widget.token,
        widget.orderId,
        code: code,
      );
      await _load();
      if (!mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'status_updated'),
      );
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  Future<void> _markComplete() async {
    // An order with the customer's delivery code: the driver types it.
    if (_order?['deliveryCodeRequired'] == true) {
      final answer = await showDeliveryCodeDialog(context);
      if (answer == null || !mounted) return;
      await runBusyAction(
        'trip',
        () => _sendComplete(code: answer.code, withoutCode: answer.withoutCode),
      );
      return;
    }
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'complete_delivery_confirm_title'),
      message: AppLocalization.get(
        context,
        'complete_delivery_confirm_message',
      ),
      confirmLabel: AppLocalization.get(context, 'confirm_delivery'),
    );
    if (!confirmed || !mounted) return;
    await runBusyAction('trip', _sendComplete);
  }

  Future<void> _sendComplete({String? code, bool withoutCode = false}) async {
    try {
      final completed = await _providerService.markComplete(
        widget.token,
        widget.orderId,
        code: code,
        withoutCode: withoutCode,
      );
      await _load();
      if (!mounted) return;
      if (completed) {
        AppFeedback.success(
          context,
          AppLocalization.get(context, 'delivery_code_completed'),
        );
      } else {
        AppFeedback.info(
          context,
          AppLocalization.get(context, 'waiting_customer_confirmation'),
        );
      }
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  Future<void> _submitOffer() async {
    final cooldownUntil = DateTime.tryParse(
      _order?['offerCooldownUntil']?.toString() ?? '',
    );

    if (cooldownUntil != null && cooldownUntil.isAfter(DateTime.now())) {
      final seconds = cooldownUntil.difference(DateTime.now()).inSeconds;

      AppFeedback.warning(
        context,
        '${AppLocalization.get(context, 'offer_cooldown_active')} - '
        '${AppLocalization.get(context, 'cooldown_remaining').replaceAll('%d', '$seconds')}',
      );
      return;
    }

    final order = _order;
    if (order != null && order['outsideArea'] == true) {
      final orderArea = (order['area'] ?? '').toString().trim();
      final providerCity = (order['providerCity'] ?? '').toString().trim();
      final providerArea = (order['providerArea'] ?? '').toString().trim();
      final providerGovernorate = (order['providerGovernorate'] ?? '')
          .toString()
          .trim();
      final providerPlace =
          providerCity.isNotEmpty && providerCity != 'من المحافظة نفسها'
          ? providerCity
          : (providerArea.isNotEmpty
                ? providerArea
                : AppLocalization.get(context, 'area_region'));
      final governorate = providerGovernorate.isEmpty
          ? AppLocalization.get(context, 'your_governorate')
          : providerGovernorate;

      final proceed = await showGovernorateScopeWarning(
        context,
        title: AppLocalization.get(context, 'governorate_outside_area_title'),
        message:
            AppLocalization.get(context, 'governorate_outside_area_message')
                .replaceFirst(
                  '%s',
                  LocationCatalog.localize(context, orderArea),
                )
                .replaceFirst(
                  '%s',
                  LocationCatalog.localize(context, governorate),
                )
                .replaceFirst(
                  '%s',
                  LocationCatalog.localize(context, providerPlace),
                ),
        note: AppLocalization.get(context, 'governorate_outside_area_note'),
        confirmLabel: AppLocalization.get(
          context,
          'governorate_outside_area_confirm',
        ),
      );

      if (!proceed || !mounted) return;
    }

    // A private car and a ride: «احذر» first (the owner, 2026-12-21).
    final current = _order;
    if (current != null) {
      if (!await confirmPrivateCarRide(context, current) || !mounted) return;
    }

    await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider(
          create: (_) => OfferBloc(),
          child: SubmitOfferScreen(
            token: widget.token,
            orderId: widget.orderId,
            order: _order,
          ),
        ),
      ),
    );

    if (mounted) {
      _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(AppLocalization.get(context, 'order_details')),
          centerTitle: true,
        ),
        body: SafeArea(
          top: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: _buildBody(context),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }

    final order = _order;
    if (order == null) {
      return _error == null
          ? const SizedBox()
          : AppErrorState(message: _error!, onRetry: _load);
    }
    if (_error == null) return _buildOrder(context, order);
    return Column(
      children: [
        AppStaleNote(onRetry: _load),
        Expanded(child: _buildOrder(context, order)),
      ],
    );
  }

  Widget _buildOrder(BuildContext context, Map<String, dynamic> order) {
    final status = order['status']?.toString() ?? '';
    final completionRequested =
        order['completionRequestedAt'] != null &&
        order['completionRequestedAt'].toString().isNotEmpty;
    final myOffer = order['myOffer'];
    final hasOffer = myOffer is Map;
    final rejected = order['rejected'] == true;
    final price = (order['price'] as num?)?.toDouble() ?? 0;
    final phone = order['phone']?.toString() ?? '';

    return ListView(
      padding: EdgeInsets.symmetric(
        horizontal: Responsive.paddingHorizontal(context),
        vertical: Responsive.paddingVertical(context),
      ),
      children: [
        Card(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // The order as every card reads it (the owner, 2026-12-08).
                OrderCardHeader(
                  order: order,
                  trailing: AppStatusChip(
                    label: _statusLabel(status),
                    tone: _statusTone(status),
                  ),
                ),
                const SizedBox(height: 12),
                OrderRoute(order: order, storeActions: true),
                const SizedBox(height: 10),
                OrderItemsBox(order: order),
                if (OrderCardParts.goodsPriceOf(order) != null) ...[
                  const SizedBox(height: 10),
                  GoodsPriceStrip(order: order, forDriver: true),
                ],
                if (order['customerId'] is Map) ...[
                  const SizedBox(height: 12),
                  OrderPersonRow.customerOf(
                    context,
                    order,
                    contact: phone.isEmpty ? null : AppPhoneLink(phone: phone),
                    // Shown when the server sends it (drivers only).
                    below: order.containsKey('customerRatingSummary')
                        ? RatingSummaryBar.fromSummary(
                            order['customerRatingSummary'],
                            positiveLabelKey: 'positive_ratings_by_drivers',
                            noRatingsKey: 'customer_no_ratings',
                          )
                        : null,
                  ),
                ] else if (phone.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  AppPhoneLink(phone: phone),
                ],
                if (price > 0) ...[
                  const SizedBox(height: 10),
                  Text(
                    '${AppLocalization.get(context, 'price')}: $price ${AppLocalization.get(context, 'shekel')}',
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      color: appToneStyle(context, AppTone.success).foreground,
                    ),
                  ),
                ],
                if (hasOffer) ...[
                  const SizedBox(height: 10),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: appToneStyle(context, AppTone.warning).background,
                      borderRadius: BorderRadiusDirectional.circular(
                        AppRadius.sm,
                      ),
                    ),
                    child: Text(
                      '${AppLocalization.get(context, 'your_price')}: '
                      '${myOffer['price']} ${AppLocalization.get(context, 'shekel')}'
                      ' · '
                      '${AppLocalization.get(context, 'est_time').replaceAll('%d', '${myOffer['estimatedTime'] ?? 0}')}',
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w500,
                        color: appToneStyle(
                          context,
                          AppTone.warning,
                        ).foreground,
                      ),
                    ),
                  ),
                ],
                if (rejected) ...[
                  const SizedBox(height: 10),
                  Text(
                    AppLocalization.get(context, 'rejected'),
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        if (status == 'pending' || status == 'offered') ...[
          if (!hasOffer && !rejected)
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: _submitOffer,
                style: ElevatedButton.styleFrom(),
                child: Text(
                  AppLocalization.get(context, 'submit_offer_btn'),
                  style: const TextStyle(fontWeight: FontWeight.bold),
                ),
              ),
            ),
        ],
        if (status == 'accepted')
          SizedBox(
            width: double.infinity,
            child: ElevatedButton(
              onPressed: isActionBusy('trip') ? null : _markFulfilling,
              style: ElevatedButton.styleFrom(
                backgroundColor: appToneStyle(context, AppTone.info).solid,
                foregroundColor: appToneStyle(context, AppTone.info).onSolid,
              ),
              child: Text(
                AppLocalization.get(context, 'start_delivery'),
                style: const TextStyle(fontWeight: FontWeight.bold),
              ),
            ),
          ),
        if (status == 'fulfilling')
          completionRequested
              ? Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: appToneStyle(context, AppTone.warning).background,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: appToneStyle(context, AppTone.warning).border,
                    ),
                  ),
                  child: Text(
                    AppLocalization.get(
                      context,
                      'awaiting_delivery_confirmation',
                    ),
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontWeight: FontWeight.bold,
                      color: appToneStyle(context, AppTone.warning).foreground,
                    ),
                  ),
                )
              : SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: isActionBusy('trip') ? null : _markComplete,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: appToneStyle(
                        context,
                        AppTone.success,
                      ).solid,
                      foregroundColor: appToneStyle(
                        context,
                        AppTone.success,
                      ).onSolid,
                    ),
                    child: Text(
                      AppLocalization.get(context, 'confirm_delivery'),
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                ),
      ],
    );
  }
}

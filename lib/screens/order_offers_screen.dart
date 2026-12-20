import 'package:flutter/material.dart';
import '../widgets/store_batch_parts.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'dart:async';
import '../bloc/offer/offer_bloc.dart';
import '../bloc/offer/offer_event.dart';
import '../bloc/offer/offer_state.dart';
import '../services/responsive.dart';
import '../services/location_catalog.dart';
import '../services/localization_service.dart';
import '../services/order_service.dart';
import '../services/insurance_service.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../models/offer_model.dart';
import '../bloc/app/app_bloc.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/cancel_order_reason_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/rating_summary_bar.dart';
import '../services/list_screen_navigation.dart';
import '../widgets/order_card_parts.dart';
import 'order_edit_screen.dart';
import '../widgets/ui/copyable_id.dart';
import '../widgets/ui/driver_photo_avatar.dart';
import '../widgets/ui/verified_badge.dart';

class OrderOffersScreen extends StatefulWidget {
  final String token, orderId;
  const OrderOffersScreen({
    super.key,
    required this.token,
    required this.orderId,
  });
  @override
  State<OrderOffersScreen> createState() => _OrderOffersScreenState();
}

class _OrderOffersScreenState extends State<OrderOffersScreen>
    with ListScreenNavigation {
  final Set<String> _expiredOfferIds = {};
  final OrderService _orderService = OrderService();
  Timer? _offerTimer;
  StreamSubscription? _newOfferSub;
  StreamSubscription? _offerCancelledSub;
  StreamSubscription? _offerWithdrawnSub;
  StreamSubscription? _statusSub;
  bool _cancelRequested = false;
  bool _resendRequested = false;
  // Set while an accept request is on its way; blocks a second tap.
  bool _acceptInFlight = false;
  bool _orderWindowExpired = false;
  bool _driverUnavailable = false;
  bool _driverTakenDialogOpen = false;
  String _orderType = '';
  int _rejectedByDriversCount = 0;
  // The order's status, once loaded (null until then or if loading failed).
  String? _orderStatus;

  /// The order itself, once loaded: shown at the top, so the customer sees
  /// what they asked for while drivers price it (the owner, 2026-12-19).
  Map<String, dynamic>? _order;

  /// Above offers the order shows two lines; a tap opens it in full.
  bool _summaryOpen = false;

  /// An order a store prepared: cancelling it tells the store.
  bool _fromStore = false;

  // The customer may cancel while offers are open and after accepting one
  // until the driver starts (the server's rule). Unknown: keep the button,
  // the server still decides.
  /// Never an order from a store: the store made it for this customer once
  /// they agreed to its price (the owner, 2026-12-12).
  bool get _canCancel =>
      !_fromStore &&
      (_orderStatus == null ||
          const {'pending', 'offered', 'accepted'}.contains(_orderStatus));

  /// «عدّل الطلب» (the owner, 2026-12-20): until the first price offer
  /// (shown only while no offer is listed), never a store's order.
  bool get _canEdit =>
      _order != null && !_fromStore && _orderStatus == 'pending';

  Future<void> _openEdit() async {
    final order = _order;
    if (order == null) return;
    final saved = await Navigator.of(context).push<Map<String, dynamic>>(
      MaterialPageRoute(
        builder: (_) => OrderEditScreen(token: widget.token, order: order),
      ),
    );
    if (!mounted || saved == null) return;
    setState(() => _order = {...order, ...saved});
    _loadOrderWindowState();
  }

  @override
  void initState() {
    super.initState();
    context.read<OfferBloc>().add(
      LoadOffersEvent(token: widget.token, orderId: widget.orderId),
    );
    _loadOrderWindowState();
    _newOfferSub = SocketService.instance.onNewOffer.listen((data) {
      if (!mounted) {
        return;
      }

      final incomingOrderId = data['orderId']?.toString();

      if (incomingOrderId == null || incomingOrderId == widget.orderId) {
        context.read<OfferBloc>().add(
          LoadOffersEvent(token: widget.token, orderId: widget.orderId),
        );
      }
    });
    _offerWithdrawnSub = SocketService.instance.onOfferWithdrawn.listen((data) {
      if (!mounted) return;
      if (data['orderId']?.toString() != widget.orderId) return;
      context.read<OfferBloc>().add(
        LoadOffersEvent(token: widget.token, orderId: widget.orderId),
      );
      _loadOrderWindowState();
      AppFeedback.info(
        context,
        AppLocalization.get(
          context,
          data['byAdmin'] == true
              ? 'offer_removed_by_team'
              : 'offer_withdrawn_by_driver',
        ),
      );
    });
    _offerCancelledSub = SocketService.instance.onOfferCancelled.listen((data) {
      if (!mounted) return;

      final incomingOrderId = data['orderId']?.toString();
      if (incomingOrderId == null || incomingOrderId != widget.orderId) return;

      setState(() => _driverUnavailable = true);
      context.read<OfferBloc>().add(
        LoadOffersEvent(token: widget.token, orderId: widget.orderId),
      );
      _loadOrderWindowState();
      _showDriverTakenDialog();
    });
    // The team cancelled the order (audit 2026-12-10): the screen says so
    // and closes, instead of waiting on offers that are closed.
    _statusSub = SocketService.instance.onOrderStatusChanged.listen((data) {
      if (!mounted || data['orderId']?.toString() != widget.orderId) return;
      if (data['status']?.toString() == 'cancelled') {
        if (_cancelRequested) return;
        AppFeedback.info(
          context,
          AppLocalization.get(context, 'order_cancelled'),
        );
        Navigator.maybePop(context);
        return;
      }
      _loadOrderWindowState();
    });
    _offerTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) {
        return;
      }

      final state = context.read<OfferBloc>().state;

      if (state is OffersLoaded) {
        var shouldReload = false;

        for (final offer in state.offers) {
          final expiresAt = offer.expiresAt;

          if (offer.status == 'pending' &&
              expiresAt != null &&
              !expiresAt.isAfter(DateTime.now()) &&
              _expiredOfferIds.add(offer.id)) {
            shouldReload = true;
          }
        }

        setState(() {});

        if (shouldReload) {
          _loadOrderWindowState();
          context.read<OfferBloc>().add(
            LoadOffersEvent(token: widget.token, orderId: widget.orderId),
          );
        }
      }
    });
  }

  @override
  void dispose() {
    _offerTimer?.cancel();
    _newOfferSub?.cancel();
    _offerCancelledSub?.cancel();
    _offerWithdrawnSub?.cancel();
    _statusSub?.cancel();
    super.dispose();
  }

  Future<void> _loadOrderWindowState() async {
    try {
      final order = await _orderService.getOrder(widget.token, widget.orderId);

      if (!mounted) {
        return;
      }

      setState(() {
        _order = order;
        _orderWindowExpired =
            order['status'] == 'pending' &&
            order['offerWindowExpiredAt'] != null;
        _orderType = order['type']?.toString() ?? '';
        _orderStatus = order['status']?.toString();
        _fromStore = order['storeOrderId'] != null;
        _rejectedByDriversCount =
            (order['rejectedByDriversCount'] as num?)?.toInt() ?? 0;
      });
    } catch (_) {}
  }

  void _resendOrder() {
    // One resend at a time (a second tap would end the new round's offers).
    if (_resendRequested) return;
    setState(() => _resendRequested = true);
    context.read<OfferBloc>().add(
      ResendOrderEvent(token: widget.token, orderId: widget.orderId),
    );
  }

  String _typeLabel(String type) {
    switch (type) {
      case 'product':
        return AppLocalization.get(context, 'product');
      case 'people':
        return AppLocalization.get(context, 'people');
      case 'goods':
        return AppLocalization.get(context, 'goods');
      default:
        return type;
    }
  }

  @override
  String get listScreenTag => 'offers:${widget.orderId}';

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final typeLabel = _typeLabel(_orderType);
    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(
            typeLabel.isEmpty
                ? AppLocalization.get(context, 'offers_list')
                : '${AppLocalization.get(context, 'offers_list')} • $typeLabel',
          ),
          centerTitle: true,
        ),
        body: SafeArea(
          top: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: BlocConsumer<OfferBloc, OfferState>(
                listener: (context, state) {
                  // Only the accept's own result frees the button: a list
                  // reload finishing meanwhile must not.
                  if (_acceptInFlight &&
                      (state is OfferConflict ||
                          (state is OffersLoaded &&
                              state.after == OfferAction.accept) ||
                          (state is OfferError &&
                              state.action == OfferAction.accept))) {
                    setState(() => _acceptInFlight = false);
                  }
                  if (state is OfferConflict) {
                    if (state.code == 'PROVIDER_TAKEN') {
                      setState(() => _driverUnavailable = true);
                      context.read<OfferBloc>().add(
                        LoadOffersEvent(
                          token: widget.token,
                          orderId: widget.orderId,
                        ),
                      );
                      _loadOrderWindowState();
                      _showDriverTakenDialog();
                    } else {
                      _showConflictDialog(
                        context,
                        state.message,
                        state.orderId,
                      );
                    }
                  }
                  if (state is OffersLoaded &&
                      state.after == OfferAction.cancel) {
                    _cancelRequested = false;
                    AppFeedback.info(
                      context,
                      AppLocalization.get(context, 'order_cancelled'),
                    );
                    Navigator.pop(context);
                    return;
                  }
                  if (state is OffersLoaded &&
                      state.after == OfferAction.resend) {
                    _resendRequested = false;
                    setState(() {
                      _orderWindowExpired = false;
                      _driverUnavailable = false;
                    });
                    _loadOrderWindowState();
                    AppFeedback.success(
                      context,
                      AppLocalization.get(context, 'order_resent'),
                    );
                  }
                  if (state is OffersLoaded &&
                      state.after == OfferAction.accept) {
                    _loadOrderWindowState();
                    AppFeedback.success(
                      context,
                      AppLocalization.get(context, 'offer_accepted_success'),
                    );
                  }
                  // The action went through; only the fresh list did not
                  // arrive. Say it worked, then fetch the list again.
                  if (state is OffersLoaded && state.reloadFailed) {
                    context.read<OfferBloc>().add(
                      LoadOffersEvent(
                        token: widget.token,
                        orderId: widget.orderId,
                      ),
                    );
                  }
                  if (state is OfferError) {
                    if (state.action == OfferAction.cancel) {
                      _cancelRequested = false;
                    }
                    if (state.action == OfferAction.resend) {
                      _resendRequested = false;
                    }
                  }
                },
                builder: (context, state) {
                  // The screen stays open when offers run out: the customer
                  // waits here for new ones (drivers may offer again).
                  trackListItems(null);
                  if (state is OfferLoading) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  if (state is OffersLoaded) {
                    if (state.offers.isEmpty) {
                      final order = _order;
                      return Align(
                        // With the order shown it sits at the top, the
                        // waiting line under it.
                        alignment: order == null
                            ? Alignment.center
                            : Alignment.topCenter,
                        child: SingleChildScrollView(
                          padding: EdgeInsets.symmetric(
                            horizontal: Responsive.paddingHorizontal(context),
                            vertical: Responsive.paddingVertical(context),
                          ),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (order != null) ...[
                                _orderSummary(context, order),
                                if (_canEdit) ...[
                                  const SizedBox(height: 10),
                                  SizedBox(
                                    width: double.infinity,
                                    child: OutlinedButton.icon(
                                      key: const Key('offersEditOrder'),
                                      onPressed: _openEdit,
                                      icon: const Icon(Icons.edit_outlined),
                                      label: Text(
                                        AppLocalization.get(
                                          context,
                                          'order_edit',
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                                const SizedBox(height: 24),
                              ],
                              Text(
                                _rejectedByDriversCount > 0
                                    ? AppLocalization.get(
                                        context,
                                        'order_rejected_by_drivers_count',
                                      ).replaceAll(
                                        '%d',
                                        '$_rejectedByDriversCount',
                                      )
                                    : AppLocalization.get(
                                        context,
                                        // Ended with no offer: say so rather
                                        // than "waiting for offers".
                                        _orderWindowExpired
                                            ? 'no_offers_in_time'
                                            : 'awaiting_driver_offers',
                                      ),
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  color: _rejectedByDriversCount > 0
                                      ? Theme.of(context).colorScheme.error
                                      : Theme.of(
                                          context,
                                        ).colorScheme.onSurfaceVariant,
                                  fontSize: 16,
                                  fontWeight: _rejectedByDriversCount > 0
                                      ? FontWeight.w600
                                      : FontWeight.normal,
                                ),
                              ),
                              const SizedBox(height: 24),
                              if (_orderWindowExpired ||
                                  _driverUnavailable) ...[
                                SizedBox(
                                  width: double.infinity,
                                  child: ElevatedButton.icon(
                                    onPressed: _resendOrder,
                                    icon: const Icon(Icons.refresh),
                                    label: Text(
                                      AppLocalization.get(
                                        context,
                                        'resend_order',
                                      ),
                                    ),
                                    style: ElevatedButton.styleFrom(),
                                  ),
                                ),
                                const SizedBox(height: 10),
                              ],
                              if (_canCancel) _cancelOrderButton(context),
                            ],
                          ),
                        ),
                      );
                    }
                    final hasDriverTakenOffer =
                        state.offers.any(
                          (offer) =>
                              offer.rejectionReason == 'provider_unavailable',
                        ) &&
                        !state.offers.any(
                          (offer) => offer.status == 'accepted',
                        );
                    final showDriverTakenNotice =
                        _driverUnavailable || hasDriverTakenOffer;
                    return Column(
                      children: [
                        if (showDriverTakenNotice)
                          Padding(
                            padding: EdgeInsets.fromLTRB(
                              Responsive.paddingHorizontal(context),
                              Responsive.paddingVertical(context),
                              Responsive.paddingHorizontal(context),
                              0,
                            ),
                            child: Container(
                              width: double.infinity,
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: appToneStyle(
                                  context,
                                  AppTone.warning,
                                ).background,
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: appToneStyle(
                                    context,
                                    AppTone.warning,
                                  ).border,
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    AppLocalization.get(
                                      context,
                                      'driver_taken_notification_title',
                                    ),
                                    style: TextStyle(
                                      fontWeight: FontWeight.bold,
                                      color: appToneStyle(
                                        context,
                                        AppTone.warning,
                                      ).foreground,
                                    ),
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    AppLocalization.get(
                                      context,
                                      'driver_taken_notification_body',
                                    ),
                                    style: TextStyle(
                                      fontSize: 12,
                                      color: appToneStyle(
                                        context,
                                        AppTone.warning,
                                      ).foreground,
                                    ),
                                  ),
                                  const SizedBox(height: 8),
                                  TextButton.icon(
                                    onPressed: _resendOrder,
                                    icon: const Icon(Icons.refresh, size: 18),
                                    label: Text(
                                      AppLocalization.get(
                                        context,
                                        'resend_order',
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        Expanded(
                          child: RefreshIndicator(
                            onRefresh: () async {
                              final bloc = context.read<OfferBloc>();
                              bloc.add(
                                LoadOffersEvent(
                                  token: widget.token,
                                  orderId: widget.orderId,
                                ),
                              );
                              await bloc.stream.firstWhere(
                                (s) => s is! OfferLoading,
                              );
                            },
                            child: ListView.builder(
                              padding: EdgeInsets.symmetric(
                                horizontal: Responsive.paddingHorizontal(
                                  context,
                                ),
                                vertical: Responsive.paddingVertical(context),
                              ),
                              // The order first, then its offers.
                              itemCount:
                                  state.offers.length +
                                  (_order == null ? 0 : 1),
                              itemBuilder: (_, index) {
                                final order = _order;
                                if (order != null && index == 0) {
                                  return Padding(
                                    padding: const EdgeInsets.only(bottom: 12),
                                    child: _orderSummary(
                                      context,
                                      order,
                                      compact: true,
                                    ),
                                  );
                                }
                                final i = order == null ? index : index - 1;
                                final o = state.offers[i];
                                final expiresAt = o.expiresAt;
                                final remainingSeconds = expiresAt == null
                                    ? 0
                                    : expiresAt
                                          .difference(DateTime.now())
                                          .inSeconds;
                                final expired =
                                    o.status == 'pending' &&
                                    expiresAt != null &&
                                    remainingSeconds <= 0;
                                return Card(
                                  margin: const EdgeInsets.only(bottom: 12),
                                  shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(12),
                                  ),
                                  child: Padding(
                                    padding: const EdgeInsets.all(16),
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            // The driver's photo once the
                                            // customer accepted this offer.
                                            DriverPhotoAvatar(
                                              key: ValueKey(
                                                'offerDriverPhoto:${o.id}',
                                              ),
                                              hasPhoto:
                                                  o.status == 'accepted' &&
                                                  o.providerHasPhoto,
                                              loadPhoto: () =>
                                                  _orderService.getDriverPhoto(
                                                    widget.token,
                                                    widget.orderId,
                                                  ),
                                              placeholder: Icon(
                                                Icons.person,
                                                color: Theme.of(
                                                  context,
                                                ).colorScheme.primary,
                                              ),
                                            ),
                                            const SizedBox(width: 8),
                                            Expanded(
                                              child: Column(
                                                crossAxisAlignment:
                                                    CrossAxisAlignment.start,
                                                children: [
                                                  Row(
                                                    children: [
                                                      Flexible(
                                                        child: Text(
                                                          o.providerName,
                                                          style:
                                                              const TextStyle(
                                                                fontWeight:
                                                                    FontWeight
                                                                        .bold,
                                                                fontSize: 16,
                                                              ),
                                                        ),
                                                      ),
                                                      if (o
                                                          .providerAccountVerified) ...[
                                                        const SizedBox(
                                                          width: 4,
                                                        ),
                                                        VerifiedBadge(
                                                          key: Key(
                                                            'offerVerifiedBadge:${o.id}',
                                                          ),
                                                          size: 18,
                                                        ),
                                                      ],
                                                      if (o.outsideArea) ...[
                                                        const SizedBox(
                                                          width: 8,
                                                        ),
                                                        Container(
                                                          padding:
                                                              const EdgeInsets.symmetric(
                                                                horizontal: 8,
                                                                vertical: 2,
                                                              ),
                                                          decoration: BoxDecoration(
                                                            color: appToneStyle(
                                                              context,
                                                              AppTone.warning,
                                                            ).background,
                                                            borderRadius:
                                                                BorderRadius.circular(
                                                                  999,
                                                                ),
                                                            border: Border.all(
                                                              color:
                                                                  appToneStyle(
                                                                    context,
                                                                    AppTone
                                                                        .warning,
                                                                  ).border,
                                                            ),
                                                          ),
                                                          child: Text(
                                                            AppLocalization.get(
                                                              context,
                                                              'provider_outside_area_badge',
                                                            ),
                                                            style: TextStyle(
                                                              fontSize: 11,
                                                              fontWeight:
                                                                  FontWeight
                                                                      .bold,
                                                              color:
                                                                  appToneStyle(
                                                                    context,
                                                                    AppTone
                                                                        .warning,
                                                                  ).foreground,
                                                            ),
                                                          ),
                                                        ),
                                                      ],
                                                    ],
                                                  ),
                                                  if (o
                                                      .providerPublicId
                                                      .isNotEmpty)
                                                    CopyableId(
                                                      id: o.providerPublicId,
                                                      child: Text(
                                                        'ID ${o.providerPublicId}',
                                                        style: TextStyle(
                                                          fontSize: 12,
                                                          color: Theme.of(context)
                                                              .colorScheme
                                                              .onSurfaceVariant,
                                                          fontWeight:
                                                              FontWeight.w500,
                                                        ),
                                                      ),
                                                    ),
                                                ],
                                              ),
                                            ),
                                            const SizedBox(width: 8),
                                            Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.end,
                                              children: [
                                                Text(
                                                  '${insuranceMoney(o.customerPrice)} ${AppLocalization.get(context, 'shekel')}',
                                                  key: Key(
                                                    'offerPrice_${o.id}',
                                                  ),
                                                  // Prices in gold, large.
                                                  style: Theme.of(context)
                                                      .textTheme
                                                      .headlineSmall
                                                      ?.copyWith(
                                                        color: appToneStyle(
                                                          context,
                                                          AppTone.warning,
                                                        ).foreground,
                                                      ),
                                                ),
                                                if (o.insuranceFee > 0)
                                                  Text(
                                                    AppLocalization.get(
                                                          context,
                                                          'insurance_offer_breakdown',
                                                        )
                                                        .replaceFirst(
                                                          '%s',
                                                          insuranceMoney(
                                                            o.price,
                                                          ),
                                                        )
                                                        .replaceFirst(
                                                          '%s',
                                                          insuranceMoney(
                                                            o.insuranceFee,
                                                          ),
                                                        ),
                                                    key: Key(
                                                      'offerInsurance_${o.id}',
                                                    ),
                                                    style: TextStyle(
                                                      color: Theme.of(context)
                                                          .colorScheme
                                                          .onSurfaceVariant,
                                                      fontSize: 12,
                                                    ),
                                                  ),
                                              ],
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 8),
                                        _buildProviderRating(context, o),
                                        if (o.outsideArea) ...[
                                          const SizedBox(height: 10),
                                          _buildOutsideAreaNotice(context, o),
                                        ],
                                        // Other orders of the same store
                                        // with this driver (the owner,
                                        // 2026-12-20).
                                        if (o.status == 'pending' &&
                                            o.sameStoreOrders > 0) ...[
                                          const SizedBox(height: 10),
                                          StoreBatchNote(
                                            key: Key('offerSameStore:${o.id}'),
                                            tone: AppTone.warning,
                                            text: o.sameStoreOrders == 1
                                                ? AppLocalization.get(
                                                    context,
                                                    'offer_same_store_one',
                                                  )
                                                : AppLocalization.get(
                                                    context,
                                                    'offer_same_store_many',
                                                  ).replaceFirst(
                                                    '%d',
                                                    '${o.sameStoreOrders}',
                                                  ),
                                          ),
                                        ],
                                        const SizedBox(height: 12),
                                        if (o.providerPhone.isNotEmpty) ...[
                                          Row(
                                            children: [
                                              Icon(
                                                Icons.phone,
                                                size: 14,
                                                color: Theme.of(
                                                  context,
                                                ).colorScheme.onSurfaceVariant,
                                              ),
                                              const SizedBox(width: 4),
                                              Text(
                                                o.status == 'accepted'
                                                    ? o.providerPhone
                                                    : _maskPhone(
                                                        o.providerPhone,
                                                      ),
                                                style: TextStyle(
                                                  fontSize: 13,
                                                  color: Theme.of(context)
                                                      .colorScheme
                                                      .onSurfaceVariant,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ],
                                        if (o.status == 'accepted' &&
                                            o
                                                .providerVehiclePlate
                                                .isNotEmpty) ...[
                                          const SizedBox(height: 4),
                                          VehiclePlateLine(
                                            plate: o.providerVehiclePlate,
                                          ),
                                        ],
                                        const SizedBox(height: 8),
                                        // Once «طلبك» is at the top, the
                                        // order is not repeated on each offer.
                                        if (o.orderDescription.isNotEmpty &&
                                            _order == null)
                                          Text(
                                            o.orderDescription,
                                            maxLines: 2,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                              fontSize: 13,
                                              color: Theme.of(
                                                context,
                                              ).colorScheme.onSurfaceVariant,
                                            ),
                                          ),
                                        if (o.estimatedTime > 0) ...[
                                          const SizedBox(height: 4),
                                          Row(
                                            children: [
                                              Icon(
                                                Icons.timer_outlined,
                                                size: 14,
                                                color: appToneStyle(
                                                  context,
                                                  AppTone.info,
                                                ).solid,
                                              ),
                                              const SizedBox(width: 4),
                                              Text(
                                                AppLocalization.get(
                                                  context,
                                                  'est_time',
                                                ).replaceAll(
                                                  '%d',
                                                  '${o.estimatedTime}',
                                                ),
                                                style: TextStyle(
                                                  fontSize: 13,
                                                  fontWeight: FontWeight.w500,
                                                  color: Theme.of(context)
                                                      .colorScheme
                                                      .onSurfaceVariant,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ],
                                        if (o.status == 'pending' &&
                                            expiresAt != null) ...[
                                          const SizedBox(height: 4),
                                          Row(
                                            children: [
                                              Icon(
                                                expired
                                                    ? Icons.timer_off_outlined
                                                    : Icons.timer_outlined,
                                                size: 14,
                                                color: Theme.of(
                                                  context,
                                                ).colorScheme.error,
                                              ),
                                              const SizedBox(width: 4),
                                              Text(
                                                expired
                                                    ? AppLocalization.get(
                                                        context,
                                                        'offer_expired',
                                                      )
                                                    : AppLocalization.get(
                                                        context,
                                                        'offer_expires_in',
                                                      ).replaceAll(
                                                        '%s',
                                                        _formatRemaining(
                                                          remainingSeconds,
                                                        ),
                                                      ),
                                                style: TextStyle(
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w600,
                                                  color: Theme.of(
                                                    context,
                                                  ).colorScheme.error,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ],
                                        if (o.orderArea.isNotEmpty) ...[
                                          const SizedBox(height: 4),
                                          Row(
                                            children: [
                                              Icon(
                                                Icons.location_on,
                                                size: 14,
                                                color: Theme.of(
                                                  context,
                                                ).colorScheme.onSurfaceVariant,
                                              ),
                                              const SizedBox(width: 4),
                                              Text(
                                                o.orderArea,
                                                style: TextStyle(
                                                  fontSize: 13,
                                                  color: Theme.of(context)
                                                      .colorScheme
                                                      .onSurfaceVariant,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ],
                                        const SizedBox(height: 12),
                                        _buildOfferAction(context, o),
                                      ],
                                    ),
                                  ),
                                );
                              },
                            ),
                          ),
                        ),
                        // The customer may cancel while offers are open, and
                        // after accepting one until the driver starts.
                        if (_canCancel)
                          Padding(
                            padding: EdgeInsets.fromLTRB(
                              Responsive.paddingHorizontal(context),
                              8,
                              Responsive.paddingHorizontal(context),
                              Responsive.paddingVertical(context),
                            ),
                            child: _cancelOrderButton(
                              context,
                              driverAssigned: state.offers.any(
                                (offer) => offer.status == 'accepted',
                              ),
                            ),
                          ),
                      ],
                    );
                  }
                  if (state is OfferError) {
                    return AppErrorState(
                      message: state.message,
                      onRetry: () => context.read<OfferBloc>().add(
                        LoadOffersEvent(
                          token: widget.token,
                          orderId: widget.orderId,
                        ),
                      ),
                    );
                  }
                  return const SizedBox();
                },
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// «طلبك»: what the customer asked for and where it goes, as every order
  /// card reads it (widgets/order_card_parts.dart). In full while no offer
  /// came; above offers ([compact]) two lines of it, a tap opens the rest.
  Widget _orderSummary(
    BuildContext context,
    Map<String, dynamic> order, {
    bool compact = false,
  }) {
    final scheme = Theme.of(context).colorScheme;
    final full = !compact || _summaryOpen;
    final body = Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                OrderCardParts.iconOf(order),
                size: 20,
                color: scheme.primary,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  AppLocalization.get(context, 'offers_your_order'),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              if (compact)
                Icon(
                  _summaryOpen ? Icons.expand_less : Icons.expand_more,
                  color: scheme.onSurfaceVariant,
                ),
            ],
          ),
          const SizedBox(height: 12),
          OrderItemsBox(order: order, maxLines: full ? null : 2),
          if (full) ...[
            const SizedBox(height: 10),
            OrderRoute(order: order),
            if (OrderCardParts.goodsPriceOf(order) != null) ...[
              const SizedBox(height: 10),
              GoodsPriceStrip(order: order, forDriver: false),
            ],
          ],
        ],
      ),
    );
    return Card(
      key: const Key('offersOrderSummary'),
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      child: compact
          ? InkWell(
              key: const Key('offersOrderSummaryToggle'),
              onTap: () => setState(() => _summaryOpen = !_summaryOpen),
              child: body,
            )
          : body,
    );
  }

  Widget _buildProviderRating(BuildContext context, OfferModel offer) {
    // Same bar the driver sees for the customer on a new order.
    return RatingSummaryBar(
      average: offer.providerRatingAverage,
      count: offer.providerRatingCount,
      positiveCount: offer.providerPositiveRatingCount,
    );
  }

  String _maskPhone(String phone) {
    if (phone.length <= 4) return '***';
    return '${phone.substring(0, phone.length - 3)}***';
  }

  Widget _cancelOrderButton(
    BuildContext context, {
    bool driverAssigned = false,
  }) {
    final error = Theme.of(context).colorScheme.error;
    return SizedBox(
      width: double.infinity,
      child: OutlinedButton.icon(
        key: const Key('offersCancelOrder'),
        onPressed: _cancelRequested
            ? null
            : () => _confirmCancel(driverAssigned: driverAssigned),
        icon: const Icon(Icons.cancel_outlined),
        label: Text(AppLocalization.get(context, 'cancel_order')),
        style: OutlinedButton.styleFrom(
          foregroundColor: error,
          side: BorderSide(color: error),
        ),
      ),
    );
  }

  Future<void> _confirmCancel({bool driverAssigned = false}) async {
    final reason = await showCancelOrderReasonDialog(
      context,
      driverAssigned: driverAssigned,
      fromStore: _fromStore,
    );

    if (reason == null || !mounted || _cancelRequested) {
      return;
    }

    setState(() => _cancelRequested = true);
    context.read<OfferBloc>().add(
      CancelOrderEvent(
        token: widget.token,
        orderId: widget.orderId,
        reason: reason,
      ),
    );
  }

  Future<void> _showDriverTakenDialog() async {
    if (_driverTakenDialogOpen || !mounted) return;

    _driverTakenDialogOpen = true;
    final shouldResend = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(
          AppLocalization.get(dialogContext, 'driver_taken_notification_title'),
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
        ),
        content: Text(
          AppLocalization.get(dialogContext, 'driver_taken_notification_body'),
          style: const TextStyle(fontSize: 14),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(
              AppLocalization.get(dialogContext, 'continue_viewing_offers'),
            ),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            style: ElevatedButton.styleFrom(),
            child: Text(AppLocalization.get(dialogContext, 'resend_order')),
          ),
        ],
      ),
    );
    _driverTakenDialogOpen = false;

    if (!mounted || shouldResend != true) return;

    _resendOrder();
  }

  void _showConflictDialog(
    BuildContext context,
    String message,
    String orderId,
  ) {
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) => AlertDialog(
        title: Text(AppLocalization.get(dialogContext, 'conflict_title')),
        content: Text(message),
        actions: [
          // The customer may simply pick another offer: nothing is deleted
          // or resent, the list is fetched again.
          TextButton(
            key: const Key('conflictBackToOffers'),
            onPressed: () {
              Navigator.pop(dialogContext);
              context.read<OfferBloc>().add(
                LoadOffersEvent(token: widget.token, orderId: widget.orderId),
              );
              _loadOrderWindowState();
            },
            child: Text(
              AppLocalization.get(dialogContext, 'conflict_back_to_offers'),
            ),
          ),
          TextButton(
            onPressed: () async {
              Navigator.pop(dialogContext);
              final confirmed = await showAppConfirmDialog(
                context,
                title: AppLocalization.get(
                  context,
                  'delete_order_confirm_title',
                ),
                message: AppLocalization.get(
                  context,
                  'delete_order_confirm_message',
                ),
                confirmLabel: AppLocalization.get(context, 'delete_order'),
                destructive: true,
              );
              if (!confirmed || !context.mounted) return;
              context.read<OfferBloc>().add(
                CancelOrderEvent(token: widget.token, orderId: orderId),
              );
            },
            child: Text(AppLocalization.get(dialogContext, 'conflict_delete')),
          ),
          ElevatedButton(
            onPressed: () {
              Navigator.pop(dialogContext);
              context.read<OfferBloc>().add(
                ResendOrderEvent(token: widget.token, orderId: orderId),
              );
            },
            style: ElevatedButton.styleFrom(),
            child: Text(AppLocalization.get(dialogContext, 'conflict_resend')),
          ),
        ],
      ),
    );
  }

  String _providerPlace(OfferModel offer) {
    final city = offer.providerCity.trim();
    final area = offer.providerArea.trim();

    if (city.isNotEmpty && city != 'من المحافظة نفسها') {
      return LocationCatalog.localize(context, city);
    }
    if (area.isNotEmpty) {
      return LocationCatalog.localize(context, area);
    }
    return AppLocalization.get(context, 'area_region');
  }

  Widget _buildOutsideAreaNotice(BuildContext context, OfferModel offer) {
    final tone = appToneStyle(context, AppTone.warning);
    final place = _providerPlace(offer);
    final rawGovernorate = offer.providerGovernorate.trim();
    final governorate = rawGovernorate.isEmpty || rawGovernorate == 'غير محدد'
        ? '—'
        : LocationCatalog.localize(context, rawGovernorate);

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: tone.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.warning_amber_rounded, size: 18, color: tone.foreground),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              AppLocalization.get(
                context,
                'provider_outside_area_card',
              ).replaceFirst('%s', place).replaceFirst('%s', governorate),
              style: TextStyle(
                color: tone.foreground,
                fontSize: 12,
                height: 1.4,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Time left on an offer as m:ss, e.g. 2:05.
  static String _formatRemaining(int seconds) {
    final safe = seconds > 0 ? seconds : 0;
    return '${safe ~/ 60}:${(safe % 60).toString().padLeft(2, '0')}';
  }

  Future<void> _confirmAcceptOffer(OfferModel offer) async {
    if (offer.outsideArea) {
      final place = _providerPlace(offer);
      final rawGovernorate = offer.providerGovernorate.trim();
      final governorate = rawGovernorate.isEmpty || rawGovernorate == 'غير محدد'
          ? '—'
          : LocationCatalog.localize(context, rawGovernorate);
      final rawOrderArea = offer.orderArea.trim();
      final orderArea = rawOrderArea.isEmpty
          ? '—'
          : LocationCatalog.localize(context, rawOrderArea);
      final confirmed = await showAppConfirmDialog(
        context,
        title: AppLocalization.get(context, 'provider_outside_area_title'),
        message: AppLocalization.get(context, 'provider_outside_area_message')
            .replaceFirst('%s', place)
            .replaceFirst('%s', governorate)
            .replaceFirst('%s', orderArea),
        confirmLabel: AppLocalization.get(
          context,
          'provider_outside_area_confirm',
        ),
        cancelLabel: AppLocalization.get(context, 'cancel'),
      );

      if (!confirmed || !mounted) return;
    } else {
      final confirmed = await showAppConfirmDialog(
        context,
        title: AppLocalization.get(context, 'accept_offer_confirm_title'),
        message: AppLocalization.get(context, 'accept_offer_confirm_message')
            .replaceFirst(
              '%s',
              offer.providerName.trim().isEmpty
                  ? AppLocalization.get(context, 'driver_generic')
                  : offer.providerName.trim(),
            )
            .replaceFirst(
              '%s',
              offer.insuranceFee > 0
                  ? AppLocalization.get(context, 'insurance_accept_price')
                        .replaceFirst('%s', insuranceMoney(offer.customerPrice))
                        .replaceFirst('%s', insuranceMoney(offer.price))
                        .replaceFirst('%s', insuranceMoney(offer.insuranceFee))
                  : '${offer.price} ${AppLocalization.get(context, 'shekel')}',
            ),
        confirmLabel: AppLocalization.get(context, 'accept_offer_confirm'),
        cancelLabel: AppLocalization.get(context, 'cancel'),
      );

      if (!confirmed || !mounted) return;
    }

    if (_acceptInFlight) return;
    setState(() => _acceptInFlight = true);
    context.read<OfferBloc>().add(
      AcceptOfferEvent(
        token: widget.token,
        offerId: offer.id,
        orderId: widget.orderId,
        price: offer.price,
        insuranceFee: offer.insuranceFee,
      ),
    );
  }

  Widget _buildOfferAction(BuildContext context, OfferModel o) {
    final DateTime? expiresAt = o.expiresAt;
    final expired =
        o.status == 'pending' &&
        expiresAt != null &&
        !expiresAt.isAfter(DateTime.now());

    if (expired) {
      final tone = appToneStyle(context, AppTone.danger);
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: tone.background,
          borderRadius: BorderRadiusDirectional.circular(AppRadius.pill),
          border: Border.all(color: tone.border),
        ),
        child: Text(
          AppLocalization.get(context, 'offer_expired'),
          textAlign: TextAlign.center,
          style: TextStyle(color: tone.foreground, fontWeight: FontWeight.bold),
        ),
      );
    }

    if (o.status == 'accepted') {
      final tone = appToneStyle(context, AppTone.success);
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: tone.solid,
          borderRadius: BorderRadiusDirectional.circular(AppRadius.pill),
        ),
        child: Text(
          AppLocalization.get(context, 'accepted'),
          textAlign: TextAlign.center,
          style: TextStyle(color: tone.onSolid, fontWeight: FontWeight.bold),
        ),
      );
    }
    if (o.status == 'rejected') {
      final driverTaken = o.rejectionReason == 'provider_unavailable';
      final tone = appToneStyle(
        context,
        driverTaken ? AppTone.warning : AppTone.danger,
      );
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: tone.solid,
          borderRadius: BorderRadiusDirectional.circular(AppRadius.pill),
        ),
        child: Text(
          AppLocalization.get(
            context,
            driverTaken ? 'driver_taken_short' : 'rejected',
          ),
          textAlign: TextAlign.center,
          style: TextStyle(color: tone.onSolid, fontWeight: FontWeight.bold),
        ),
      );
    }
    return SizedBox(
      width: double.infinity,
      // The main action, teal like every main button (approved «واضح
      // وكبير», 2026-12-15).
      child: ElevatedButton.icon(
        onPressed: _acceptInFlight ? null : () => _confirmAcceptOffer(o),
        icon: const Icon(Icons.check_circle, size: 20),
        label: Text(AppLocalization.get(context, 'accept')),
      ),
    );
  }
}

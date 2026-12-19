import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'dart:async';
import '../services/poll_gate.dart';
import '../bloc/offer/offer_bloc.dart';
import 'order_offers_screen.dart';
import 'order_price_change_screen.dart';
import 'order_report_screen.dart';
import 'order_tracking_screen.dart';
import '../services/order_service.dart';
import '../services/offer_service.dart';
import '../services/responsive.dart';
import '../services/localization_service.dart';
import '../services/error_text.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../widgets/delivery_code_card.dart';
import '../widgets/trip_safety.dart';
import '../widgets/store_report.dart';
import '../widgets/delivery_photo.dart';
import '../widgets/order_card_parts.dart';
import '../widgets/order_report_parts.dart';
import '../widgets/ui/app_busy_actions.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/cancel_order_reason_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/star_rating_dialog.dart';
import '../widgets/ui/reject_delivery_reason_dialog.dart';
import '../bloc/app/app_bloc.dart';
import '../services/list_screen_navigation.dart';
import '../services/order_chat_service.dart';
import 'order_chat_screen.dart';
import 'create_order_screen.dart';
import '../bloc/order/order_bloc.dart';
import '../models/user_model.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import 'shop_store_screen.dart';

class MyOrdersScreen extends StatefulWidget {
  final String token;
  final Set<String>? statuses;
  final String titleKey;
  final bool readOnlyReport;

  /// The signed-in customer: with it, finished orders offer "order again".
  final UserModel? user;

  /// "Order again" on an order from a store opens that store; replaced in
  /// tests.
  final StoreOrderService? storeOrderService;
  final StoreService? storeService;

  /// Inside another page (a store's «طلباتي من السائقين», 2026-12-17): no
  /// top bar of its own, and [emptyHintKey] under "no orders".
  final bool embedded;
  final String emptyHintKey;
  const MyOrdersScreen({
    super.key,
    required this.token,
    this.statuses,
    this.titleKey = 'my_orders',
    this.readOnlyReport = false,
    this.user,
    this.storeOrderService,
    this.storeService,
    this.embedded = false,
    this.emptyHintKey = 'no_orders_customer_hint',
  });
  @override
  State<MyOrdersScreen> createState() => _MyOrdersScreenState();
}

class _MyOrdersScreenState extends State<MyOrdersScreen>
    with ListScreenNavigation, AppBusyActions {
  final OrderService _orderService = OrderService();
  final OfferService _offerService = OfferService();
  List<Map<String, dynamic>>? _orders;
  bool _loading = true;
  bool _loadFailed = false;
  Timer? _clockTimer;
  Timer? _refreshTimer;
  final PollGate _poll = PollGate();
  final List<StreamSubscription> _socketSubs = [];

  @override
  void initState() {
    super.initState();
    _loadOrders();
    _clockTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (mounted) {
        setState(() {});
      }
    });
    // Reflect server-side deletions (reports) without closing the screen.
    _refreshTimer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted && _poll.shouldRun(context)) {
        _loadOrders();
      }
    });

    for (final stream in [
      SocketService.instance.onNewOffer,
      SocketService.instance.onOfferAccepted,
      SocketService.instance.onOrderStatusChanged,
      SocketService.instance.onDeliveryConfirmationRequested,
      SocketService.instance.onDeliveryConfirmationResult,
      SocketService.instance.onOfferCancelled,
      SocketService.instance.onOfferWithdrawn,
      SocketService.instance.onOrderChatMessage,
    ]) {
      _socketSubs.add(
        stream.listen((_) {
          if (mounted) _loadOrders();
        }),
      );
    }
  }

  @override
  void dispose() {
    _clockTimer?.cancel();
    _refreshTimer?.cancel();
    for (final subscription in _socketSubs) {
      subscription.cancel();
    }
    super.dispose();
  }

  // The chat with the driver (screens/order_chat_screen.dart), with how
  // many of their messages are unread.
  Map<String, ({int total, int unread})> _chatSummary = const {};

  Future<void> _loadChatSummary() async {
    try {
      final summary = await OrderChatService(widget.token).summary();
      if (mounted) setState(() => _chatSummary = summary);
    } catch (_) {}
  }

  Future<void> _openChat(String orderId) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => OrderChatScreen(token: widget.token, orderId: orderId),
      ),
    );
    await _loadChatSummary();
  }

  Widget _buildChatButton(BuildContext context, Map<String, dynamic> o) {
    final id = o['_id']?.toString() ?? '';
    final chat = _chatSummary[id];
    final active = o['status'] == 'accepted' || o['status'] == 'fulfilling';
    // After the order closes the chat can still be read, if there was one.
    if (!active && (chat == null || chat.total == 0)) {
      return const SizedBox.shrink();
    }
    final unread = chat?.unread ?? 0;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
      child: SizedBox(
        width: double.infinity,
        child: OutlinedButton.icon(
          key: Key('orderChat:$id'),
          onPressed: () => _openChat(id),
          icon: Badge(
            isLabelVisible: unread > 0,
            label: Text('$unread'),
            child: const Icon(Icons.chat_bubble_outline_rounded, size: 18),
          ),
          label: Text(AppLocalization.get(context, 'chat_with_driver')),
        ),
      ),
    );
  }

  static const _finishedStatuses = {'completed', 'cancelled', 'expired'};

  /// Opens a new order filled in from [order]; the customer reviews it and
  /// sends it from there.
  Future<void> _orderAgain(Map<String, dynamic> order) async {
    final user = widget.user;
    if (user == null) return;
    // The delivery of an order from a store: ordering again goes to the
    // store, not to the drivers with the old goods price (full-app review,
    // 2026-12-09).
    final storeOrderId = order['storeOrderId']?.toString() ?? '';
    if (storeOrderId.isNotEmpty) {
      await _orderAgainFromStore(user, storeOrderId);
      return;
    }
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider(
          create: (_) => OrderBloc(),
          child: CreateOrderScreen(
            user: user,
            token: widget.token,
            draft: OrderDraft.fromOrder(order),
          ),
        ),
      ),
    );
    if (mounted) _loadOrders();
  }

  /// Opens the store of [storeOrderId], where the customer writes the new
  /// order and the store prices it again.
  Future<void> _orderAgainFromStore(UserModel user, String storeOrderId) async {
    final StoreService stores = widget.storeService ?? StoreService();
    final ShopStore store;
    try {
      final storeOrder = await (widget.storeOrderService ?? StoreOrderService())
          .one(widget.token, storeOrderId);
      store = await stores.store(widget.token, storeOrder.storeId);
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(
        context,
        error is StoreRequestException ? error.message : ErrorText.of(error),
      );
      return;
    }
    if (!mounted) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopStoreScreen(
          token: widget.token,
          store: store,
          service: stores,
          customerPhone: user.phone,
        ),
      ),
    );
    if (mounted) _loadOrders();
  }

  Future<void> _loadOrders() async {
    try {
      final orders = await _orderService.getMyOrders(widget.token);
      final statuses = widget.statuses;
      final filtered = statuses == null
          ? orders
          : orders
                .where(
                  (order) => statuses.contains(order['status']?.toString()),
                )
                .toList();
      // The user may leave the screen before the request finishes.
      if (!mounted) return;
      setState(() {
        _orders = filtered;
        _loadFailed = false;
        _loading = false;
      });
      if (filtered.any((o) => o['status'] != 'pending')) _loadChatSummary();
    } catch (e) {
      if (!mounted) return;
      // Keep any list already on screen; with nothing to show, render the
      // error view instead of the misleading "No orders" empty state.
      setState(() {
        _loadFailed = true;
        _loading = false;
      });
    }
  }

  Future<void> _retryLoad() async {
    setState(() => _loading = true);
    await _loadOrders();
  }

  void _openTracking(String orderId) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            OrderTrackingScreen(token: widget.token, orderId: orderId),
      ),
    );
  }

  /// The same clear, numbered rating window the driver uses for customers,
  /// with an optional comment.
  Future<StarRatingResult?> _showRatingPrompt() {
    return showStarRatingWithCommentDialog(
      context,
      title: AppLocalization.get(context, 'rating_prompt_title'),
      body: AppLocalization.get(context, 'rating_prompt_body'),
    );
  }

  Future<void> _submitRating(String orderId, StarRatingResult rating) async {
    try {
      await _orderService.rateOrder(
        widget.token,
        orderId,
        rating: rating.rating,
        comment: rating.comment,
      );
      await _loadOrders();
      if (!mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'rating_thanks'),
      );
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  Future<void> _rateOrder(String orderId) async {
    final rating = await _showRatingPrompt();
    if (rating == null || !mounted) return;
    await _submitRating(orderId, rating);
  }

  /// The driver said they cannot deliver; the customer says whether the
  /// order arrived anyway. "It arrived" is confirmed first: it completes
  /// the order under that driver.
  Future<void> _answerDeliveryReturn(
    String orderId, {
    required bool received,
  }) async {
    if (received) {
      final confirmed = await showAppConfirmDialog(
        context,
        title: AppLocalization.get(
          context,
          'delivery_return_received_confirm_title',
        ),
        message: AppLocalization.get(
          context,
          'delivery_return_received_confirm_message',
        ),
        confirmLabel: AppLocalization.get(context, 'delivery_return_received'),
        cancelLabel: AppLocalization.get(context, 'back'),
      );
      if (!confirmed || !mounted) return;
    }
    await runBusyAction('return:$orderId', () async {
      try {
        final message = await _orderService.answerDeliveryReturn(
          widget.token,
          orderId,
          received: received,
        );
        if (!mounted) return;
        AppFeedback.success(
          context,
          message.isNotEmpty
              ? message
              : AppLocalization.get(context, 'thanks_for_answer'),
        );
      } catch (error) {
        if (mounted) {
          AppFeedback.error(
            context,
            error.toString().replaceFirst('Exception: ', ''),
          );
        }
      }
      await _loadOrders();
    });
  }

  /// The driver reported a problem after starting the delivery: the team
  /// is following it (audit 2026-12-10: the customer was told nothing).
  Widget _buildDeliveryIssue(BuildContext context, Map<String, dynamic> o) {
    final issue = o['deliveryIssue'] as Map;
    final id = o['_id']?.toString() ?? '';
    final reasonCode = issue['reason']?.toString() ?? 'other';
    final tone = appToneStyle(context, AppTone.warning);
    final text = reasonCode == 'customer_unreachable'
        ? AppLocalization.get(context, 'delivery_issue_unreachable')
        : AppLocalization.get(context, 'delivery_issue_note').replaceFirst(
            '%s',
            AppLocalization.get(context, 'return_reason_$reasonCode'),
          );
    return Container(
      key: Key('deliveryIssue:$id'),
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.sm),
        border: Border.all(color: tone.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.info_outline, color: tone.foreground, size: 20),
          const SizedBox(width: 8),
          Expanded(
            child: Text(text, style: TextStyle(color: tone.foreground)),
          ),
        ],
      ),
    );
  }

  Widget _buildDeliveryReturnQuestion(
    BuildContext context,
    Map<String, dynamic> o,
  ) {
    final question = o['deliveryReturnQuestion'] as Map;
    final id = o['_id']?.toString() ?? '';
    final reasonCode = question['reason']?.toString() ?? 'other';
    final tone = appToneStyle(context, AppTone.warning);
    final busy = isActionBusy('return:$id');
    return Container(
      key: Key('deliveryReturnQuestion:$id'),
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.sm),
        border: Border.all(color: tone.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            AppLocalization.get(
              context,
              'delivery_return_question',
            ).replaceFirst(
              '%s',
              AppLocalization.get(context, 'return_reason_$reasonCode'),
            ),
            style: TextStyle(color: tone.foreground),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  key: Key('returnReceived:$id'),
                  onPressed: busy
                      ? null
                      : () => _answerDeliveryReturn(id, received: true),
                  child: Text(
                    AppLocalization.get(context, 'delivery_return_received'),
                    textAlign: TextAlign.center,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ElevatedButton(
                  key: Key('returnNotReceived:$id'),
                  onPressed: busy
                      ? null
                      : () => _answerDeliveryReturn(id, received: false),
                  child: Text(
                    AppLocalization.get(
                      context,
                      'delivery_return_not_received',
                    ),
                    textAlign: TextAlign.center,
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Future<void> _confirmDelivery(String orderId) async {
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'approve_delivery_confirm_title'),
      message: AppLocalization.get(context, 'approve_delivery_confirm_message'),
      confirmLabel: AppLocalization.get(context, 'approve_delivery'),
      cancelLabel: AppLocalization.get(context, 'cancel'),
    );
    if (!confirmed || !mounted) return;
    await runBusyAction(
      'delivery:$orderId',
      () => _sendDeliveryApproval(orderId),
    );
  }

  Future<void> _sendDeliveryApproval(String orderId) async {
    try {
      await _orderService.confirmDelivery(widget.token, orderId);
      await _loadOrders();
      if (!mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'delivery_approved_message'),
      );
      final rating = await _showRatingPrompt();
      if (rating == null || !mounted) return;
      await _submitRating(orderId, rating);
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  /// The customer does not confirm the delivery: they say why (the driver
  /// and the dashboard see the reason), then it is sent.
  Future<void> _rejectDelivery(String orderId) async {
    final reason = await showRejectDeliveryReasonDialog(context);
    if (reason == null || !mounted) return;
    await runBusyAction(
      'delivery:$orderId',
      () => _sendDeliveryRejection(orderId, reason),
    );
  }

  Future<void> _sendDeliveryRejection(String orderId, String reason) async {
    try {
      await _orderService.rejectDelivery(widget.token, orderId, reason: reason);
      await _loadOrders();
      if (!mounted) return;
      AppFeedback.warning(
        context,
        AppLocalization.get(context, 'delivery_rejected_message'),
      );
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  Future<void> _cancelOrder(
    String orderId, {
    bool driverAssigned = false,
    bool fromStore = false,
  }) async {
    final reason = await showCancelOrderReasonDialog(
      context,
      driverAssigned: driverAssigned,
      fromStore: fromStore,
    );

    if (reason == null || !mounted) {
      return;
    }
    await runBusyAction('cancel:$orderId', () => _sendCancel(orderId, reason));
  }

  Future<void> _sendCancel(String orderId, String reason) async {
    try {
      await _offerService.cancelOrder(widget.token, orderId, reason: reason);
      await _loadOrders();

      if (!mounted) {
        return;
      }

      AppFeedback.info(
        context,
        AppLocalization.get(context, 'order_cancelled'),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }

      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  /// The driver's new price, to accept or refuse.
  Future<void> _openPriceChange(String orderId) async {
    if (orderId.isEmpty) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            OrderPriceChangeScreen(token: widget.token, orderId: orderId),
      ),
    );
    if (mounted) await _loadOrders();
  }

  Future<void> _revokeAcceptance(String orderId) async {
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'revoke_acceptance_title'),
      message: AppLocalization.get(context, 'revoke_acceptance_confirm'),
      confirmLabel: AppLocalization.get(context, 'revoke_acceptance'),
      cancelLabel: AppLocalization.get(context, 'cancel'),
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    await runBusyAction('revoke:$orderId', () async {
      try {
        await _offerService.revokeAcceptance(widget.token, orderId);
        await _loadOrders();
        if (!mounted) return;
        AppFeedback.success(
          context,
          AppLocalization.get(context, 'revoke_acceptance_done'),
        );
      } catch (error) {
        await _loadOrders();
        if (!mounted) return;
        AppFeedback.error(context, ErrorText.of(error));
      }
    });
  }

  Future<void> _resendOrder(String orderId) async {
    try {
      await _offerService.resendOrder(widget.token, orderId);
      await _loadOrders();

      if (!mounted) {
        return;
      }

      AppFeedback.success(
        context,
        AppLocalization.get(context, 'order_resent'),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }

      AppFeedback.error(context, ErrorText.of(error));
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
      case 'cancelled':
        return AppLocalization.get(context, 'status_cancelled');
      case 'expired':
        return AppLocalization.get(context, 'status_expired');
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
      case 'cancelled':
        return AppTone.danger;
      default:
        return AppTone.neutral;
    }
  }

  // ---------------------------------------------------------------------
  // The orders report (the owner, 2026-12-08, design "ب"): filters with
  // their counts, the orders by day, one short card each.
  // ---------------------------------------------------------------------

  _ReportFilter _reportFilter = _ReportFilter.all;

  bool _isSuspended(Map<String, dynamic> o) {
    final until = DateTime.tryParse(o['offerSuspendedUntil']?.toString() ?? '');
    return o['status'] == 'pending' &&
        until != null &&
        until.isAfter(DateTime.now());
  }

  bool _isOfferExpired(Map<String, dynamic> o) {
    final status = o['status']?.toString() ?? '';
    return status == 'expired' ||
        (status == 'pending' &&
            o['offerWindowExpiredAt'] != null &&
            !_isSuspended(o));
  }

  _ReportFilter _groupOf(Map<String, dynamic> o) {
    final status = o['status']?.toString() ?? '';
    if (status == 'completed') return _ReportFilter.done;
    if (status == 'cancelled' || _isOfferExpired(o)) {
      return _ReportFilter.notDone;
    }
    return _ReportFilter.active;
  }

  ({String label, AppTone tone}) _reportStatus(Map<String, dynamic> o) {
    final status = o['status']?.toString() ?? '';
    final awaiting =
        status == 'fulfilling' &&
        (o['completionRequestedAt']?.toString() ?? '').isNotEmpty;
    if (awaiting) {
      return (
        label: AppLocalization.get(context, 'awaiting_delivery_confirmation'),
        tone: AppTone.warning,
      );
    }
    if (_isSuspended(o)) {
      return (
        label: AppLocalization.get(context, 'order_suspended'),
        tone: AppTone.warning,
      );
    }
    if (_isOfferExpired(o)) {
      return (
        label: AppLocalization.get(context, 'offer_window_expired_short'),
        tone: AppTone.danger,
      );
    }
    return (label: _statusLabel(status), tone: _statusTone(status));
  }

  DateTime? _createdOf(Map<String, dynamic> o) =>
      DateTime.tryParse(o['createdAt']?.toString() ?? '')?.toLocal();

  /// A tap: a finished order opens its report; one under way opens where
  /// the customer acts on it (its offers, or the orders in progress).
  Future<void> _openFromReport(Map<String, dynamic> o) async {
    final id = o['_id']?.toString() ?? '';
    final status = o['status']?.toString() ?? '';
    final Widget page;
    if (_groupOf(o) != _ReportFilter.active) {
      page = OrderReportScreen(token: widget.token, orderId: id);
    } else if (status == 'accepted' || status == 'fulfilling') {
      page = MyOrdersScreen(
        token: widget.token,
        statuses: const {'accepted', 'fulfilling'},
        titleKey: 'in_progress_orders_btn',
        user: widget.user,
      );
    } else {
      page = BlocProvider(
        create: (_) => OfferBloc(),
        child: OrderOffersScreen(token: widget.token, orderId: id),
      );
    }
    await Navigator.push(context, MaterialPageRoute(builder: (_) => page));
    if (mounted) await _loadOrders();
  }

  Widget _buildReport(BuildContext context) {
    final orders = [..._orders!]
      ..sort((a, b) {
        final da = _createdOf(a), db = _createdOf(b);
        if (da == null || db == null) return 0;
        return db.compareTo(da);
      });
    int count(_ReportFilter f) => f == _ReportFilter.all
        ? orders.length
        : orders.where((o) => _groupOf(o) == f).length;
    final shown = _reportFilter == _ReportFilter.all
        ? orders
        : orders.where((o) => _groupOf(o) == _reportFilter).toList();

    return RefreshIndicator(
      onRefresh: _loadOrders,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.symmetric(
          horizontal: Responsive.paddingHorizontal(context),
          vertical: Responsive.paddingVertical(context),
        ),
        children: [
          ReportFilterBar(
            filters: [
              for (final filter in _ReportFilter.values)
                (
                  key: filter.name,
                  label: AppLocalization.get(context, filter.labelKey),
                  count: count(filter),
                ),
            ],
            selected: _reportFilter.name,
            onSelected: (name) => setState(
              () => _reportFilter = _ReportFilter.values.byName(name),
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          ...reportDayGroups(
            context,
            orders: shown,
            dateOf: _createdOf,
            card: (o) => _reportCard(context, o),
            emptyTitle: AppLocalization.get(context, 'report_filter_empty'),
          ),
        ],
      ),
    );
  }

  Widget _reportCard(BuildContext context, Map<String, dynamic> o) {
    final id = o['_id']?.toString() ?? '';
    final status = _reportStatus(o);
    final goods = OrderCardParts.goodsPriceOf(o);
    final delivery = (o['price'] as num?)?.toDouble() ?? 0;
    final details = [
      reportTimeOf(_createdOf(o)),
      if (goods != null)
        AppLocalization.get(
          context,
          'report_goods_price',
        ).replaceAll('%s', reportMoney(goods)),
      if (delivery > 0)
        AppLocalization.get(
          context,
          'report_delivery_price',
        ).replaceAll('%s', reportMoney(delivery)),
    ].where((part) => part.isNotEmpty).join(' · ');

    final completed = o['status'] == 'completed';
    final rating = o['myRating'];
    final canOrderAgain =
        widget.user != null && _finishedStatuses.contains(o['status']);
    return ReportOrderCard(
      id: id,
      order: o,
      statusLabel: status.label,
      statusTone: status.tone,
      details: details,
      onTap: () => _openFromReport(o),
      actions: [
        if (completed && rating is Map)
          ReportRatingMark(
            id: id,
            rating: (rating['rating'] as num?)?.toInt() ?? 0,
          )
        else if (completed)
          TextButton.icon(
            key: Key('rateOrder:$id'),
            onPressed: () => _rateOrder(id),
            icon: const Icon(Icons.star_border_rounded, size: 18),
            label: Text(AppLocalization.get(context, 'report_rate')),
          ),
        if (canOrderAgain)
          TextButton.icon(
            key: Key('orderAgain:$id'),
            onPressed: () => _orderAgain(o),
            icon: const Icon(Icons.replay_rounded, size: 18),
            label: Text(AppLocalization.get(context, 'report_order_again')),
          ),
      ],
    );
  }

  @override
  String get listScreenTag =>
      'orders:${widget.statuses == null ? 'all' : (widget.statuses!.toList()..sort()).join(',')}';

  @override
  Widget build(BuildContext context) {
    trackListItems(_loading || _loadFailed ? null : (_orders?.length ?? 0));
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final scheme = Theme.of(context).colorScheme;
    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: widget.embedded
            ? null
            : AppBar(
                title: Text(AppLocalization.get(context, widget.titleKey)),
                centerTitle: true,
              ),
        body: SafeArea(
          top: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _loadFailed && (_orders == null || _orders!.isEmpty)
                  ? AppErrorState(
                      message: AppLocalization.get(
                        context,
                        'orders_load_failed',
                      ),
                      retryLabel: AppLocalization.get(context, 'retry'),
                      onRetry: _retryLoad,
                    )
                  : _orders == null || _orders!.isEmpty
                  ? AppEmptyState(
                      icon: Icons.inventory_2_outlined,
                      title: AppLocalization.get(context, 'no_orders'),
                      message: AppLocalization.get(
                        context,
                        widget.emptyHintKey,
                      ),
                    )
                  : widget.readOnlyReport
                  ? _buildReport(context)
                  : RefreshIndicator(
                      onRefresh: _loadOrders,
                      child: ListView.builder(
                        padding: EdgeInsets.symmetric(
                          horizontal: Responsive.paddingHorizontal(context),
                          vertical: Responsive.paddingVertical(context),
                        ),
                        itemCount: _orders!.length,
                        itemBuilder: (_, i) {
                          final o = _orders![i];
                          final status = o['status']?.toString() ?? '';
                          final offerSuspendedUntil = DateTime.tryParse(
                            o['offerSuspendedUntil']?.toString() ?? '',
                          );
                          final suspensionRemaining =
                              offerSuspendedUntil == null
                              ? 0
                              : offerSuspendedUntil
                                    .difference(DateTime.now())
                                    .inSeconds;
                          final isOfferSuspended =
                              status == 'pending' && suspensionRemaining > 0;
                          final isOfferExpired =
                              status == 'expired' ||
                              (status == 'pending' &&
                                  o['offerWindowExpiredAt'] != null &&
                                  !isOfferSuspended);
                          final acceptedAt = DateTime.tryParse(
                            o['acceptedAt']?.toString() ?? '',
                          );
                          final fulfillingAt = DateTime.tryParse(
                            o['fulfillingAt']?.toString() ?? '',
                          );
                          final completionRequestedAt =
                              o['completionRequestedAt'] != null &&
                                  o['completionRequestedAt']
                                      .toString()
                                      .isNotEmpty
                              ? DateTime.tryParse(
                                  o['completionRequestedAt'].toString(),
                                )
                              : null;
                          final awaitingConfirmation =
                              status == 'fulfilling' &&
                              completionRequestedAt != null;
                          final statusLabel = awaitingConfirmation
                              ? AppLocalization.get(
                                  context,
                                  'awaiting_delivery_confirmation',
                                )
                              : isOfferSuspended
                              ? AppLocalization.get(context, 'order_suspended')
                              : isOfferExpired
                              ? AppLocalization.get(
                                  context,
                                  'offer_window_expired_short',
                                )
                              : _statusLabel(status);
                          final statusTone = awaitingConfirmation
                              ? AppTone.warning
                              : isOfferExpired
                              ? AppTone.danger
                              : isOfferSuspended
                              ? AppTone.warning
                              : _statusTone(status);
                          final estimatedMinutes =
                              (o['estimatedTime'] as num?)?.toInt() ?? 0;
                          final clockStart = status == 'fulfilling'
                              ? (fulfillingAt ?? acceptedAt)
                              : null;
                          final showDeliveryClock =
                              status == 'fulfilling' &&
                              clockStart != null &&
                              estimatedMinutes > 0;
                          final showWaitingStart = status == 'accepted';
                          final elapsed = clockStart == null
                              ? Duration.zero
                              : DateTime.now().difference(clockStart);
                          final elapsedMinutes = elapsed.inMinutes;
                          final remainingMinutes =
                              estimatedMinutes - elapsedMinutes;
                          final overdue =
                              showDeliveryClock && remainingMinutes <= 0;
                          final progress = showDeliveryClock
                              ? (elapsed.inSeconds / (estimatedMinutes * 60))
                                    .clamp(0.0, 1.0)
                                    .toDouble()
                              : 0.0;
                          return Card(
                            margin: const EdgeInsets.only(bottom: 12),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Column(
                              children: [
                                // The order as every card reads it (the
                                // owner, 2026-12-08): what it is, what was
                                // asked for, from where to where, and the
                                // goods price to pay with the delivery.
                                InkWell(
                                  key: Key('myOrder:${o['_id']}'),
                                  borderRadius: BorderRadius.circular(12),
                                  onTap: () {
                                    if (widget.readOnlyReport) {
                                      Navigator.push(
                                        context,
                                        MaterialPageRoute(
                                          builder: (_) => OrderReportScreen(
                                            token: widget.token,
                                            orderId: o['_id']?.toString() ?? '',
                                          ),
                                        ),
                                      ).then((_) => _loadOrders());
                                      return;
                                    }

                                    Navigator.push(
                                      context,
                                      MaterialPageRoute(
                                        builder: (_) => BlocProvider(
                                          create: (_) => OfferBloc(),
                                          child: OrderOffersScreen(
                                            token: widget.token,
                                            orderId: o['_id']?.toString() ?? '',
                                          ),
                                        ),
                                      ),
                                    ).then((_) => _loadOrders());
                                  },
                                  child: Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      14,
                                      16,
                                      10,
                                    ),
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        OrderCardHeader(
                                          order: o,
                                          trailing: AppStatusChip(
                                            label: statusLabel,
                                            tone: statusTone,
                                          ),
                                        ),
                                        const SizedBox(height: 12),
                                        OrderItemsBox(order: o, maxLines: 2),
                                        const SizedBox(height: 10),
                                        OrderRoute(order: o),
                                        if (OrderCardParts.goodsPriceOf(o) !=
                                            null) ...[
                                          const SizedBox(height: 10),
                                          GoodsPriceStrip(
                                            order: o,
                                            forDriver: false,
                                          ),
                                        ],
                                        // All they pay the driver (the
                                        // owner, 2026-12-18).
                                        if (o['providerId'] != null) ...[
                                          const SizedBox(height: 10),
                                          CustomerPayStrip(order: o),
                                        ],
                                      ],
                                    ),
                                  ),
                                ),
                                if (o['deliveryReturnQuestion'] is Map &&
                                    !widget.readOnlyReport)
                                  _buildDeliveryReturnQuestion(context, o),
                                if (o['deliveryIssue'] is Map &&
                                    !widget.readOnlyReport)
                                  _buildDeliveryIssue(context, o),
                                if (!widget.readOnlyReport)
                                  _buildChatButton(context, o),
                                // «طوارئ» and, on a ride, «شارك رحلتي» (the
                                // owner, 2026-12-18).
                                if ((o['status'] == 'accepted' ||
                                        o['status'] == 'fulfilling') &&
                                    o['providerId'] != null &&
                                    !widget.readOnlyReport)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      10,
                                    ),
                                    child: TripSafetyBar(
                                      key: ValueKey('tripSafety-${o['_id']}'),
                                      token: widget.token,
                                      orderId: o['_id']?.toString() ?? '',
                                      role: 'customer',
                                      canShare: o['type'] == 'people',
                                    ),
                                  ),
                                // «بلّغ عن السائق» on an order a driver took
                                // (the owner, 2026-12-18).
                                if (o['providerId'] != null &&
                                    !widget.readOnlyReport &&
                                    const [
                                      'accepted',
                                      'fulfilling',
                                      'completed',
                                    ].contains(o['status']))
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      12,
                                      0,
                                      12,
                                      6,
                                    ),
                                    child: ReportOrderButtons(
                                      token: widget.token,
                                      about: {
                                        'orderId': o['_id']?.toString() ?? '',
                                      },
                                      types: const ['driver'],
                                    ),
                                  ),
                                if ((o['status'] == 'accepted' ||
                                        o['status'] == 'fulfilling') &&
                                    !widget.readOnlyReport)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      10,
                                    ),
                                    child: SizedBox(
                                      width: double.infinity,
                                      child: OutlinedButton.icon(
                                        onPressed: () => _openTracking(
                                          o['_id']?.toString() ?? '',
                                        ),
                                        icon: const Icon(
                                          Icons.map_outlined,
                                          size: 18,
                                        ),
                                        label: Text(
                                          AppLocalization.get(
                                            context,
                                            'track_driver',
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                // Before the driver starts the delivery the
                                // customer may take the acceptance back.
                                // Never an order from a store (it was made
                                // for this customer).
                                if (o['status'] == 'accepted' &&
                                    o['storeOrderId'] == null &&
                                    !widget.readOnlyReport)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      10,
                                    ),
                                    child: SizedBox(
                                      width: double.infinity,
                                      child: OutlinedButton.icon(
                                        key: Key(
                                          'revokeAcceptance:${o['_id']}',
                                        ),
                                        onPressed:
                                            isActionBusy('revoke:${o['_id']}')
                                            ? null
                                            : () => _revokeAcceptance(
                                                o['_id']?.toString() ?? '',
                                              ),
                                        style: OutlinedButton.styleFrom(
                                          foregroundColor: Theme.of(
                                            context,
                                          ).colorScheme.error,
                                        ),
                                        icon: const Icon(
                                          Icons.undo_rounded,
                                          size: 18,
                                        ),
                                        label: Text(
                                          AppLocalization.get(
                                            context,
                                            'revoke_acceptance',
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                // ...or cancel the order altogether: the
                                // driver is told and nobody else gets it.
                                // Never an order from a store (the server
                                // refuses it).
                                if (o['status'] == 'accepted' &&
                                    o['storeOrderId'] == null &&
                                    !widget.readOnlyReport)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      10,
                                    ),
                                    child: SizedBox(
                                      width: double.infinity,
                                      child: OutlinedButton.icon(
                                        key: Key('cancelOrder:${o['_id']}'),
                                        onPressed:
                                            isActionBusy('cancel:${o['_id']}')
                                            ? null
                                            : () => _cancelOrder(
                                                o['_id']?.toString() ?? '',
                                                driverAssigned: true,
                                                fromStore:
                                                    o['storeOrderId'] != null,
                                              ),
                                        style: OutlinedButton.styleFrom(
                                          foregroundColor: scheme.error,
                                          side: BorderSide(color: scheme.error),
                                        ),
                                        icon: const Icon(
                                          Icons.cancel_outlined,
                                          size: 18,
                                        ),
                                        label: Text(
                                          AppLocalization.get(
                                            context,
                                            'cancel_order',
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                if (isOfferSuspended)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      8,
                                    ),
                                    child: Row(
                                      children: [
                                        Icon(
                                          Icons.hourglass_bottom,
                                          size: 14,
                                          color: appToneStyle(
                                            context,
                                            AppTone.warning,
                                          ).foreground,
                                        ),
                                        const SizedBox(width: 4),
                                        Expanded(
                                          child: Text(
                                            AppLocalization.get(
                                              context,
                                              'order_suspended_report_in',
                                            ).replaceAll(
                                              '%d',
                                              '$suspensionRemaining',
                                            ),
                                            style: TextStyle(
                                              color: appToneStyle(
                                                context,
                                                AppTone.warning,
                                              ).foreground,
                                              fontSize: 12,
                                              fontWeight: FontWeight.w600,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  )
                                else if (isOfferExpired)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      8,
                                    ),
                                    child: Row(
                                      children: [
                                        Icon(
                                          Icons.timer_off_outlined,
                                          size: 14,
                                          color: scheme.error,
                                        ),
                                        const SizedBox(width: 4),
                                        Expanded(
                                          child: Text(
                                            AppLocalization.get(
                                              context,
                                              'offer_window_expired',
                                            ),
                                            style: TextStyle(
                                              color: scheme.error,
                                              fontSize: 12,
                                              fontWeight: FontWeight.w600,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                if (showDeliveryClock)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Icon(
                                              Icons.timer_outlined,
                                              size: 16,
                                              color: appToneStyle(
                                                context,
                                                AppTone.info,
                                              ).solid,
                                            ),
                                            const SizedBox(width: 6),
                                            Expanded(
                                              child: Text(
                                                AppLocalization.get(
                                                      context,
                                                      'delivery_progress',
                                                    )
                                                    .replaceAll(
                                                      '%t',
                                                      '$estimatedMinutes',
                                                    )
                                                    .replaceAll(
                                                      '%d',
                                                      '$elapsedMinutes',
                                                    ),
                                                style: TextStyle(
                                                  fontSize: 13,
                                                  color:
                                                      scheme.onSurfaceVariant,
                                                ),
                                              ),
                                            ),
                                            Text(
                                              overdue
                                                  ? AppLocalization.get(
                                                      context,
                                                      'delivery_overdue',
                                                    )
                                                  : AppLocalization.get(
                                                      context,
                                                      'delivery_remaining',
                                                    ).replaceAll(
                                                      '%d',
                                                      '${remainingMinutes < 0 ? 0 : remainingMinutes}',
                                                    ),
                                              style: TextStyle(
                                                fontSize: 12,
                                                fontWeight: FontWeight.bold,
                                                color: overdue
                                                    ? scheme.error
                                                    : appToneStyle(
                                                        context,
                                                        AppTone.info,
                                                      ).solid,
                                              ),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 6),
                                        ClipRRect(
                                          borderRadius: BorderRadius.circular(
                                            4,
                                          ),
                                          child: LinearProgressIndicator(
                                            value: progress,
                                            minHeight: 6,
                                            backgroundColor:
                                                scheme.surfaceContainerHighest,
                                            valueColor:
                                                AlwaysStoppedAnimation<Color>(
                                                  overdue
                                                      ? scheme.error
                                                      : appToneStyle(
                                                          context,
                                                          AppTone.info,
                                                        ).solid,
                                                ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                if (showWaitingStart)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: Row(
                                      children: [
                                        Icon(
                                          Icons.schedule,
                                          size: 16,
                                          color: appToneStyle(
                                            context,
                                            AppTone.info,
                                          ).solid,
                                        ),
                                        const SizedBox(width: 6),
                                        Expanded(
                                          child: Text(
                                            AppLocalization.get(
                                              context,
                                              'delivery_not_started',
                                            ),
                                            style: TextStyle(
                                              fontSize: 13,
                                              color: scheme.onSurfaceVariant,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                // The driver asks for a new price: answer it.
                                if (showWaitingStart && o['priceChange'] is Map)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: SizedBox(
                                      width: double.infinity,
                                      child: ElevatedButton.icon(
                                        key: Key(
                                          'orderPriceChangeOpen:${o['_id']}',
                                        ),
                                        style: ElevatedButton.styleFrom(
                                          backgroundColor: appToneStyle(
                                            context,
                                            AppTone.warning,
                                          ).solid,
                                          foregroundColor: appToneStyle(
                                            context,
                                            AppTone.warning,
                                          ).onSolid,
                                        ),
                                        onPressed: () => _openPriceChange(
                                          o['_id']?.toString() ?? '',
                                        ),
                                        icon: const Icon(
                                          Icons.price_change_outlined,
                                        ),
                                        label: Text(
                                          AppLocalization.get(
                                            context,
                                            'order_price_change_open',
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                if (status == 'fulfilling' &&
                                    (o['deliveryCode'] ?? '')
                                        .toString()
                                        .isNotEmpty)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: DeliveryCodeCard(
                                      code: o['deliveryCode'].toString(),
                                    ),
                                  ),
                                // The driver's «صورة التسليم» (the owner,
                                // 2026-12-18), kept 30 days.
                                if (o['deliveryPhotoAt'] != null)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: DeliveryPhotoView(
                                      key: ValueKey(
                                        'deliveryPhoto-${o['_id']}-${o['deliveryPhotoAt']}',
                                      ),
                                      token: widget.token,
                                      orderId: o['_id']?.toString() ?? '',
                                      takenAt: o['deliveryPhotoAt'],
                                    ),
                                  ),
                                if (awaitingConfirmation)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: Container(
                                      width: double.infinity,
                                      padding: const EdgeInsets.all(12),
                                      decoration: BoxDecoration(
                                        color: appToneStyle(
                                          context,
                                          AppTone.warning,
                                        ).background,
                                        borderRadius:
                                            BorderRadiusDirectional.circular(
                                              AppRadius.sm,
                                            ),
                                        border: Border.all(
                                          color: appToneStyle(
                                            context,
                                            AppTone.warning,
                                          ).border,
                                        ),
                                      ),
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            AppLocalization.get(
                                              context,
                                              'delivery_confirmation_requested_title',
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
                                              'delivery_confirmation_requested_body',
                                            ),
                                            style: TextStyle(
                                              fontSize: 12,
                                              color: appToneStyle(
                                                context,
                                                AppTone.warning,
                                              ).foreground,
                                            ),
                                          ),
                                          const SizedBox(height: 10),
                                          Row(
                                            children: [
                                              Expanded(
                                                child: ElevatedButton(
                                                  onPressed:
                                                      isActionBusy(
                                                        'delivery:${o['_id']}',
                                                      )
                                                      ? null
                                                      : () => _confirmDelivery(
                                                          o['_id']?.toString() ??
                                                              '',
                                                        ),
                                                  style:
                                                      ElevatedButton.styleFrom(
                                                        backgroundColor:
                                                            appToneStyle(
                                                              context,
                                                              AppTone.success,
                                                            ).solid,
                                                        foregroundColor:
                                                            appToneStyle(
                                                              context,
                                                              AppTone.success,
                                                            ).onSolid,
                                                      ),
                                                  child: Text(
                                                    AppLocalization.get(
                                                      context,
                                                      'approve_delivery',
                                                    ),
                                                    textAlign: TextAlign.center,
                                                    style: const TextStyle(
                                                      fontSize: 12,
                                                      fontWeight:
                                                          FontWeight.bold,
                                                    ),
                                                  ),
                                                ),
                                              ),
                                              const SizedBox(width: 8),
                                              Expanded(
                                                child: OutlinedButton(
                                                  onPressed:
                                                      isActionBusy(
                                                        'delivery:${o['_id']}',
                                                      )
                                                      ? null
                                                      : () => _rejectDelivery(
                                                          o['_id']?.toString() ??
                                                              '',
                                                        ),
                                                  style:
                                                      OutlinedButton.styleFrom(
                                                        foregroundColor:
                                                            scheme.error,
                                                        side: BorderSide(
                                                          color: scheme.error,
                                                        ),
                                                      ),
                                                  child: Text(
                                                    AppLocalization.get(
                                                      context,
                                                      'reject_delivery',
                                                    ),
                                                    textAlign: TextAlign.center,
                                                    style: const TextStyle(
                                                      fontSize: 11,
                                                      fontWeight:
                                                          FontWeight.bold,
                                                    ),
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                if (o['status'] == 'completed')
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: o['myRating'] is Map
                                        ? Row(
                                            children: [
                                              Icon(
                                                Icons.star_rounded,
                                                color: appToneStyle(
                                                  context,
                                                  AppTone.warning,
                                                ).solid,
                                              ),
                                              const SizedBox(width: 4),
                                              Text(
                                                AppLocalization.get(
                                                  context,
                                                  'your_rating',
                                                ).replaceAll(
                                                  '%d',
                                                  '${(o['myRating'] as Map)['rating']}',
                                                ),
                                                style: TextStyle(
                                                  fontSize: 13,
                                                  fontWeight: FontWeight.w600,
                                                  color: scheme.onSurface,
                                                ),
                                              ),
                                            ],
                                          )
                                        : SizedBox(
                                            width: double.infinity,
                                            child: OutlinedButton.icon(
                                              onPressed: () => _rateOrder(
                                                o['_id']?.toString() ?? '',
                                              ),
                                              icon: const Icon(
                                                Icons.star_border_rounded,
                                              ),
                                              label: Text(
                                                AppLocalization.get(
                                                  context,
                                                  'rate_driver',
                                                ),
                                              ),
                                            ),
                                          ),
                                  ),
                                // A finished order can start a new one with
                                // the same details, reviewed before sending.
                                if (widget.user != null &&
                                    _finishedStatuses.contains(o['status']))
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: SizedBox(
                                      width: double.infinity,
                                      child: OutlinedButton.icon(
                                        key: Key('orderAgain:${o['_id']}'),
                                        onPressed: () => _orderAgain(o),
                                        icon: const Icon(Icons.replay_rounded),
                                        label: Text(
                                          AppLocalization.get(
                                            context,
                                            'order_again',
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                // Open orders can be cancelled while offers
                                // are coming in, not only before the first.
                                if ((o['status'] == 'pending' ||
                                        o['status'] == 'offered') &&
                                    !widget.readOnlyReport)
                                  Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                      16,
                                      0,
                                      16,
                                      12,
                                    ),
                                    child: Column(
                                      children: [
                                        if (o['status'] == 'pending' &&
                                            widget.titleKey == 'offers_title' &&
                                            o['offerWindowExpiredAt'] !=
                                                null) ...[
                                          SizedBox(
                                            width: double.infinity,
                                            child: ElevatedButton.icon(
                                              onPressed: () => _resendOrder(
                                                o['_id']?.toString() ?? '',
                                              ),
                                              icon: const Icon(
                                                Icons.refresh,
                                                size: 18,
                                              ),
                                              label: Text(
                                                AppLocalization.get(
                                                  context,
                                                  'resend_order',
                                                ),
                                              ),
                                              style: ElevatedButton.styleFrom(),
                                            ),
                                          ),
                                          const SizedBox(height: 8),
                                        ],
                                        // Never an order from a store.
                                        if (o['storeOrderId'] == null)
                                          SizedBox(
                                            width: double.infinity,
                                            child: OutlinedButton.icon(
                                              key: Key(
                                                'cancelOrder:${o['_id']}',
                                              ),
                                              onPressed:
                                                  isActionBusy(
                                                    'cancel:${o['_id']}',
                                                  )
                                                  ? null
                                                  : () => _cancelOrder(
                                                      o['_id']?.toString() ??
                                                          '',
                                                      fromStore:
                                                          o['storeOrderId'] !=
                                                          null,
                                                    ),
                                              icon: const Icon(
                                                Icons.cancel_outlined,
                                                size: 18,
                                              ),
                                              label: Text(
                                                AppLocalization.get(
                                                  context,
                                                  'cancel_order',
                                                ),
                                              ),
                                              style: OutlinedButton.styleFrom(
                                                foregroundColor: scheme.error,
                                                side: BorderSide(
                                                  color: scheme.error,
                                                ),
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The orders report filters: all, under way, delivered, not done.
enum _ReportFilter {
  all('report_filter_all'),
  active('report_filter_active'),
  done('report_filter_done'),
  notDone('report_filter_not_done');

  const _ReportFilter(this.labelKey);
  final String labelKey;
}

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../bloc/offer/offer_bloc.dart';
import '../services/list_screen_navigation.dart';
import '../services/date_format.dart';
import '../services/live_refresh.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/order_chat_service.dart';
import '../services/socket_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/store_cart_parts.dart';
import '../widgets/store_prep_time.dart';
import '../widgets/store_report.dart';
import '../widgets/delivery_code_card.dart';
import '../widgets/price_change.dart';
import '../widgets/store_identity.dart';
import '../widgets/store_pickup_parts.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/star_rating_dialog.dart';
import 'order_chat_screen.dart';
import 'order_offers_screen.dart';
import 'shop_sections_screen.dart';
import 'shop_store_screen.dart';
import '../services/app_features.dart';
import '../widgets/ui/feature_on.dart';

/// Whether the customer and the store can still write in a store order's
/// chat: until the store presses "جاهز للتسليم" (services/storeOrderChat.js).
bool storeOrderChatOpen(StoreOrderStatus status) => switch (status) {
  StoreOrderStatus.pending ||
  StoreOrderStatus.priced ||
  StoreOrderStatus.preparing => true,
  _ => false,
};

/// A pickup order's chat stays open until the store hands it over («استلام
/// من المحل»: there is no driver to talk to once it is ready).
bool storeOrderChatOpenFor(StoreOrderItem order) =>
    storeOrderChatOpen(order.status) || order.waitingForCustomer;

/// The button that opens a store order's chat, with how many messages from
/// the other side are not read yet. Once the chat is closed it only reads.
class StoreChatButton extends StatelessWidget {
  final String label;
  final int unread;
  final bool open;
  final VoidCallback onPressed;

  const StoreChatButton({
    super.key,
    required this.label,
    required this.unread,
    required this.open,
    required this.onPressed,
  });

  @override
  Widget build(BuildContext context) {
    final text = open
        ? label
        : '$label · ${AppLocalization.get(context, 'store_chat_read_only')}';
    return OutlinedButton.icon(
      onPressed: onPressed,
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, AppSizes.minTouchTarget),
      ),
      icon: Badge(
        isLabelVisible: unread > 0,
        label: Text('$unread'),
        child: const Icon(Icons.chat_bubble_outline),
      ),
      label: Text(
        unread > 0
            ? '$text (${AppLocalization.get(context, 'store_chat_unread')}: $unread)'
            : text,
      ),
    );
  }
}

/// Follows the unread messages of the user's store order chats: loads the
/// summary and loads it again when a message arrives.
mixin StoreChatUnread<T extends StatefulWidget> on State<T> {
  String get chatToken;
  OrderChatService? get chatServiceOverride;

  late final OrderChatService chatService =
      chatServiceOverride ?? OrderChatService.store(chatToken);
  Map<String, ({int total, int unread})> chatSummary = const {};
  StreamSubscription<Map<String, dynamic>>? _chatSub;

  void startChatUnread() {
    loadChatSummary();
    _chatSub = SocketService.instance.onStoreOrderChatMessage.listen(
      (_) => loadChatSummary(),
    );
  }

  void stopChatUnread() => _chatSub?.cancel();

  Future<void> loadChatSummary() async {
    try {
      final summary = await chatService.summary();
      if (mounted) setState(() => chatSummary = summary);
    } catch (_) {
      // Only the badge: the orders still show without it.
    }
  }

  /// [onChangePrice]: the store's "تعديل السعر" in the chat's bar.
  /// [pinned]: shown above the messages (the customer's price question).
  Future<void> openStoreChat(
    String storeOrderId, {
    VoidCallback? onChangePrice,
    Widget? pinned,
  }) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => OrderChatScreen(
          token: chatToken,
          orderId: storeOrderId,
          store: true,
          service: chatServiceOverride,
          onChangePrice: onChangePrice,
          pinned: pinned,
        ),
      ),
    );
    await loadChatSummary();
  }
}

/// The words and tone of a store order's step, for the customer.
/// [pickup] and [pickupStage]: an order the customer collects at the store
/// («استلام من المحل») has its own words from the preparing step on: no
/// drivers, come and collect it, handed over, or cancelled because the
/// customer did not come. [expiredMinutes]: the time an expired one had.
({String title, String body, IconData icon, AppTone tone})
customerStoreOrderStep(
  BuildContext context,
  StoreOrderStatus status, {
  String expiredWaitingFor = '',
  int expiredMinutes = StoreOrderTimes.usualStoreMinutes,
  String cancelledBy = '',
  bool pickup = false,
  StorePickupStage? pickupStage,
  bool ownDelivery = false,
}) {
  String t(String key) => AppLocalization.get(context, key);
  return switch (status) {
    // «بوصّلها أنا»: the store brings it itself, no driver.
    StoreOrderStatus.priced when ownDelivery => (
      title: t('store_order_status_priced'),
      body: t('store_own_status_priced_body'),
      icon: Icons.sell_outlined,
      tone: AppTone.warning,
    ),
    StoreOrderStatus.preparing when ownDelivery => (
      title: t('store_order_status_preparing'),
      body: t('store_own_status_preparing_body'),
      icon: Icons.soup_kitchen_outlined,
      tone: AppTone.primary,
    ),
    StoreOrderStatus.ready
        when ownDelivery && pickupStage == StorePickupStage.handedOver =>
      (
        title: t('store_own_status_done'),
        body: t('store_own_status_done_body'),
        icon: Icons.check_circle_outline,
        tone: AppTone.success,
      ),
    StoreOrderStatus.ready when ownDelivery => (
      title: t('store_own_status_on_way'),
      body: t('store_own_status_on_way_body'),
      icon: Icons.two_wheeler_rounded,
      tone: AppTone.success,
    ),
    StoreOrderStatus.cancelled
        when ownDelivery && pickupStage == StorePickupStage.noShow =>
      (
        title: t('store_own_status_no_show'),
        body: t('store_own_status_no_show_body'),
        icon: Icons.cancel_outlined,
        tone: AppTone.neutral,
      ),
    StoreOrderStatus.preparing when pickup => (
      title: t('store_order_status_preparing'),
      body: t('store_pickup_status_preparing_body'),
      icon: Icons.soup_kitchen_outlined,
      tone: AppTone.primary,
    ),
    StoreOrderStatus.ready
        when pickup && pickupStage == StorePickupStage.handedOver =>
      (
        title: t('store_pickup_status_done'),
        body: t('store_pickup_status_done_body'),
        icon: Icons.check_circle_outline,
        tone: AppTone.success,
      ),
    StoreOrderStatus.ready when pickup => (
      title: t('store_pickup_status_ready'),
      body: t('store_pickup_status_ready_body'),
      icon: Icons.storefront_outlined,
      tone: AppTone.success,
    ),
    // The store waited an hour after ready and the customer did not come.
    StoreOrderStatus.cancelled when pickupStage == StorePickupStage.noShow => (
      title: t('store_pickup_status_no_show'),
      body: t('store_pickup_status_no_show_body'),
      icon: Icons.cancel_outlined,
      tone: AppTone.neutral,
    ),
    StoreOrderStatus.pending => (
      title: t('store_order_status_pending'),
      body: t('store_order_status_pending_body'),
      icon: Icons.hourglass_top_outlined,
      tone: AppTone.info,
    ),
    StoreOrderStatus.priced => (
      title: t('store_order_status_priced'),
      body: t('store_order_status_priced_body'),
      icon: Icons.sell_outlined,
      tone: AppTone.warning,
    ),
    StoreOrderStatus.preparing => (
      title: t('store_order_status_preparing'),
      body: t('store_order_status_preparing_body'),
      icon: Icons.soup_kitchen_outlined,
      tone: AppTone.primary,
    ),
    StoreOrderStatus.ready => (
      title: t('store_order_status_ready'),
      body: t('store_order_status_ready_body'),
      icon: Icons.check_circle_outline,
      tone: AppTone.success,
    ),
    StoreOrderStatus.refused => (
      title: t('store_order_status_refused'),
      body: t('store_order_status_refused_body'),
      icon: Icons.block_outlined,
      tone: AppTone.danger,
    ),
    StoreOrderStatus.cancelled => (
      title: t(switch (cancelledBy) {
        'store' => 'store_order_status_cancelled_store',
        'admin' => 'store_order_status_cancelled_admin',
        _ => 'store_order_status_cancelled',
      }),
      body: t(switch (cancelledBy) {
        'store' => 'store_order_status_cancelled_store_body',
        'admin' => 'store_order_status_cancelled_admin_body',
        _ => 'store_order_status_cancelled_body',
      }),
      icon: Icons.cancel_outlined,
      tone: AppTone.neutral,
    ),
    StoreOrderStatus.expired => (
      title: t('store_order_status_expired'),
      body: t(
        expiredWaitingFor == 'customer'
            ? 'store_order_status_expired_customer_body'
            : 'store_order_status_expired_store_body',
      ).replaceAll('{time}', storeAnswerTimeText(context, expiredMinutes)),
      icon: Icons.timer_off_outlined,
      tone: AppTone.neutral,
    ),
  };
}

/// How long is left to answer a store order ([answerBy]), counting down
/// each second: "[labelKey] 7:42". At zero it says the time is up; the
/// server ends the order and the screens reload.
class StoreOrderCountdown extends StatefulWidget {
  final DateTime answerBy;
  final String labelKey;

  /// What happens when the time is up.
  final String timeUpKey;

  const StoreOrderCountdown({
    super.key,
    required this.answerBy,
    required this.labelKey,
    this.timeUpKey = 'store_answer_time_up',
  });

  @override
  State<StoreOrderCountdown> createState() => _StoreOrderCountdownState();
}

class _StoreOrderCountdownState extends State<StoreOrderCountdown> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {});
      if (!widget.answerBy.isAfter(DateTime.now())) _timer?.cancel();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final left = widget.answerBy.difference(DateTime.now());
    final over = left.inSeconds <= 0;
    final tone = appToneStyle(
      context,
      over || left.inMinutes < 2 ? AppTone.danger : AppTone.warning,
    );
    String text;
    if (over) {
      text = AppLocalization.get(context, widget.timeUpKey);
    } else {
      final minutes = left.inMinutes;
      final seconds = (left.inSeconds % 60).toString().padLeft(2, '0');
      text =
          '${AppLocalization.get(context, widget.labelKey)} $minutes:$seconds';
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.timer_outlined, size: 16, color: tone.foreground),
        const SizedBox(width: AppSpacing.xxs),
        Flexible(
          child: Text(
            text,
            style: Theme.of(context).textTheme.labelLarge?.copyWith(
              color: tone.foreground,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    );
  }
}

/// "السعر تغيّر من X" under the price, with what changed.
class StorePriceChangedLine extends StatelessWidget {
  final double previous;
  final String note;

  const StorePriceChangedLine({
    super.key,
    required this.previous,
    this.note = '',
  });

  @override
  Widget build(BuildContext context) {
    final text =
        '${AppLocalization.get(context, 'store_price_changed_from')} '
        '${moneyText(previous)}${note.isEmpty ? '' : ' · $note'}';
    return Text(
      text,
      style: Theme.of(context).textTheme.bodySmall?.copyWith(
        color: appToneStyle(context, AppTone.info).foreground,
        fontWeight: FontWeight.w600,
      ),
    );
  }
}

/// The delivery order's status in words, once the store handed it over.
String storeOrderDeliveryText(BuildContext context, String? status) {
  const known = {
    'pending',
    'offered',
    'accepted',
    'fulfilling',
    'completed',
    'cancelled',
    'expired',
  };
  return known.contains(status)
      ? AppLocalization.get(context, 'store_order_delivery_$status')
      : '';
}

/// A store order's step in words with its icon (not by color alone).
class StoreOrderStepBadge extends StatelessWidget {
  final String label;
  final IconData icon;
  final AppTone tone;

  const StoreOrderStepBadge({
    super.key,
    required this.label,
    required this.icon,
    required this.tone,
  });

  @override
  Widget build(BuildContext context) {
    final style = appToneStyle(context, tone);
    return Container(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.sm,
        vertical: AppSpacing.xxs,
      ),
      decoration: BoxDecoration(
        color: style.background,
        border: Border.all(color: style.border),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: style.foreground),
          const SizedBox(width: AppSpacing.xxs),
          Flexible(
            child: Text(
              label,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: style.foreground,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// One store order, for the customer: where it is, the store's price to
/// agree to (or cancel before agreeing), and once ready the delivery
/// offers. It follows the store's steps live.
///
/// An order the customer collects at the store («استلام من المحل», the
/// owner 2026-12-22) has no offers and no driver: once ready it shows what
/// to pay the store and the way to it, and the chat with the store stays
/// open until the store hands the order over.
class StoreOrderScreen extends StatefulWidget {
  final String token;
  final String orderId;
  final StoreOrderItem? initial;
  final StoreOrderService? service;
  final OrderChatService? chatService;
  final StoreCatalogService? catalogService;

  const StoreOrderScreen({
    super.key,
    required this.token,
    required this.orderId,
    this.initial,
    this.service,
    this.chatService,
    this.catalogService,
  });

  @override
  State<StoreOrderScreen> createState() => _StoreOrderScreenState();
}

class _StoreOrderScreenState extends State<StoreOrderScreen>
    with StoreChatUnread, ListScreenNavigation, LiveRefresh {
  @override
  String get listScreenTag => 'store_order:${widget.orderId}';

  late final StoreOrderService _service = widget.service ?? StoreOrderService();
  late StoreOrderItem? _order = widget.initial;
  String? _error;
  bool _busy = false;
  StreamSubscription<void>? _changedSub;

  /// [_order] for the chat opened over this screen (its pinned question
  /// follows the order as this screen reloads it).
  late final ValueNotifier<StoreOrderItem?> _live = ValueNotifier(_order);

  /// The chat is open over this screen.
  bool _inChat = false;

  void _show(StoreOrderItem order) {
    setState(() => _order = order);
    _live.value = order;
  }

  @override
  String get chatToken => widget.token;

  @override
  OrderChatService? get chatServiceOverride => widget.chatService;

  @override
  void initState() {
    super.initState();
    _load();
    startChatUnread();
    _changedSub = SocketService.instance.onStoreOrdersChanged.listen(
      (_) => _load(),
    );
  }

  @override
  void dispose() {
    _changedSub?.cancel();
    stopChatUnread();
    _live.dispose();
    super.dispose();
  }

  @override
  Future<void> refreshLive() => Future.wait([_load(), loadChatSummary()]);

  Future<void> _load() async {
    try {
      final order = await _service.one(widget.token, widget.orderId);
      if (mounted) {
        _error = null;
        _show(order);
        _askPriceChange(order);
      }
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  /// The price change the dialog was shown for (once each; the card stays).
  String? _askedChange;

  /// The store wrote a new price after the customer agreed (the owner,
  /// 2026-12-10): ask them once, with the old and new price and what
  /// changed: "موافق على السعر الجديد", or talk about it in the chat (where
  /// the new price stays pinned with "موافق" and "إلغاء الطلب").
  Future<void> _askPriceChange(StoreOrderItem order) async {
    final change = order.priceChange;
    if (change == null || _busy) return;
    final key = '${order.id}@${change.expiresAt?.toIso8601String()}';
    if (_askedChange == key) return;
    _askedChange = key;
    final answer = await showDialog<_PriceAnswer>(
      context: context,
      builder: (context) => AlertDialog(
        key: const Key('storePriceChangeDialog'),
        title: Text(
          AppLocalization.get(context, 'store_price_change_again_title'),
        ),
        content: PriceChangeCompare(
          previous: order.goodsPrice,
          price: change.goodsPrice,
          note: change.note,
          expiresAt: change.expiresAt,
          bodyKey: 'store_price_change_again_body',
        ),
        actions: [
          TextButton.icon(
            key: const Key('storePriceChangeDiscuss'),
            onPressed: () => Navigator.pop(context, _PriceAnswer.discuss),
            icon: const Icon(Icons.chat_bubble_outline, size: 18),
            label: Text(
              AppLocalization.get(context, 'store_price_change_discuss'),
            ),
          ),
          TextButton(
            key: const Key('storePriceChangeKeep'),
            onPressed: () => Navigator.pop(context, _PriceAnswer.keep),
            child: Text(
              AppLocalization.get(context, 'store_price_change_keep_old'),
            ),
          ),
          ElevatedButton(
            key: const Key('storePriceChangeAccept'),
            onPressed: () => Navigator.pop(context, _PriceAnswer.accept),
            child: Text(
              AppLocalization.get(context, 'store_price_change_accept_new'),
            ),
          ),
        ],
      ),
    );
    if (!mounted) return;
    switch (answer) {
      case _PriceAnswer.accept:
        await _answerPriceChange(order, true);
      case _PriceAnswer.keep:
        await _answerPriceChange(order, false);
      case _PriceAnswer.discuss:
        // Already in the chat (the store changed it again while talking):
        // its pinned question shows the new price.
        if (!_inChat) await _openChat(order.id);
      case null:
        break;
    }
  }

  /// The chat with the store; while a new price waits for the customer it
  /// stays pinned above the messages.
  Future<void> _openChat(String orderId) async {
    _inChat = true;
    try {
      await openStoreChat(
        orderId,
        pinned: ValueListenableBuilder<StoreOrderItem?>(
          valueListenable: _live,
          builder: (context, order, _) {
            if (order == null || order.priceChange == null) {
              return const SizedBox.shrink();
            }
            return _PinnedPriceChange(
              order: order,
              onAccept: () => _answerPriceChange(order, true),
              onKeep: () => _answerPriceChange(order, false),
              onCancel: () async {
                final cancelled = await _cancelOverPriceChange(order);
                // The order is over: back to it from the closed chat.
                if (cancelled && context.mounted) Navigator.pop(context);
              },
            );
          },
        ),
      );
    } finally {
      _inChat = false;
    }
  }

  Future<void> _answerPriceChange(StoreOrderItem order, bool accept) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final updated = await _service.answerPriceChange(
        widget.token,
        order.id,
        accept: accept,
        seenPrice: order.priceChange?.goodsPrice,
      );
      if (!mounted) return;
      _show(updated);
      AppFeedback.success(
        context,
        AppLocalization.get(
          context,
          accept ? 'store_price_change_accepted' : 'store_price_change_kept',
        ),
      );
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
      await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// "إلغاء الطلب" rather than the store's new price: asked first, as it
  /// cannot be undone. True once cancelled.
  Future<bool> _cancelOverPriceChange(StoreOrderItem order) async {
    if (_busy) return false;
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'store_price_change_cancel_title'),
      message: AppLocalization.get(context, 'store_price_change_cancel_body'),
      destructive: true,
    );
    if (!confirmed || !mounted) return false;
    setState(() => _busy = true);
    try {
      final updated = await _service.cancelOverPriceChange(
        widget.token,
        order.id,
      );
      if (!mounted) return true;
      _show(updated);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'store_price_change_cancelled'),
      );
      return true;
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
      await _load();
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _act(
    Future<StoreOrderItem> Function() action, {
    required String title,
    required String message,
    bool destructive = false,
  }) async {
    if (_busy) return;
    final confirmed = await showAppConfirmDialog(
      context,
      title: title,
      message: message,
      destructive: destructive,
    );
    if (!confirmed || !mounted) return;
    setState(() => _busy = true);
    try {
      final order = await action();
      if (mounted) _show(order);
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
      // Changed meanwhile (the store refused, or wrote another price): show
      // what it is now.
      if (e.code == 'STORE_ORDER_STATE_CHANGED' || e.code == 'PRICE_CHANGED') {
        await _load();
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// «عدّل الطلب» (the owner, 2026-12-20), until the store answers: a
  /// list order back to its lines (quantities, take out, add from the
  /// store's list), a written one to its words. The store is told.
  Future<void> _edit(StoreOrderItem order) async {
    if (_busy) return;
    if (order.isCart && order.cartLines.isNotEmpty) {
      var items = const <StoreCatalogItem>[];
      try {
        final menu = await (widget.catalogService ?? StoreCatalogService())
            .menu(widget.token, order.storeId);
        items = [
          for (final category in menu)
            ...category.items.where(
              (item) => item.status == StoreItemStatus.available,
            ),
        ];
      } on StoreRequestException catch (_) {
        // The lines can still be changed; nothing to add from.
      }
      if (!mounted) return;
      final edit = await showModalBottomSheet<StoreCartEdit>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (_) =>
            StoreCartEditSheet(order: order, items: items, forCustomer: true),
      );
      if (edit == null || !mounted) return;
      await _saveEdit(
        () => _service.editMine(
          widget.token,
          order.id,
          keep: edit.keep,
          add: edit.add,
          seenTotal: order.listTotal,
        ),
      );
      return;
    }
    final description = await showDialog<String>(
      context: context,
      builder: (_) => _EditTextDialog(text: order.description),
    );
    if (description == null || !mounted) return;
    await _saveEdit(
      () => _service.editMine(widget.token, order.id, description: description),
    );
  }

  Future<void> _saveEdit(Future<StoreOrderItem> Function() save) async {
    setState(() => _busy = true);
    try {
      final order = await save();
      if (!mounted) return;
      _show(order);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'order_edit_saved'),
      );
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
      await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _rate(StoreOrderItem order) async {
    if (_busy) return;
    final result = await showStarRatingWithCommentDialog(
      context,
      title: AppLocalization.get(context, 'store_rate_title'),
      body: AppLocalization.get(
        context,
        'store_rate_body',
      ).replaceAll('{store}', order.storeName),
    );
    if (result == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final rated = await _service.rate(
        widget.token,
        order.id,
        rating: result.rating,
        comment: result.comment,
      );
      if (!mounted) return;
      _show(rated);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'store_rate_done'),
      );
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
      await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _openOffers(String orderId) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider(
          create: (_) => OfferBloc(),
          child: OrderOffersScreen(token: widget.token, orderId: orderId),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    final order = _order;
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_order_title')),
        actions: [
          // «بلّغ» about the store or the driver of this order (the owner,
          // 2026-12-18).
          if (order != null)
            PopupMenuButton<String>(
              key: const Key('storeOrderReportMenu'),
              tooltip: AppLocalization.get(context, 'report_short'),
              icon: const Icon(Icons.flag_outlined),
              onSelected: (type) => openReportAbout(
                context,
                token: widget.token,
                type: type,
                about: {'storeOrderId': order.id},
                label: AppLocalization.get(context, reportOrderLabelKey(type)),
              ),
              itemBuilder: (menuContext) => [
                for (final type in [
                  'store',
                  if (order.driverName.isNotEmpty) 'driver',
                ])
                  PopupMenuItem(
                    key: Key('storeOrderReport:$type'),
                    value: type,
                    child: Text(
                      AppLocalization.get(menuContext, reportButtonKey(type)),
                    ),
                  ),
              ],
            ),
        ],
      ),
      body: SafeArea(
        child: order == null
            ? (_error != null
                  ? AppErrorState(message: _error!, onRetry: _load)
                  : const AppLoadingState())
            : RefreshIndicator(onRefresh: _load, child: _body(context, order)),
      ),
    );
  }

  /// Ended on the store's side (or the team's): the customer may want
  /// another store. Not a pickup the customer did not come for: that one
  /// ended on the customer's side.
  static bool _endedByStore(StoreOrderItem order) => switch (order.status) {
    StoreOrderStatus.refused => true,
    StoreOrderStatus.expired => order.expiredWaitingFor != 'customer',
    StoreOrderStatus.cancelled =>
      order.cancelledBy != 'customer' &&
          order.pickupStage != StorePickupStage.noShow,
    _ => false,
  };

  /// The shop's sections, in the store's governorate, with the customer's
  /// number filled in.
  Future<void> _otherStore(StoreOrderItem order) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopSectionsScreen(
          token: widget.token,
          governorate: order.storeGovernorate,
          customerPhone: order.phone,
        ),
      ),
    );
  }

  Widget _body(BuildContext context, StoreOrderItem order) {
    final theme = Theme.of(context);
    final step = customerStoreOrderStep(
      context,
      order.status,
      expiredWaitingFor: order.expiredWaitingFor,
      expiredMinutes: order.expiredMinutes,
      cancelledBy: order.cancelledBy,
      pickup: order.isPickup,
      pickupStage: order.pickupStage,
      ownDelivery: order.isStoreDelivery,
    );
    final tone = appToneStyle(context, step.tone);
    String t(String key) => AppLocalization.get(context, key);
    final price = order.goodsPrice;
    final delivery = switch (order.deliveryStage) {
      StoreDeliveryStage.returning => t('store_order_delivery_returning'),
      StoreDeliveryStage.returned => t('store_order_delivery_returned'),
      StoreDeliveryStage.keptByDriver => t('store_order_delivery_kept'),
      _ => storeOrderDeliveryText(context, order.orderStatus),
    };

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const ShopStoreLogo(),
          title: Align(
            alignment: AlignmentDirectional.centerStart,
            child: StoreNameWithBadge(
              name: order.storeName,
              verified: order.storeVerified,
              style: theme.textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          subtitle: order.createdAt == null
              ? null
              : Text(formatDisplayDateTime(order.createdAt!)),
        ),
        const SizedBox(height: AppSpacing.sm),
        Container(
          key: const Key('storeOrderStep'),
          padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
          decoration: BoxDecoration(
            color: tone.background,
            border: Border.all(color: tone.border),
            borderRadius: BorderRadius.circular(AppRadius.lg),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(step.icon, color: tone.foreground),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      step.title,
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: tone.foreground,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: AppSpacing.xs),
                    // From the list the price is known: the store confirms.
                    Text(
                      order.isCart && order.status == StoreOrderStatus.pending
                          ? t('store_cart_status_pending_body')
                          : step.body,
                    ),
                    if (order.status == StoreOrderStatus.preparing &&
                        order.readyBy != null) ...[
                      const SizedBox(height: AppSpacing.sm),
                      StoreReadyByLine(
                        key: const Key('storeOrderReadyBy'),
                        readyBy: order.readyBy!,
                      ),
                    ],
                    if (order.answerBy != null && order.canCancel) ...[
                      const SizedBox(height: AppSpacing.sm),
                      StoreOrderCountdown(
                        key: const Key('storeOrderCountdown'),
                        answerBy: order.answerBy!,
                        labelKey: order.status == StoreOrderStatus.pending
                            ? 'store_answer_left_store'
                            : 'store_answer_left_you',
                      ),
                    ],
                    if (order.status == StoreOrderStatus.refused &&
                        order.refuseReason.isNotEmpty) ...[
                      const SizedBox(height: AppSpacing.xs),
                      Text(
                        '${t('store_order_reason')}: ${order.refuseReason}',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ],
                    if (order.status == StoreOrderStatus.cancelled &&
                        order.cancelReason.isNotEmpty) ...[
                      const SizedBox(height: AppSpacing.xs),
                      Text(
                        '${t('store_order_reason')}: ${order.cancelReason}',
                        key: const Key('storeOrderCancelReason'),
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
        // «استلام من المحل», ready and waiting for the customer: what to pay
        // the store (the debt part on its own row), the store and the way
        // to it.
        if (order.waitingForCustomer) ...[
          const SizedBox(height: AppSpacing.md),
          StorePickupReadyBox(order: order),
        ],
        // The store could not take it (refused, no answer, or ended it):
        // straight to the stores, not left waiting (audit 2026-12-10).
        if (_endedByStore(order)) ...[
          const SizedBox(height: AppSpacing.md),
          SizedBox(
            height: 48,
            child: ElevatedButton.icon(
              key: const Key('storeOrderOtherStore'),
              onPressed: () => _otherStore(order),
              icon: const Icon(Icons.storefront_outlined),
              label: Text(t('store_order_other_store')),
            ),
          ),
        ],
        if (order.deliveryCode.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.md),
          DeliveryCodeCard(code: order.deliveryCode),
        ],
        if (storeOrderChatOpenFor(order) ||
            (chatSummary[order.id]?.total ?? 0) > 0) ...[
          const SizedBox(height: AppSpacing.md),
          SizedBox(
            height: 48,
            child: StoreChatButton(
              key: const Key('storeOrderChat'),
              label: t('store_chat_button'),
              unread: chatSummary[order.id]?.unread ?? 0,
              open: storeOrderChatOpenFor(order),
              onPressed: () => _openChat(order.id),
            ),
          ),
        ],
        if (price != null) ...[
          const SizedBox(height: AppSpacing.md),
          Card(
            child: ListTile(
              key: const Key('storeOrderPrice'),
              leading: Icon(
                order.isStoreDelivery
                    ? Icons.two_wheeler_rounded
                    : Icons.payments_outlined,
              ),
              title: Text(
                t(
                  order.isStoreDelivery
                      ? 'store_own_price_title'
                      : 'store_order_goods_price',
                ),
              ),
              subtitle:
                  order.previousGoodsPrice == null &&
                      order.insuranceFee <= 0 &&
                      order.discount <= 0 &&
                      !order.isStoreDelivery
                  ? null
                  : Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        // «بوصّلها أنا»: goods, the store's delivery price
                        // and the insurance, one line.
                        if (order.isStoreDelivery)
                          Text(
                            t('store_own_breakdown')
                                .replaceAll('{goods}', moneyNumber(price))
                                .replaceAll(
                                  '{fee}',
                                  moneyNumber(order.storeDeliveryFee ?? 0),
                                )
                                .replaceAll(
                                  '{insurance}',
                                  moneyNumber(order.insuranceFee),
                                ),
                            key: const Key('storeOrderOwnBreakdown'),
                          )
                        else if (order.insuranceFee > 0)
                          Text(
                            t('insurance_goods_breakdown')
                                .replaceFirst('%s', moneyNumber(price))
                                .replaceFirst(
                                  '%s',
                                  moneyNumber(order.insuranceFee),
                                ),
                            key: const Key('storeOrderInsurance'),
                          ),
                        if (order.discount > 0)
                          Text(
                            t('store_cart_discount_from_store').replaceAll(
                              '{amount}',
                              moneyNumber(order.discount),
                            ),
                            key: const Key('storeOrderDiscount'),
                            style: TextStyle(
                              color: appToneStyle(
                                context,
                                AppTone.success,
                              ).foreground,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        if (order.previousGoodsPrice != null)
                          StorePriceChangedLine(
                            key: const Key('storeOrderPriceChanged'),
                            previous: order.previousGoodsPrice!,
                            note: order.priceNote,
                          ),
                      ],
                    ),
              // Prices in gold, large (approved «واضح وكبير», 2026-12-15).
              trailing: Text(
                moneyText(
                  price + order.insuranceFee + (order.storeDeliveryFee ?? 0),
                ),
                key: const Key('storeOrderPriceTotal'),
                style: theme.textTheme.headlineSmall?.copyWith(
                  color: appToneStyle(context, AppTone.warning).foreground,
                ),
              ),
            ),
          ),
        ],
        // The earlier debt the customer agreed to pay when ordering (the
        // owner, 2026-12-18): its own line, paid to the driver; on a pickup
        // to the store, and while the pickup waits for the customer the box
        // above already has it (not shown twice).
        if (order.debtCharge > 0 && !order.waitingForCustomer) ...[
          const SizedBox(height: AppSpacing.md),
          Card(
            child: ListTile(
              key: const Key('storeOrderDebt'),
              leading: const Icon(Icons.shield_outlined),
              title: Text(t('insurance_order_debt_title')),
              subtitle: Text(
                t(
                  order.closedByStore
                      ? 'store_pickup_debt_note'
                      : 'insurance_order_debt_note',
                ),
              ),
              trailing: Text(
                moneyText(order.debtCharge),
                style: theme.textTheme.headlineSmall?.copyWith(
                  color: appToneStyle(context, AppTone.warning).foreground,
                ),
              ),
            ),
          ),
        ],
        if (order.priceChange != null) ...[
          const SizedBox(height: AppSpacing.md),
          Card(
            key: const Key('storeOrderPriceChange'),
            shape: RoundedRectangleBorder(
              side: BorderSide(
                color: appToneStyle(context, AppTone.warning).border,
              ),
              borderRadius: BorderRadius.circular(AppRadius.md),
            ),
            child: Padding(
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    t('store_price_change_again_title'),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  PriceChangeCompare(
                    previous: price,
                    price: order.priceChange!.goodsPrice,
                    note: order.priceChange!.note,
                    expiresAt: order.priceChange!.expiresAt,
                    bodyKey: 'store_price_change_again_body',
                  ),
                  const SizedBox(height: AppSpacing.md),
                  Row(
                    children: [
                      Expanded(
                        child: ElevatedButton(
                          key: const Key('storeOrderPriceChangeAccept'),
                          onPressed: _busy
                              ? null
                              : () => _answerPriceChange(order, true),
                          child: Text(t('store_price_change_accept_new')),
                        ),
                      ),
                      const SizedBox(width: AppSpacing.sm),
                      Expanded(
                        child: OutlinedButton(
                          key: const Key('storeOrderPriceChangeKeep'),
                          onPressed: _busy
                              ? null
                              : () => _answerPriceChange(order, false),
                          child: Text(t('store_price_change_keep_old')),
                        ),
                      ),
                    ],
                  ),
                  TextButton.icon(
                    key: const Key('storeOrderPriceChangeDiscuss'),
                    onPressed: _busy ? null : () => _openChat(order.id),
                    icon: const Icon(Icons.chat_bubble_outline, size: 18),
                    label: Text(t('store_price_change_discuss')),
                  ),
                ],
              ),
            ),
          ),
        ],
        if (order.status == StoreOrderStatus.priced) ...[
          const SizedBox(height: AppSpacing.md),
          // A pickup that is not collected is no violation: its own words.
          _NoCancelAfterAgreeNote(
            text: t(
              order.isStoreDelivery
                  ? 'store_own_agree_warning'
                  : order.isPickup
                  ? 'store_pickup_agree_warning'
                  : 'store_order_agree_warning',
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          SizedBox(
            height: 52,
            child: ElevatedButton.icon(
              key: const Key('storeOrderAgree'),
              onPressed: _busy
                  ? null
                  : () => _act(
                      () => _service.agree(
                        widget.token,
                        order.id,
                        seenPrice: order.goodsPrice,
                      ),
                      title: t('store_order_agree_title'),
                      // A pickup has no door and no driver: its own words.
                      message: t(
                        order.isStoreDelivery
                            ? 'store_own_agree_body'
                            : order.isPickup
                            ? 'store_pickup_agree_body'
                            : 'store_order_agree_body',
                      ),
                    ),
              icon: const Icon(Icons.check),
              label: Text(t('store_order_agree')),
            ),
          ),
        ],
        // A pickup has no delivery order: no offers, no driver.
        if (order.status == StoreOrderStatus.ready &&
            order.orderId != null &&
            !order.isPickup) ...[
          const SizedBox(height: AppSpacing.md),
          if (delivery.isNotEmpty)
            Card(
              child: ListTile(
                leading: const Icon(Icons.delivery_dining_outlined),
                title: Text(t('store_order_delivery')),
                subtitle: Text(delivery),
              ),
            ),
          SizedBox(
            height: 52,
            child: ElevatedButton.icon(
              key: const Key('storeOrderOffers'),
              onPressed: () => _openOffers(order.orderId!),
              icon: const Icon(Icons.local_offer_outlined),
              label: Text(t('store_order_view_offers')),
            ),
          ),
        ],
        if (order.myRating != null) ...[
          const SizedBox(height: AppSpacing.md),
          Card(
            key: const Key('storeOrderMyRating'),
            child: ListTile(
              leading: const Icon(Icons.star_rounded),
              title: Text(t('store_rate_yours')),
              subtitle: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const SizedBox(height: AppSpacing.xxs),
                  StoreRatingStars(value: order.myRating!),
                  if (order.myComment.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.xxs),
                    Text(order.myComment),
                  ],
                ],
              ),
            ),
          ),
        ] else if (order.canRate &&
            // A pickup is rated only once the store handed it over (the
            // server says the same).
            (!order.closedByStore ||
                order.pickupStage == StorePickupStage.handedOver)) ...[
          FeatureOn(
            AppFeature.ratings,
            child: Container(
              height: 48,
              margin: const EdgeInsetsDirectional.only(top: AppSpacing.md),
              child: OutlinedButton.icon(
                key: const Key('storeOrderRate'),
                onPressed: _busy ? null : () => _rate(order),
                icon: const Icon(Icons.star_outline_rounded),
                label: Text(t('store_rate_button')),
              ),
            ),
          ),
        ],
        const SizedBox(height: AppSpacing.md),
        Card(
          child: Column(
            children: [
              ListTile(
                leading: const Icon(Icons.shopping_basket_outlined),
                title: Text(t('store_order_your_order')),
                subtitle: order.isCart && order.cartLines.isNotEmpty
                    ? null
                    : Text(order.description),
              ),
              if (order.isCart && order.cartLines.isNotEmpty)
                Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(
                    AppSpacing.lg,
                    0,
                    AppSpacing.lg,
                    AppSpacing.md,
                  ),
                  child: StoreCartLinesView(order: order),
                ),
              if (order.isPickup)
                // No delivery address: collected at the store.
                ListTile(
                  key: const Key('storeOrderPickupAddress'),
                  leading: const Icon(Icons.storefront_outlined),
                  title: Text(t('store_pickup_label')),
                  subtitle: Text(order.storeName),
                )
              else
                ListTile(
                  leading: const Icon(Icons.location_on_outlined),
                  title: Text(t('store_order_address')),
                  subtitle: Text(order.location.isEmpty ? '—' : order.location),
                ),
            ],
          ),
        ),
        if (order.status == StoreOrderStatus.pending) ...[
          FeatureOn(
            AppFeature.orderEdit,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const SizedBox(height: AppSpacing.md),
                OutlinedButton.icon(
                  key: const Key('storeOrderEdit'),
                  onPressed: _busy ? null : () => _edit(order),
                  icon: const Icon(Icons.edit_outlined),
                  label: Text(t('order_edit')),
                ),
                const SizedBox(height: AppSpacing.xs),
                Text(
                  t('order_edit_until_store'),
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodySmall,
                ),
              ],
            ),
          ),
        ],
        if (order.canCancel) ...[
          const SizedBox(height: AppSpacing.md),
          OutlinedButton.icon(
            key: const Key('storeOrderCancel'),
            // Cancelling in red, as every cancel button.
            style: OutlinedButton.styleFrom(
              foregroundColor: theme.colorScheme.error,
              side: BorderSide(color: theme.colorScheme.error, width: 2),
            ),
            onPressed: _busy
                ? null
                : () => _act(
                    () => _service.cancel(widget.token, order.id),
                    title: t('store_order_cancel_title'),
                    message: t('store_order_cancel_body'),
                    destructive: true,
                  ),
            icon: const Icon(Icons.close),
            label: Text(t('store_order_cancel')),
          ),
        ],
      ],
    );
  }
}

/// A written store order's words, to change before the store answers.
class _EditTextDialog extends StatefulWidget {
  final String text;

  const _EditTextDialog({required this.text});

  @override
  State<_EditTextDialog> createState() => _EditTextDialogState();
}

class _EditTextDialogState extends State<_EditTextDialog> {
  late final TextEditingController _text = TextEditingController(
    text: widget.text,
  );

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    return AlertDialog(
      title: Text(t('order_edit_title')),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(t('order_edit_until_store')),
          const SizedBox(height: AppSpacing.sm),
          TextField(
            key: const Key('storeOrderEditText'),
            controller: _text,
            minLines: 3,
            maxLines: 8,
            maxLength: 1000,
            onChanged: (_) => setState(() {}),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        FilledButton(
          key: const Key('storeOrderEditSave'),
          onPressed: _text.text.trim().isEmpty
              ? null
              : () => Navigator.pop(context, _text.text.trim()),
          child: Text(t('order_edit_save')),
        ),
      ],
    );
  }
}

/// The customer's orders from stores: those still with a store first.
class CustomerStoreOrdersScreen extends StatefulWidget {
  final String token;
  final StoreOrderService? service;

  const CustomerStoreOrdersScreen({
    super.key,
    required this.token,
    this.service,
  });

  @override
  State<CustomerStoreOrdersScreen> createState() =>
      _CustomerStoreOrdersScreenState();
}

class _CustomerStoreOrdersScreenState extends State<CustomerStoreOrdersScreen>
    with ListScreenNavigation, LiveRefresh {
  @override
  String get listScreenTag => 'store_orders';

  late final StoreOrderService _service = widget.service ?? StoreOrderService();
  List<StoreOrderItem>? _orders;
  String? _error;
  StreamSubscription<void>? _changedSub;

  @override
  void initState() {
    super.initState();
    _load();
    _changedSub = SocketService.instance.onStoreOrdersChanged.listen(
      (_) => _load(),
    );
  }

  @override
  void dispose() {
    _changedSub?.cancel();
    super.dispose();
  }

  @override
  Future<void> refreshLive() => _load();

  Future<void> _load() async {
    try {
      final orders = await _service.mine(widget.token);
      if (mounted) {
        setState(() {
          _orders = orders;
          _error = null;
        });
      }
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _open(StoreOrderItem order) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreOrderScreen(
          token: widget.token,
          orderId: order.id,
          initial: order,
          service: _service,
        ),
      ),
    );
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    final orders = _orders;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          AppLocalization.get(context, 'customer_store_orders_title'),
        ),
      ),
      body: SafeArea(
        child: orders == null
            ? (_error != null
                  ? AppErrorState(message: _error!, onRetry: _load)
                  : const AppLoadingState())
            : RefreshIndicator(
                onRefresh: _load,
                child: orders.isEmpty
                    ? ListView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        children: [
                          const SizedBox(height: AppSpacing.xxxl),
                          AppEmptyState(
                            title: AppLocalization.get(
                              context,
                              'customer_store_orders_empty',
                            ),
                            icon: Icons.storefront_outlined,
                          ),
                        ],
                      )
                    : ListView.separated(
                        physics: const AlwaysScrollableScrollPhysics(),
                        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                        itemCount: orders.length,
                        separatorBuilder: (_, _) =>
                            const SizedBox(height: AppSpacing.sm),
                        itemBuilder: (context, index) {
                          final order = orders[index];
                          final step = customerStoreOrderStep(
                            context,
                            order.status,
                            expiredWaitingFor: order.expiredWaitingFor,
                            expiredMinutes: order.expiredMinutes,
                            cancelledBy: order.cancelledBy,
                            pickup: order.isPickup,
                            pickupStage: order.pickupStage,
                            ownDelivery: order.isStoreDelivery,
                          );
                          return Card(
                            child: ListTile(
                              key: Key('customerStoreOrder-${order.id}'),
                              leading: const ShopStoreLogo(radius: 22),
                              title: Align(
                                alignment: AlignmentDirectional.centerStart,
                                child: StoreNameWithBadge(
                                  name: order.storeName,
                                  verified: order.storeVerified,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                              subtitle: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    order.description,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                  const SizedBox(height: AppSpacing.xs),
                                  StoreOrderStepBadge(
                                    label: step.title,
                                    icon: step.icon,
                                    tone: step.tone,
                                  ),
                                ],
                              ),
                              trailing: const Icon(Icons.chevron_right),
                              onTap: () => _open(order),
                            ),
                          );
                        },
                      ),
              ),
      ),
    );
  }
}

/// Before the customer agrees to the store's price: after it the order
/// cannot be cancelled (the owner, 2026-12-10).
class _NoCancelAfterAgreeNote extends StatelessWidget {
  const _NoCancelAfterAgreeNote({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.warning);
    return Container(
      key: const Key('storeOrderAgreeWarning'),
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        border: Border.all(color: tone.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.warning_amber_rounded, color: tone.foreground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: tone.foreground,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

enum _PriceAnswer { accept, keep, discuss }

/// The store's new price above the chat's messages, while it waits for the
/// customer: what it was, what it is now and why; "موافق", "خلّيه على
/// السعر القديم" or "إلغاء الطلب".
class _PinnedPriceChange extends StatelessWidget {
  final StoreOrderItem order;
  final VoidCallback onAccept;
  final VoidCallback onKeep;
  final VoidCallback onCancel;

  const _PinnedPriceChange({
    required this.order,
    required this.onAccept,
    required this.onKeep,
    required this.onCancel,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final warning = appToneStyle(context, AppTone.warning);
    String t(String key) => AppLocalization.get(context, key);
    final change = order.priceChange!;
    return Material(
      key: const Key('storeChatPinnedPrice'),
      color: warning.background,
      child: SafeArea(
        bottom: false,
        child: Container(
          decoration: BoxDecoration(
            border: Border(bottom: BorderSide(color: warning.border)),
          ),
          padding: const EdgeInsetsDirectional.fromSTEB(
            AppSpacing.md,
            AppSpacing.sm,
            AppSpacing.md,
            AppSpacing.sm,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                t('store_price_change_pinned_title'),
                style: theme.textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                t('store_price_change_from_to')
                    .replaceAll('{old}', moneyText(order.goodsPrice ?? 0))
                    .replaceAll('{new}', moneyText(change.goodsPrice)),
                key: const Key('storeChatPinnedPriceText'),
                style: theme.textTheme.bodyLarge?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              if (change.note.isNotEmpty)
                Text(
                  '${t('store_price_change_why')}: ${change.note}',
                  style: theme.textTheme.bodyMedium,
                ),
              const SizedBox(height: AppSpacing.sm),
              Row(
                children: [
                  Expanded(
                    child: ElevatedButton(
                      key: const Key('storeChatPinnedAccept'),
                      onPressed: onAccept,
                      child: Text(t('store_price_change_accept_new')),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: OutlinedButton(
                      key: const Key('storeChatPinnedKeep'),
                      onPressed: onKeep,
                      child: Text(t('store_price_change_keep_old')),
                    ),
                  ),
                ],
              ),
              TextButton(
                key: const Key('storeChatPinnedCancel'),
                style: TextButton.styleFrom(
                  foregroundColor: theme.colorScheme.error,
                ),
                onPressed: onCancel,
                child: Text(t('store_price_change_cancel_order')),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

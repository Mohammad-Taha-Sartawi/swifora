import 'dart:async';

import 'package:flutter/material.dart';

import '../services/error_text.dart';
import '../services/list_screen_navigation.dart';
import '../services/live_refresh.dart';
import '../services/localization_service.dart';
import '../services/offer_service.dart';
import '../services/order_chat_service.dart';
import '../services/order_service.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../widgets/price_change.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/cancel_order_reason_dialog.dart';
import 'order_chat_screen.dart';

/// The driver's new delivery price, asked after the customer accepted the
/// offer (the owner, 2026-12-08): the accepted price and the new one, why,
/// how long is left. It opens by itself when the driver asks, as a new
/// offer opens the offers.
///
/// Since 2026-12-10 (the owner, as for a store's new price): "موافق على
/// السعر الجديد", "خلّيه على السعر القديم", or talk it over in the chat,
/// where the new price stays pinned with those two and "اختيار سائق آخر"
/// (the order goes back to the drivers) and "إلغاء الطلب".
class OrderPriceChangeScreen extends StatefulWidget {
  final String token;
  final String orderId;
  final OrderService? service;
  final OfferService? offerService;
  final OrderChatService? chatService;

  const OrderPriceChangeScreen({
    super.key,
    required this.token,
    required this.orderId,
    this.service,
    this.offerService,
    this.chatService,
  });

  @override
  State<OrderPriceChangeScreen> createState() => _OrderPriceChangeScreenState();
}

class _OrderPriceChangeScreenState extends State<OrderPriceChangeScreen>
    with ListScreenNavigation, LiveRefresh {
  late final OrderService _service = widget.service ?? OrderService();
  late final OfferService _offers = widget.offerService ?? OfferService();
  Map<String, dynamic>? _order;
  String? _error;
  bool _busy = false;
  StreamSubscription<Map<String, dynamic>>? _statusSub;

  /// [_order] for the chat opened over this screen (its pinned price
  /// follows the order as this screen reloads it).
  final ValueNotifier<Map<String, dynamic>?> _live = ValueNotifier(null);

  @override
  String get listScreenTag => 'order_price:${widget.orderId}';

  @override
  void initState() {
    super.initState();
    _load();
    // The driver asked again, or the order moved on.
    _statusSub = SocketService.instance.onOrderStatusChanged.listen((data) {
      if (data['orderId']?.toString() == widget.orderId) _load();
    });
  }

  @override
  void dispose() {
    _statusSub?.cancel();
    _live.dispose();
    super.dispose();
  }

  void _show(Map<String, dynamic> order) {
    setState(() {
      _order = order;
      _error = null;
    });
    _live.value = order;
  }

  @override
  Future<void> refreshLive() => _load();

  Future<void> _load() async {
    try {
      final order = await _service.getOrder(widget.token, widget.orderId);
      if (mounted) _show(order);
    } catch (e) {
      if (mounted) setState(() => _error = ErrorText.of(e));
    }
  }

  static double? _newPrice(Map<String, dynamic>? order) {
    final change = order?['priceChange'];
    return change is Map ? (change['price'] as num?)?.toDouble() : null;
  }

  /// "موافق" ([accept]) or "خلّيه على السعر القديم". [fromChat]: answered
  /// in the chat, which stays open.
  Future<void> _answer(bool accept, {bool fromChat = false}) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final order = await _service.answerPriceChange(
        widget.token,
        widget.orderId,
        accept: accept,
        seenPrice: _newPrice(_order),
      );
      if (!mounted) return;
      _show(order);
      AppFeedback.success(
        context,
        AppLocalization.get(
          context,
          accept ? 'store_price_change_accepted' : 'store_price_change_kept',
        ),
      );
      if (!fromChat) Navigator.maybePop(context);
    } catch (e) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(e));
      await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// "اختيار سائق آخر": the accepted offer is taken back and the order
  /// waits for new offers. True when done.
  Future<bool> _otherDriver() async {
    if (_busy) return false;
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'revoke_acceptance_title'),
      message: AppLocalization.get(context, 'revoke_acceptance_confirm'),
      confirmLabel: AppLocalization.get(
        context,
        'order_price_change_other_driver',
      ),
      cancelLabel: AppLocalization.get(context, 'cancel'),
      destructive: true,
    );
    if (!confirmed || !mounted) return false;
    setState(() => _busy = true);
    try {
      await _offers.revokeAcceptance(widget.token, widget.orderId);
      if (!mounted) return true;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'revoke_acceptance_done'),
      );
      return true;
    } catch (e) {
      if (mounted) AppFeedback.error(context, ErrorText.of(e));
      await _load();
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// "إلغاء الطلب", with its reason as anywhere else. True when done.
  Future<bool> _cancelOrder() async {
    if (_busy) return false;
    final fromStore = (_order?['storeOrderId']?.toString() ?? '').isNotEmpty;
    final reason = await showCancelOrderReasonDialog(
      context,
      driverAssigned: true,
      fromStore: fromStore,
    );
    if (reason == null || !mounted) return false;
    setState(() => _busy = true);
    try {
      await _offers.cancelOrder(widget.token, widget.orderId, reason: reason);
      if (!mounted) return true;
      AppFeedback.info(
        context,
        AppLocalization.get(context, 'order_cancelled'),
      );
      return true;
    } catch (e) {
      if (mounted) AppFeedback.error(context, ErrorText.of(e));
      await _load();
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// The chat with the driver, the new price pinned above it while it
  /// waits. Another driver or a cancelled order ends it: back to the
  /// orders.
  Future<void> _openChat() async {
    _live.value = _order;
    final ended = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => OrderChatScreen(
          token: widget.token,
          orderId: widget.orderId,
          service: widget.chatService,
          pinned: ValueListenableBuilder<Map<String, dynamic>?>(
            valueListenable: _live,
            builder: (context, order, _) {
              final newPrice = _newPrice(order);
              if (order == null || newPrice == null) {
                return const SizedBox.shrink();
              }
              return _PinnedDriverPrice(
                price: (order['price'] as num?)?.toDouble(),
                newPrice: newPrice,
                note: (order['priceChange'] as Map)['note']?.toString() ?? '',
                onAccept: () => _answer(true, fromChat: true),
                onKeep: () => _answer(false, fromChat: true),
                onOtherDriver: () async {
                  if (await _otherDriver() && context.mounted) {
                    Navigator.pop(context, true);
                  }
                },
                onCancel: () async {
                  if (await _cancelOrder() && context.mounted) {
                    Navigator.pop(context, true);
                  }
                },
              );
            },
          ),
        ),
      ),
    );
    if (!mounted) return;
    if (ended == true) {
      Navigator.maybePop(context);
    } else {
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    final order = _order;
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'order_price_change_title')),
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

  Widget _body(BuildContext context, Map<String, dynamic> order) {
    String t(String key) => AppLocalization.get(context, key);
    final change = order['priceChange'];
    final price = (order['price'] as num?)?.toDouble();
    final newPrice = _newPrice(order);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        if (change is Map && newPrice != null) ...[
          Card(
            key: const Key('orderPriceChange'),
            child: Padding(
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              child: PriceChangeCompare(
                previous: price,
                price: newPrice,
                note: change['note']?.toString() ?? '',
                expiresAt: change['expiresAt'] is String
                    ? DateTime.tryParse(
                        change['expiresAt'] as String,
                      )?.toLocal()
                    : null,
                bodyKey: 'order_price_change_body',
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 52,
                  child: ElevatedButton(
                    key: const Key('orderPriceChangeAccept'),
                    onPressed: _busy ? null : () => _answer(true),
                    child: Text(t('store_price_change_accept_new')),
                  ),
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: SizedBox(
                  height: 52,
                  child: OutlinedButton(
                    key: const Key('orderPriceChangeRefuse'),
                    onPressed: _busy ? null : () => _answer(false),
                    child: Text(t('store_price_change_keep_old')),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          TextButton.icon(
            key: const Key('orderPriceChangeDiscuss'),
            onPressed: _busy ? null : _openChat,
            icon: const Icon(Icons.chat_bubble_outline, size: 18),
            label: Text(t('order_price_change_discuss')),
          ),
        ] else ...[
          const SizedBox(height: AppSpacing.xxxl),
          AppEmptyState(
            key: const Key('orderPriceChangeNone'),
            title: t('order_price_change_none'),
            icon: Icons.price_check_outlined,
          ),
        ],
      ],
    );
  }
}

/// The driver's new price above the chat's messages, while it waits for
/// the customer: what it was and is now, why; "موافق", "خلّيه على السعر
/// القديم", "اختيار سائق آخر" and "إلغاء الطلب".
class _PinnedDriverPrice extends StatelessWidget {
  final double? price;
  final double newPrice;
  final String note;
  final VoidCallback onAccept;
  final VoidCallback onKeep;
  final VoidCallback onOtherDriver;
  final VoidCallback onCancel;

  const _PinnedDriverPrice({
    required this.price,
    required this.newPrice,
    required this.note,
    required this.onAccept,
    required this.onKeep,
    required this.onOtherDriver,
    required this.onCancel,
  });

  String _money(BuildContext context, double value) =>
      '${value == value.roundToDouble() ? value.toInt() : value.toStringAsFixed(2)} '
      '${AppLocalization.get(context, 'shekel')}';

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final warning = appToneStyle(context, AppTone.warning);
    String t(String key) => AppLocalization.get(context, key);
    return Material(
      key: const Key('orderChatPinnedPrice'),
      color: warning.background,
      child: Container(
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: warning.border)),
        ),
        padding: const EdgeInsetsDirectional.fromSTEB(
          AppSpacing.md,
          AppSpacing.sm,
          AppSpacing.md,
          AppSpacing.xs,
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
                  .replaceAll('{old}', _money(context, price ?? 0))
                  .replaceAll('{new}', _money(context, newPrice)),
              key: const Key('orderChatPinnedPriceText'),
              style: theme.textTheme.bodyLarge?.copyWith(
                fontWeight: FontWeight.w700,
              ),
            ),
            if (note.isNotEmpty)
              Text(
                '${t('store_price_change_why')}: $note',
                style: theme.textTheme.bodyMedium,
              ),
            const SizedBox(height: AppSpacing.sm),
            Row(
              children: [
                Expanded(
                  child: ElevatedButton(
                    key: const Key('orderChatPinnedAccept'),
                    onPressed: onAccept,
                    child: Text(t('store_price_change_accept_new')),
                  ),
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: OutlinedButton(
                    key: const Key('orderChatPinnedKeep'),
                    onPressed: onKeep,
                    child: Text(t('store_price_change_keep_old')),
                  ),
                ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  child: TextButton(
                    key: const Key('orderChatPinnedOtherDriver'),
                    onPressed: onOtherDriver,
                    child: Text(t('order_price_change_other_driver')),
                  ),
                ),
                Expanded(
                  child: TextButton(
                    key: const Key('orderChatPinnedCancel'),
                    style: TextButton.styleFrom(
                      foregroundColor: theme.colorScheme.error,
                    ),
                    onPressed: onCancel,
                    child: Text(t('store_price_change_cancel_order')),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

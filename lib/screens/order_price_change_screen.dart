import 'dart:async';

import 'package:flutter/material.dart';

import '../services/error_text.dart';
import '../services/list_screen_navigation.dart';
import '../services/localization_service.dart';
import '../services/order_service.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../widgets/price_change.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';

/// The driver's new delivery price, asked after the customer accepted the
/// offer (the owner, 2026-12-08): the accepted price and the new one, why,
/// how long is left, and "موافق" / "لا، خليه". It opens by itself when the
/// driver asks, as a new offer opens the offers.
class OrderPriceChangeScreen extends StatefulWidget {
  final String token;
  final String orderId;
  final OrderService? service;

  const OrderPriceChangeScreen({
    super.key,
    required this.token,
    required this.orderId,
    this.service,
  });

  @override
  State<OrderPriceChangeScreen> createState() => _OrderPriceChangeScreenState();
}

class _OrderPriceChangeScreenState extends State<OrderPriceChangeScreen>
    with ListScreenNavigation {
  late final OrderService _service = widget.service ?? OrderService();
  Map<String, dynamic>? _order;
  String? _error;
  bool _busy = false;
  StreamSubscription<Map<String, dynamic>>? _statusSub;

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
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final order = await _service.getOrder(widget.token, widget.orderId);
      if (!mounted) return;
      setState(() {
        _order = order;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = ErrorText.of(e));
    }
  }

  Future<void> _answer(bool accept) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final order = await _service.answerPriceChange(
        widget.token,
        widget.orderId,
        accept: accept,
      );
      if (!mounted) return;
      setState(() => _order = order);
      AppFeedback.success(
        context,
        AppLocalization.get(
          context,
          accept ? 'store_price_change_accepted' : 'store_price_change_kept',
        ),
      );
      Navigator.maybePop(context);
    } catch (e) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(e));
      await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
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
    final newPrice = change is Map
        ? (change['price'] as num?)?.toDouble()
        : null;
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
                    child: Text(t('store_price_change_accept')),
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
                    child: Text(t('store_price_change_keep')),
                  ),
                ),
              ),
            ],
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

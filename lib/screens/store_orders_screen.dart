import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/order_chat_service.dart';
import '../services/socket_service.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/store_contact_card.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import 'store_order_screen.dart';

/// The store's orders (docs/stores/requirements.md, "The store's screens"):
/// new orders to accept with a price or refuse (and those waiting for the
/// customer to agree), orders being prepared with "جاهز للتسليم", and past
/// orders. It follows new orders and the customers' answers live.
class StoreOrdersScreen extends StatefulWidget {
  final String token;
  final StoreOrderTab initialTab;
  final StoreOrderService? service;
  final OrderChatService? chatService;

  const StoreOrdersScreen({
    super.key,
    required this.token,
    this.initialTab = StoreOrderTab.newOrders,
    this.service,
    this.chatService,
  });

  @override
  State<StoreOrdersScreen> createState() => _StoreOrdersScreenState();
}

class _StoreOrdersScreenState extends State<StoreOrdersScreen>
    with SingleTickerProviderStateMixin, StoreChatUnread {
  late final StoreOrderService _service = widget.service ?? StoreOrderService();
  late final TabController _tabs = TabController(
    length: StoreOrderTab.values.length,
    vsync: this,
    initialIndex: widget.initialTab.index,
  );
  final Map<StoreOrderTab, StoreOrderList> _lists = {};
  final Map<StoreOrderTab, String> _errors = {};

  /// The order a step is being sent for (one at a time).
  String? _busyId;
  StreamSubscription<void>? _changedSub;

  @override
  String get chatToken => widget.token;

  @override
  OrderChatService? get chatServiceOverride => widget.chatService;

  @override
  void initState() {
    super.initState();
    _loadAll();
    startChatUnread();
    _changedSub = SocketService.instance.onStoreOrdersChanged.listen(
      (_) => _loadAll(),
    );
  }

  @override
  void dispose() {
    _changedSub?.cancel();
    stopChatUnread();
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _loadAll() =>
      Future.wait(StoreOrderTab.values.map(_load)).then((_) {});

  Future<void> _load(StoreOrderTab tab) async {
    try {
      final list = await _service.storeOrders(widget.token, tab);
      if (mounted) {
        setState(() {
          _lists[tab] = list;
          _errors.remove(tab);
        });
      }
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _errors[tab] = e.message);
    }
  }

  Future<void> _run(
    StoreOrderItem order,
    Future<StoreOrderItem> Function() action, {
    String? done,
  }) async {
    if (_busyId != null) return;
    setState(() => _busyId = order.id);
    try {
      await action();
      if (mounted && done != null) AppFeedback.success(context, done);
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
    } finally {
      if (mounted) setState(() => _busyId = null);
      await _loadAll();
    }
  }

  Future<void> _price(StoreOrderItem order) async {
    final price = await showDialog<double>(
      context: context,
      builder: (_) => const _GoodsPriceDialog(),
    );
    if (price == null || !mounted) return;
    await _run(order, () => _service.price(widget.token, order.id, price));
  }

  /// "تعديل السعر" until "جاهز للتسليم": waiting for the customer's answer
  /// to the first price, the new one replaces it; once they agreed, it goes
  /// to them for a yes.
  Future<void> _changePrice(StoreOrderItem order) async {
    final agreed = order.status == StoreOrderStatus.preparing;
    final change = await showDialog<({double price, String note})>(
      context: context,
      builder: (_) =>
          _ChangePriceDialog(current: order.goodsPrice, agreed: agreed),
    );
    if (change == null || !mounted) return;
    await _run(
      order,
      () => _service.changePrice(
        widget.token,
        order.id,
        change.price,
        note: change.note,
      ),
      done: AppLocalization.get(
        context,
        agreed ? 'store_price_change_sent' : 'store_price_change_done',
      ),
    );
  }

  Future<void> _refuse(StoreOrderItem order) async {
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => const _RefuseDialog(),
    );
    if (reason == null || !mounted) return;
    await _run(
      order,
      () => _service.refuse(widget.token, order.id, reason: reason),
    );
  }

  Future<void> _ready(StoreOrderItem order) async {
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'store_order_ready_title'),
      message: AppLocalization.get(context, 'store_order_ready_body'),
      confirmLabel: AppLocalization.get(context, 'store_order_ready_button'),
    );
    if (!confirmed || !mounted) return;
    await _run(
      order,
      () => _service.ready(widget.token, order.id),
      done: AppLocalization.get(context, 'store_order_ready_done'),
    );
  }

  Future<void> _returned(StoreOrderItem order) async {
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'store_goods_returned_title'),
      message: AppLocalization.get(context, 'store_goods_returned_body'),
      confirmLabel: AppLocalization.get(context, 'store_goods_returned_button'),
    );
    if (!confirmed || !mounted) return;
    await _run(
      order,
      () => _service.returned(widget.token, order.id),
      done: AppLocalization.get(context, 'store_goods_returned_done'),
    );
  }

  String _tabLabel(BuildContext context, StoreOrderTab tab) {
    final newCount = _lists[StoreOrderTab.newOrders];
    final label = AppLocalization.get(context, switch (tab) {
      StoreOrderTab.newOrders => 'store_orders_tab_new',
      StoreOrderTab.preparing => 'store_orders_tab_preparing',
      StoreOrderTab.withDriver => 'store_orders_tab_with_driver',
      StoreOrderTab.past => 'store_orders_tab_past',
    });
    final count = switch (tab) {
      StoreOrderTab.newOrders => newCount?.pending ?? 0,
      StoreOrderTab.preparing => newCount?.preparing ?? 0,
      StoreOrderTab.withDriver => newCount?.withDriver ?? 0,
      StoreOrderTab.past => 0,
    };
    return count > 0 ? '$label ($count)' : label;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_orders_title')),
        bottom: TabBar(
          controller: _tabs,
          isScrollable: true,
          tabAlignment: TabAlignment.start,
          tabs: [
            for (final tab in StoreOrderTab.values)
              Tab(
                key: Key('storeOrdersTab-${tab.name}'),
                text: _tabLabel(context, tab),
              ),
          ],
        ),
      ),
      body: SafeArea(
        child: TabBarView(
          controller: _tabs,
          children: [
            for (final tab in StoreOrderTab.values) _tabBody(context, tab),
          ],
        ),
      ),
    );
  }

  Widget _tabBody(BuildContext context, StoreOrderTab tab) {
    final list = _lists[tab];
    final error = _errors[tab];
    if (list == null) {
      return error != null
          ? AppErrorState(message: error, onRetry: () => _load(tab))
          : const AppLoadingState();
    }
    final orders = list.orders;
    return RefreshIndicator(
      onRefresh: () => _load(tab),
      child: orders.isEmpty
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                const SizedBox(height: AppSpacing.xxxl),
                AppEmptyState(
                  title: AppLocalization.get(context, switch (tab) {
                    StoreOrderTab.newOrders => 'store_orders_empty_new',
                    StoreOrderTab.preparing => 'store_orders_empty_preparing',
                    StoreOrderTab.withDriver =>
                      'store_orders_empty_with_driver',
                    StoreOrderTab.past => 'store_orders_empty_past',
                  }),
                  icon: Icons.receipt_long_outlined,
                ),
              ],
            )
          : ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              itemCount: orders.length,
              separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.md),
              itemBuilder: (context, index) =>
                  _orderCard(context, orders[index]),
            ),
    );
  }

  Widget _orderCard(BuildContext context, StoreOrderItem order) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final busy = _busyId == order.id;
    final place = [
      LocationCatalog.localize(context, order.customerGovernorate),
      LocationCatalog.localize(context, order.customerArea),
    ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');
    final price = order.goodsPrice;

    final ({String label, IconData icon, AppTone tone})? step =
        switch (order.status) {
          StoreOrderStatus.priced => (
            label: t('store_order_waiting_customer'),
            icon: Icons.hourglass_top_outlined,
            tone: AppTone.warning,
          ),
          StoreOrderStatus.ready => storeDeliveryStep(
            context,
            order.deliveryStage,
            noDriverAlert: order.noDriverAlert,
          ),
          StoreOrderStatus.refused => (
            label: t('store_order_past_refused'),
            icon: Icons.block_outlined,
            tone: AppTone.danger,
          ),
          StoreOrderStatus.cancelled => (
            label: t('store_order_past_cancelled'),
            icon: Icons.cancel_outlined,
            tone: AppTone.neutral,
          ),
          StoreOrderStatus.expired => (
            label: t(
              order.expiredWaitingFor == 'customer'
                  ? 'store_order_past_expired_customer'
                  : 'store_order_past_expired_store',
            ),
            icon: Icons.timer_off_outlined,
            tone: AppTone.neutral,
          ),
          _ => null,
        };

    return Card(
      key: Key('storeOrder-${order.id}'),
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(Icons.person_outline, color: scheme.primary),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    [
                      order.customerName.isEmpty
                          ? t('store_order_customer')
                          : order.customerName,
                      if (place.isNotEmpty) place,
                    ].join(' · '),
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                if (order.createdAt != null)
                  Text(
                    formatRecentTime(order.createdAt!),
                    style: theme.textTheme.bodySmall,
                  ),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(order.description, style: theme.textTheme.bodyLarge),
            if (price != null) ...[
              const SizedBox(height: AppSpacing.sm),
              Text(
                '${t('store_order_goods_price')}: ${storeOrderPrice(price)} ₪',
                style: theme.textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (order.previousGoodsPrice != null)
                StorePriceChangedLine(
                  key: Key('storeOrderPriceChanged-${order.id}'),
                  previous: order.previousGoodsPrice!,
                  note: order.priceNote,
                ),
            ],
            if (order.priceChange != null) ...[
              const SizedBox(height: AppSpacing.sm),
              _PendingPriceBox(
                key: Key('storeOrderPriceChangePending-${order.id}'),
                change: order.priceChange!,
              ),
            ],
            if (order.status == StoreOrderStatus.refused &&
                order.refuseReason.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.xs),
              Text('${t('store_order_reason')}: ${order.refuseReason}'),
            ],
            if (step != null) ...[
              const SizedBox(height: AppSpacing.sm),
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: StoreOrderStepBadge(
                  label: step.label,
                  icon: step.icon,
                  tone: step.tone,
                ),
              ),
            ],
            if (order.deliveryStage == StoreDeliveryStage.cancelled &&
                order.deliveryCancelReason.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.xs),
              Text(
                '${t('store_order_reason')}: '
                '${t('cancel_reason_${order.deliveryCancelReason}')}',
              ),
            ],
            if (order.handoverCode.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.md),
              StoreHandoverCodeBox(
                key: Key('storeOrderHandoverCode-${order.id}'),
                code: order.handoverCode,
              ),
            ],
            if (order.driverName.isNotEmpty ||
                order.driverPhone.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.md),
              StoreContactCard(
                key: Key('storeOrderDriver-${order.id}'),
                icon: Icons.delivery_dining_outlined,
                title: t('store_contact_driver'),
                name: order.driverName,
                phone: order.driverPhone,
                callLabel: t('store_contact_call_driver'),
              ),
            ],
            if (order.answerBy != null &&
                (order.status == StoreOrderStatus.pending ||
                    order.status == StoreOrderStatus.priced)) ...[
              const SizedBox(height: AppSpacing.sm),
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: StoreOrderCountdown(
                  key: Key('storeOrderCountdown-${order.id}'),
                  answerBy: order.answerBy!,
                  labelKey: order.status == StoreOrderStatus.pending
                      ? 'store_answer_left_you_store'
                      : 'store_answer_left_customer',
                ),
              ),
            ],
            if (storeOrderChatOpen(order.status) ||
                (chatSummary[order.id]?.total ?? 0) > 0) ...[
              const SizedBox(height: AppSpacing.md),
              StoreChatButton(
                key: Key('storeOrderChat-${order.id}'),
                label: t('store_chat_button_customer'),
                unread: chatSummary[order.id]?.unread ?? 0,
                open: storeOrderChatOpen(order.status),
                onPressed: () => openStoreChat(
                  order.id,
                  onChangePrice: order.canChangePrice
                      ? () => _changePrice(order)
                      : null,
                ),
              ),
            ],
            if (order.status == StoreOrderStatus.priced) ...[
              const SizedBox(height: AppSpacing.sm),
              OutlinedButton.icon(
                key: Key('storeOrderChangePrice-${order.id}'),
                onPressed: busy ? null : () => _changePrice(order),
                icon: const Icon(Icons.edit_outlined, size: 18),
                label: Text(t('store_price_change_button')),
              ),
            ],
            if (order.status == StoreOrderStatus.pending) ...[
              const SizedBox(height: AppSpacing.md),
              Row(
                children: [
                  Expanded(
                    flex: 2,
                    child: ElevatedButton.icon(
                      key: Key('storeOrderPrice-${order.id}'),
                      onPressed: busy ? null : () => _price(order),
                      icon: const Icon(Icons.sell_outlined, size: 18),
                      label: Text(t('store_order_accept_price')),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: OutlinedButton.icon(
                      key: Key('storeOrderRefuse-${order.id}'),
                      onPressed: busy ? null : () => _refuse(order),
                      icon: const Icon(Icons.close, size: 18),
                      label: Text(t('store_order_refuse')),
                    ),
                  ),
                ],
              ),
            ],
            if (order.deliveryStage == StoreDeliveryStage.returning) ...[
              const SizedBox(height: AppSpacing.md),
              SizedBox(
                height: 48,
                child: ElevatedButton.icon(
                  key: Key('storeOrderReturned-${order.id}'),
                  onPressed: busy ? null : () => _returned(order),
                  icon: const Icon(Icons.assignment_return_outlined),
                  label: Text(t('store_goods_returned_button')),
                ),
              ),
            ],
            if (order.status == StoreOrderStatus.preparing) ...[
              const SizedBox(height: AppSpacing.md),
              SizedBox(
                height: 48,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(
                      flex: 3,
                      child: ElevatedButton.icon(
                        key: Key('storeOrderReady-${order.id}'),
                        // Not while the customer has a new price to answer.
                        onPressed: busy || order.priceChange != null
                            ? null
                            : () => _ready(order),
                        icon: const Icon(Icons.task_alt),
                        label: Text(t('store_order_ready_button')),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      flex: 2,
                      child: OutlinedButton.icon(
                        key: Key('storeOrderChangePrice-${order.id}'),
                        onPressed: busy ? null : () => _changePrice(order),
                        icon: const Icon(Icons.edit_outlined, size: 18),
                        label: Text(t('store_price_change_button')),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// The badge of a ready order: where its delivery stands.
({String label, IconData icon, AppTone tone}) storeDeliveryStep(
  BuildContext context,
  StoreDeliveryStage? stage, {
  bool noDriverAlert = false,
}) {
  String t(String key) => AppLocalization.get(context, key);
  return switch (stage) {
    StoreDeliveryStage.waitingDriver => (
      label: t(
        noDriverAlert
            ? 'store_delivery_waiting_wider'
            : 'store_delivery_waiting_driver',
      ),
      icon: Icons.hourglass_top_outlined,
      tone: AppTone.warning,
    ),
    StoreDeliveryStage.driverOnWay => (
      label: t('store_delivery_driver_on_way'),
      icon: Icons.delivery_dining_outlined,
      tone: AppTone.info,
    ),
    StoreDeliveryStage.pickedUp => (
      label: t('store_delivery_picked_up'),
      icon: Icons.local_shipping_outlined,
      tone: AppTone.accent,
    ),
    StoreDeliveryStage.delivered => (
      label: t('store_delivery_delivered'),
      icon: Icons.check_circle_outline,
      tone: AppTone.success,
    ),
    StoreDeliveryStage.returning => (
      label: t('store_delivery_returning'),
      icon: Icons.u_turn_left,
      tone: AppTone.warning,
    ),
    StoreDeliveryStage.returned => (
      label: t('store_delivery_returned'),
      icon: Icons.assignment_return_outlined,
      tone: AppTone.neutral,
    ),
    StoreDeliveryStage.cancelled => (
      label: t('store_delivery_cancelled'),
      icon: Icons.cancel_outlined,
      tone: AppTone.danger,
    ),
    null => (
      label: t('store_order_past_ready'),
      icon: Icons.check_circle_outline,
      tone: AppTone.success,
    ),
  };
}

/// The 4-digit hand-over code on the store's card: the driver types it
/// when picking the goods up, which starts the delivery.
class StoreHandoverCodeBox extends StatelessWidget {
  final String code;

  const StoreHandoverCodeBox({super.key, required this.code});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final style = appToneStyle(context, AppTone.info);
    String t(String key) => AppLocalization.get(context, key);
    return Container(
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: style.background,
        border: Border.all(color: style.border),
        borderRadius: BorderRadiusDirectional.circular(AppRadius.sm),
      ),
      child: Row(
        children: [
          Icon(Icons.key_outlined, color: style.foreground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  t('store_handover_code'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    color: style.foreground,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                Text(
                  t('store_handover_code_note'),
                  style: theme.textTheme.bodySmall,
                ),
              ],
            ),
          ),
          const SizedBox(width: AppSpacing.sm),
          Directionality(
            textDirection: TextDirection.ltr,
            child: Text(
              code,
              style: theme.textTheme.headlineSmall?.copyWith(
                fontWeight: FontWeight.w800,
                letterSpacing: 6,
                color: style.foreground,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The goods price the store writes when it accepts an order.
class _GoodsPriceDialog extends StatefulWidget {
  const _GoodsPriceDialog();

  @override
  State<_GoodsPriceDialog> createState() => _GoodsPriceDialogState();
}

class _GoodsPriceDialogState extends State<_GoodsPriceDialog> {
  final _formKey = GlobalKey<FormState>();
  final _price = TextEditingController();

  @override
  void dispose() {
    _price.dispose();
    super.dispose();
  }

  /// The price as typed (Arabic digits and a comma too), or null.
  static double? parse(String value) {
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    final western = value.trim().split('').map((ch) {
      final index = arabic.indexOf(ch);
      if (index >= 0) return '$index';
      if (ch == '٫' || ch == ',') return '.';
      return ch;
    }).join();
    final price = double.tryParse(western);
    if (price == null ||
        price <= 0 ||
        price > StoreOrderService.maxGoodsPrice) {
      return null;
    }
    return (price * 100).round() / 100;
  }

  void _submit() {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    Navigator.pop(context, parse(_price.text));
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    return AlertDialog(
      title: Text(t('store_order_price_title')),
      content: Form(
        key: _formKey,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextFormField(
              key: const Key('storeOrderPriceField'),
              controller: _price,
              autofocus: true,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[0-9٠-٩.,٫]')),
              ],
              decoration: InputDecoration(
                hintText: t('store_order_price_hint'),
                suffixText: '₪',
                errorMaxLines: 2,
              ),
              validator: (value) => parse(value ?? '') == null
                  ? t('store_order_price_invalid')
                  : null,
              onFieldSubmitted: (_) => _submit(),
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              t('store_order_price_note'),
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: const Key('storeOrderPriceSend'),
          onPressed: _submit,
          child: Text(t('store_order_price_send')),
        ),
      ],
    );
  }
}

/// The store's new price waiting for the customer: "جاهز للتسليم" waits too.
class _PendingPriceBox extends StatelessWidget {
  final StorePriceChange change;

  const _PendingPriceBox({super.key, required this.change});

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.warning);
    final expiresAt = change.expiresAt;
    return Container(
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        border: Border.all(color: tone.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.hourglass_top_outlined, color: tone.foreground),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  '${AppLocalization.get(context, 'store_price_change_waiting')}'
                  ' ${storeOrderPrice(change.goodsPrice)} ₪',
                  style: Theme.of(context).textTheme.titleSmall?.copyWith(
                    color: tone.foreground,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(AppLocalization.get(context, 'store_price_change_waiting_body')),
          if (expiresAt != null) ...[
            const SizedBox(height: AppSpacing.xs),
            StoreOrderCountdown(
              answerBy: expiresAt,
              labelKey: 'store_answer_left_customer',
              timeUpKey: 'store_price_change_time_up',
            ),
          ],
        ],
      ),
    );
  }
}

/// "تعديل السعر": the price now, the new one and what changed.
class _ChangePriceDialog extends StatefulWidget {
  final double? current;

  /// The customer agreed already: the new price goes to them for a yes.
  final bool agreed;

  const _ChangePriceDialog({required this.current, required this.agreed});

  @override
  State<_ChangePriceDialog> createState() => _ChangePriceDialogState();
}

class _ChangePriceDialogState extends State<_ChangePriceDialog> {
  final _formKey = GlobalKey<FormState>();
  final _price = TextEditingController();
  final _note = TextEditingController();

  @override
  void dispose() {
    _price.dispose();
    _note.dispose();
    super.dispose();
  }

  String? _validate(String? value) {
    final price = _GoodsPriceDialogState.parse(value ?? '');
    if (price == null) {
      return AppLocalization.get(context, 'store_order_price_invalid');
    }
    if (price == widget.current) {
      return AppLocalization.get(context, 'store_price_change_same');
    }
    return null;
  }

  void _submit() {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    Navigator.pop(context, (
      price: _GoodsPriceDialogState.parse(_price.text)!,
      note: _note.text.trim(),
    ));
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final theme = Theme.of(context);
    final current = widget.current;
    return AlertDialog(
      title: Text(t('store_price_change_title')),
      content: Form(
        key: _formKey,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (current != null)
                Text(
                  '${t('store_price_change_current')}: '
                  '${storeOrderPrice(current)} ₪',
                  key: const Key('storePriceChangeCurrent'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              const SizedBox(height: AppSpacing.sm),
              TextFormField(
                key: const Key('storePriceChangeField'),
                controller: _price,
                autofocus: true,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9٠-٩.,٫]')),
                ],
                decoration: InputDecoration(
                  labelText: t('store_price_change_new'),
                  suffixText: '₪',
                  errorMaxLines: 2,
                ),
                validator: _validate,
              ),
              const SizedBox(height: AppSpacing.sm),
              TextField(
                key: const Key('storePriceChangeNote'),
                controller: _note,
                maxLength: StoreOrderService.maxPriceNoteLength,
                maxLines: 2,
                decoration: InputDecoration(
                  labelText: t('store_price_change_note'),
                  hintText: t('store_price_change_note_hint'),
                ),
              ),
              Text(
                t(
                  widget.agreed
                      ? 'store_price_change_agreed_info'
                      : 'store_price_change_priced_info',
                ),
                style: theme.textTheme.bodySmall,
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: const Key('storePriceChangeSend'),
          onPressed: _submit,
          child: Text(
            t(
              widget.agreed
                  ? 'store_price_change_send_ask'
                  : 'store_price_change_send',
            ),
          ),
        ),
      ],
    );
  }
}

/// Refusing an order, with an optional reason the customer reads.
class _RefuseDialog extends StatefulWidget {
  const _RefuseDialog();

  @override
  State<_RefuseDialog> createState() => _RefuseDialogState();
}

class _RefuseDialogState extends State<_RefuseDialog> {
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final scheme = Theme.of(context).colorScheme;
    return AlertDialog(
      title: Text(t('store_order_refuse_title')),
      content: TextField(
        key: const Key('storeOrderRefuseReason'),
        controller: _reason,
        maxLength: StoreOrderService.maxRefuseReasonLength,
        maxLines: 2,
        decoration: InputDecoration(hintText: t('store_order_refuse_hint')),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: const Key('storeOrderRefuseSend'),
          style: ElevatedButton.styleFrom(
            backgroundColor: scheme.error,
            foregroundColor: scheme.onError,
          ),
          onPressed: () => Navigator.pop(context, _reason.text.trim()),
          child: Text(t('store_order_refuse')),
        ),
      ],
    );
  }
}

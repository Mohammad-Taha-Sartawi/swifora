import 'dart:async';

import 'package:flutter/material.dart';

import 'my_orders_screen.dart';

import 'package:flutter/services.dart';

import '../services/list_screen_navigation.dart';
import '../services/date_format.dart';
import '../services/live_refresh.dart';
import '../services/localization_service.dart';
import '../services/notification_router.dart';
import '../services/location_catalog.dart';
import '../services/money.dart';
import '../services/order_chat_service.dart';
import '../services/report_service.dart';
import '../services/socket_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/new_order_seen_on_touch.dart';
import '../widgets/price_change.dart';
import '../widgets/store_cart_parts.dart';
import '../widgets/store_contact_card.dart';
import '../widgets/store_batch_parts.dart';
import '../widgets/store_own_delivery_parts.dart';
import '../widgets/store_pickup_parts.dart';
import '../widgets/store_prep_time.dart';
import '../widgets/store_report.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/copy_code_button.dart';
import 'store_driver_tracking_screen.dart';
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

  /// Where the store's open/closed state comes from (shown in the bar
  /// and the empty new-orders tab); without it the state is not shown.
  final StoreService? storeService;

  /// Sends the reports made from an order; a test passes its own.
  final ReportService? reportService;

  /// The store's list, for the items «تعديل الطلب» may add.
  final StoreCatalogService? catalogService;

  /// «اطلب سائق» (the owner, 2026-12-17): with it the page has two parts,
  /// «طلبات الزبائن» and «طلباتي من السائقين» (the store's own orders).
  final Future<void> Function()? onRequestDriver;

  const StoreOrdersScreen({
    super.key,
    required this.token,
    this.initialTab = StoreOrderTab.newOrders,
    this.service,
    this.chatService,
    this.storeService,
    this.reportService,
    this.catalogService,
    this.onRequestDriver,
  });

  @override
  State<StoreOrdersScreen> createState() => _StoreOrdersScreenState();
}

class _StoreOrdersScreenState extends State<StoreOrdersScreen>
    with
        SingleTickerProviderStateMixin,
        StoreChatUnread,
        ListScreenNavigation,
        LiveRefresh {
  @override
  String get listScreenTag => 'store:orders';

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

  /// «طلباتي من السائقين» is shown, and how many times it was reloaded.
  bool _drivers = false;
  int _driversRound = 0;
  StreamSubscription<void>? _changedSub;

  /// Whether the store is open (null: not known, so not shown).
  bool? _open;
  bool _opening = false;

  @override
  String get chatToken => widget.token;

  @override
  OrderChatService? get chatServiceOverride => widget.chatService;

  @override
  void initState() {
    super.initState();
    _loadAll();
    unawaited(_loadOpen());
    unawaited(
      StorePrepPreference.load().then((minutes) => _prepMinutes = minutes),
    );
    startChatUnread();
    _changedSub = SocketService.instance.onStoreOrdersChanged.listen(
      (_) => _loadAll(),
    );
    _notificationSub = SocketService.instance.onNotificationNew.listen(
      _showTabOf,
    );
  }

  StreamSubscription<Map<String, dynamic>>? _notificationSub;

  /// Something happened to an order (a new one, the customer agreed or
  /// answered the new price, the driver...): while this screen is on top it
  /// moves to that order's tab, so the store sees it at once.
  void _showTabOf(Map<String, dynamic> data) {
    final tab = NotificationRouter.storeOrderTabs[data['type']];
    if (tab == null || !mounted) return;
    if (!(ModalRoute.of(context)?.isCurrent ?? false)) return;
    if (_tabs.index != tab.index) _tabs.animateTo(tab.index);
  }

  @override
  void dispose() {
    _changedSub?.cancel();
    _notificationSub?.cancel();
    stopChatUnread();
    _tabs.dispose();
    super.dispose();
  }

  /// New orders and answers may have come while the app was away: again on
  /// resume and on reconnect, and every 30 seconds while the screen is open
  /// (the owner, 2026-12-23).
  @override
  Duration get liveRefreshEvery => const Duration(seconds: 30);

  @override
  Future<void> refreshLive() async {
    await Future.wait([_loadAll(), _loadOpen(), loadChatSummary()]);
  }

  Future<void> _loadAll() =>
      Future.wait(StoreOrderTab.values.map(_load)).then((_) {});

  /// How far the server's clock is ahead of this phone's, read from each
  /// answer as it arrives: «الزبون ما إجا» waits an hour of the server's,
  /// and a phone whose clock is off would show the button early (each press
  /// refused) or late. Zero until an answer says the server's time.
  Duration _serverAhead = Duration.zero;

  /// Only called inside a `setState`.
  void _readServerClock(DateTime? serverNow) {
    if (serverNow == null) return;
    _serverAhead = StorePickupNoShowGate.serverAheadOf(serverNow);
  }

  /// The latest request of each tab: an older answer that arrives after a
  /// newer one is dropped (a refresh crossing an accept or a refusal).
  final Map<StoreOrderTab, int> _rounds = {};

  /// The round of the new orders on the screen (NewOrderSeenOnTouch).
  int _newOrdersLoaded = 0;

  Future<void> _load(StoreOrderTab tab) async {
    final round = _rounds[tab] = (_rounds[tab] ?? 0) + 1;
    try {
      final list = await _service.storeOrders(widget.token, tab);
      if (mounted && round == _rounds[tab]) {
        setState(() {
          _lists[tab] = list;
          _times = list.times;
          _errors.remove(tab);
          if (tab == StoreOrderTab.newOrders) _newOrdersLoaded = round;
          _readServerClock(list.serverNow);
        });
      }
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _errors[tab] = e.message);
    }
  }

  Future<void> _loadOpen() async {
    final stores = widget.storeService;
    if (stores == null) return;
    try {
      final store = await stores.me(widget.token);
      if (mounted) setState(() => _open = store.open);
    } catch (_) {
      // Not known: the bar and the empty tab say nothing about it.
    }
  }

  /// "افتح المتجر" from the empty new-orders tab.
  Future<void> _openStore() async {
    final stores = widget.storeService;
    if (stores == null || _opening) return;
    setState(() => _opening = true);
    try {
      final open = await stores.setOpen(widget.token, true);
      if (mounted) setState(() => _open = open);
    } on StoreRequestException catch (e) {
      if (mounted) {
        AppFeedback.error(
          context,
          e.code == 'STORE_BILLING_FROZEN'
              ? e.message
              : AppLocalization.get(context, 'store_open_failed'),
        );
      }
    } finally {
      if (mounted) setState(() => _opening = false);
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
      if (mounted) {
        // A refusal says the server's time too («الزبون ما إجا» pressed
        // too early by its clock: the card goes back to counting).
        setState(() => _readServerClock(e.serverNow));
        AppFeedback.error(context, e.message);
      }
    } finally {
      if (mounted) setState(() => _busyId = null);
      await _loadAll();
    }
  }

  /// «وقت التحضير» offered first: the store's last choice.
  int _prepMinutes = StorePrepPreference.fallback;

  /// The owner's times, from the last answer (the usual ones before it).
  StoreOrderTimes _times = const StoreOrderTimes();

  Future<void> _price(StoreOrderItem order) async {
    final prep = StorePrepChoice(_prepMinutes, choices: _times.prepChoices);
    final answer = await showDialog<_PriceAnswer>(
      context: context,
      builder: (_) => _GoodsPriceDialog(
        prep: prep,
        pickup: order.isPickup,
        ownDelivery: order.ownDeliveryAvailable,
        ownCommission: order.ownDeliveryCommission,
      ),
    );
    final minutes = prep.value;
    prep.dispose();
    if (answer == null || !mounted) return;
    _prepMinutes = minutes;
    unawaited(StorePrepPreference.save(minutes, choices: _times.prepChoices));
    await _run(
      order,
      () => _service.price(
        widget.token,
        order.id,
        answer.price,
        prepMinutes: minutes,
        storeDeliveryFee: answer.fee,
      ),
    );
  }

  /// An order from the store's list: «تأكيد الطلب» asks «هل تود خصم
  /// للزبون؟» (owner 2026-12-15) and confirms at the amount chosen.
  Future<void> _confirm(StoreOrderItem order) async {
    final total = order.listTotal;
    if (total == null) return;
    final prep = StorePrepChoice(_prepMinutes, choices: _times.prepChoices);
    final price = await showModalBottomSheet<double>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => StoreDiscountSheet(
        total: total,
        options: order.discountOptions,
        prep: prep,
      ),
    );
    final minutes = prep.value;
    prep.dispose();
    if (price == null || !mounted) return;
    // «بوصّلها أنا», when this order may have it: who delivers it.
    double? fee;
    if (order.ownDeliveryAvailable) {
      final who = await showOwnDeliveryDialog(
        context,
        commission: order.ownDeliveryCommission,
      );
      if (who == null || !mounted) return;
      fee = who.fee;
    }
    _prepMinutes = minutes;
    unawaited(StorePrepPreference.save(minutes, choices: _times.prepChoices));
    await _run(
      order,
      () => _service.confirm(
        widget.token,
        order.id,
        price,
        seenTotal: total,
        prepMinutes: minutes,
        storeDeliveryFee: fee,
      ),
      done: AppLocalization.get(context, 'store_cart_confirmed'),
    );
  }

  /// «تعديل الطلب» before confirming: quantities, a line out, items added
  /// from «قائمتي»; the customer is told.
  Future<void> _editCart(StoreOrderItem order) async {
    if (_busyId != null) return;
    var items = const <StoreCatalogItem>[];
    try {
      final catalog = await (widget.catalogService ?? StoreCatalogService())
          .catalog(widget.token);
      items = catalog.items
          .where(
            (item) =>
                item.status == StoreItemStatus.available && !item.adminHidden,
          )
          .toList();
    } on StoreRequestException catch (_) {
      // The lines can still be changed; nothing to add from.
    }
    if (!mounted) return;
    final edit = await showModalBottomSheet<StoreCartEdit>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => StoreCartEditSheet(order: order, items: items),
    );
    if (edit == null || !mounted) return;
    await _run(
      order,
      () => _service.editCart(
        widget.token,
        order.id,
        keep: edit.keep,
        add: edit.add,
        seenTotal: order.listTotal,
      ),
      done: AppLocalization.get(context, 'store_cart_edited'),
    );
  }

  /// "تعديل السعر" until "جاهز للتسليم": waiting for the customer's answer
  /// to the first price, the new one replaces it; once they agreed, it goes
  /// to them for a yes.
  Future<void> _changePrice(StoreOrderItem order) async {
    final agreed = order.status == StoreOrderStatus.preparing;
    final change = await showPriceChangeDialog(
      context,
      current: order.goodsPrice,
      max: StoreOrderService.maxGoodsPrice.toDouble(),
      infoKey: agreed
          ? 'store_price_change_agreed_info'
          : 'store_price_change_priced_info',
      infoTime: storeAnswerTimeText(context, _times.customerMinutes),
      sendKey: agreed
          ? 'store_price_change_send_ask'
          : 'store_price_change_send',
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
        !agreed
            ? 'store_price_change_done'
            : order.isPickup
            ? 'store_pickup_price_change_sent'
            : 'store_price_change_sent',
      ),
    );
  }

  /// The store cannot finish an order it is preparing: it says why.
  Future<void> _cancelPreparing(StoreOrderItem order) async {
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => const _RefuseDialog(cancelling: true),
    );
    if (reason == null || !mounted) return;
    await _run(
      order,
      () => _service.cancelPreparing(widget.token, order.id, reason: reason),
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

  /// «جاهز»: a delivery goes to the drivers; for «استلام من المحل» the
  /// customer is told to come, and the words say so.
  Future<void> _ready(StoreOrderItem order) async {
    final pickup = order.isPickup;
    String t(String key) => AppLocalization.get(context, key);
    if (order.isStoreDelivery) {
      // «طالع أوصّلها»: the customer is told the store is on its way.
      final going = await showAppConfirmDialog(
        context,
        title: t('store_own_ready_title'),
        message: t(
          'store_own_ready_body',
        ).replaceAll('{amount}', moneyNumber(order.pickupTotal)),
        confirmLabel: t('store_own_ready_button'),
      );
      if (!going || !mounted) return;
      await _run(
        order,
        () => _service.ready(widget.token, order.id),
        done: t('store_own_ready_done'),
      );
      return;
    }
    final confirmed = await showAppConfirmDialog(
      context,
      title: t(pickup ? 'store_pickup_ready_title' : 'store_order_ready_title'),
      message: t(pickup ? 'store_pickup_ready_body' : 'store_order_ready_body'),
      confirmLabel: t(
        pickup ? 'store_pickup_ready_button' : 'store_order_ready_button',
      ),
    );
    if (!confirmed || !mounted) return;
    await _run(
      order,
      () => _service.ready(widget.token, order.id),
      done: t(pickup ? 'store_pickup_ready_done' : 'store_order_ready_done'),
    );
  }

  /// «تم التسليم» of a pickup: the customer came, paid and took the order.
  /// It cannot be undone, so the store is asked first, with what it had to
  /// collect (and the insurance debt in it, booked on the store).
  Future<void> _pickedUp(StoreOrderItem order) async {
    String t(String key) => AppLocalization.get(context, key);
    final amount = moneyNumber(order.pickupTotal);
    final own = order.isStoreDelivery;
    final confirmed = await showAppConfirmDialog(
      context,
      title: t(own ? 'store_own_done_title' : 'store_pickup_done_title'),
      message: order.debtCharge > 0
          ? t(own ? 'store_own_done_body_debt' : 'store_pickup_done_body_debt')
                .replaceAll('{amount}', amount)
                .replaceAll('{debt}', moneyNumber(order.debtCharge))
          : t(
              own ? 'store_own_done_body' : 'store_pickup_done_body',
            ).replaceAll('{amount}', amount),
      confirmLabel: t('store_pickup_done_button'),
    );
    if (!confirmed || !mounted) return;
    await _run(
      order,
      () => _service.pickedUp(widget.token, order.id),
      done: t('store_pickup_done_toast'),
    );
  }

  /// «الزبون ما إجا» of a pickup, from an hour after ready: the order is
  /// cancelled. The server is the one that counts the hour; its answer is
  /// shown when it says it is too early.
  Future<void> _noShow(StoreOrderItem order) async {
    String t(String key) => AppLocalization.get(context, key);
    final own = order.isStoreDelivery;
    final confirmed = await showAppConfirmDialog(
      context,
      title: t(own ? 'store_own_no_show_title' : 'store_pickup_no_show_title'),
      message: t(own ? 'store_own_no_show_body' : 'store_pickup_no_show_body'),
      confirmLabel: t(
        own ? 'store_own_no_show_button' : 'store_pickup_no_show_button',
      ),
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    await _run(
      order,
      () => _service.noShow(widget.token, order.id),
      done: t(own ? 'store_own_no_show_toast' : 'store_pickup_no_show_toast'),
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

  /// «تأكيد الاسترجاع»: the code to give the driver, once the goods are
  /// back and the store paid them back their price.
  Future<void> _showReturnCode(StoreOrderItem order) async {
    String t(String key) => AppLocalization.get(context, key);
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        key: const Key('storeReturnCodeDialog'),
        title: Text(t('store_return_code_title')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(t('store_return_code_body')),
            const SizedBox(height: AppSpacing.md),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                SelectableText(
                  order.returnCode,
                  key: const Key('storeReturnCode'),
                  textDirection: TextDirection.ltr,
                  style: Theme.of(dialogContext).textTheme.headlineMedium
                      ?.copyWith(fontWeight: FontWeight.w800, letterSpacing: 8),
                ),
                CopyCodeButton(
                  key: const Key('storeReturnCodeCopy'),
                  code: order.returnCode,
                ),
              ],
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: Text(t('ok')),
          ),
        ],
      ),
    );
    if (mounted) await _loadAll();
  }

  /// «رفض الاسترجاع»: the goods stay with the driver.
  Future<void> _refuseReturn(StoreOrderItem order) async {
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'store_return_refuse_title'),
      message: AppLocalization.get(context, 'store_return_refuse_body'),
      confirmLabel: AppLocalization.get(context, 'store_return_refuse_button'),
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    await _run(
      order,
      () => _service.refuseReturn(widget.token, order.id),
      done: AppLocalization.get(context, 'store_return_refuse_done'),
    );
  }

  String _tabLabel(BuildContext context, StoreOrderTab tab) {
    final newCount = _lists[StoreOrderTab.newOrders];
    final label = AppLocalization.get(context, switch (tab) {
      StoreOrderTab.newOrders => 'store_orders_tab_new',
      StoreOrderTab.preparing => 'store_orders_tab_preparing',
      StoreOrderTab.withDriver => 'store_orders_tab_with_driver',
      StoreOrderTab.pickup => 'store_pickup_tab',
      StoreOrderTab.ownDelivery => 'store_own_tab',
      StoreOrderTab.past => 'store_orders_tab_past',
    });
    final count = switch (tab) {
      StoreOrderTab.newOrders => newCount?.pending ?? 0,
      StoreOrderTab.preparing => newCount?.preparing ?? 0,
      StoreOrderTab.withDriver => newCount?.withDriver ?? 0,
      StoreOrderTab.pickup => newCount?.pickup ?? 0,
      StoreOrderTab.ownDelivery => newCount?.ownDelivery ?? 0,
      StoreOrderTab.past => 0,
    };
    return count > 0 ? '$label ($count)' : label;
  }

  /// The order tabs, and over them «طلبات الزبائن» / «طلباتي من السائقين»
  /// when the store may order drivers.
  PreferredSizeWidget _bottom(BuildContext context) {
    final tabs = TabBar(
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
    );
    if (widget.onRequestDriver == null) return tabs;
    String t(String key) => AppLocalization.get(context, key);
    return PreferredSize(
      preferredSize: Size.fromHeight(
        60 + (_drivers ? 0 : tabs.preferredSize.height),
      ),
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              AppSpacing.md,
              AppSpacing.xs,
              AppSpacing.md,
              AppSpacing.sm,
            ),
            child: SizedBox(
              width: double.infinity,
              child: SegmentedButton<bool>(
                key: const Key('storeOrdersSection'),
                showSelectedIcon: false,
                segments: [
                  ButtonSegment(
                    value: false,
                    icon: const Icon(Icons.storefront_outlined),
                    label: Text(
                      t('store_orders_section_customers'),
                      key: const Key('storeOrdersSection-customers'),
                    ),
                  ),
                  ButtonSegment(
                    value: true,
                    icon: const Icon(Icons.delivery_dining_outlined),
                    label: Text(
                      t('store_orders_section_drivers'),
                      key: const Key('storeOrdersSection-drivers'),
                    ),
                  ),
                ],
                selected: {_drivers},
                onSelectionChanged: (value) =>
                    setState(() => _drivers = value.first),
              ),
            ),
          ),
          if (!_drivers) tabs,
        ],
      ),
    );
  }

  /// «طلباتي من السائقين»: the store's own orders to drivers, followed as a
  /// customer follows theirs, and «اطلب سائق» under them.
  Widget _driverOrders(BuildContext context) {
    return SafeArea(
      child: Column(
        children: [
          Expanded(
            child: MyOrdersScreen(
              key: ValueKey('storeDirectOrders-$_driversRound'),
              token: widget.token,
              embedded: true,
              emptyHintKey: 'store_direct_orders_empty',
            ),
          ),
          Padding(
            padding: const EdgeInsetsDirectional.all(AppSpacing.md),
            child: SizedBox(
              width: double.infinity,
              child: OutlinedButton.icon(
                key: const Key('storeDirectOrderButton'),
                onPressed: () async {
                  await widget.onRequestDriver?.call();
                  if (mounted) setState(() => _driversRound++);
                },
                icon: const Icon(Icons.add),
                label: Text(
                  AppLocalization.get(context, 'store_direct_order_row'),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => NewOrderSeenOnTouch(
    kind: 'store_order',
    shown: () => !_drivers && _tabs.index == StoreOrderTab.newOrders.index,
    asked: () => _rounds[StoreOrderTab.newOrders] ?? 0,
    loaded: () => _newOrdersLoaded,
    child: _screen(context),
  );

  Widget _screen(BuildContext context) {
    trackListItems(null);
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_orders_title')),
        actions: [
          if (_open != null)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: AppSpacing.md),
              child: Center(
                child: AppStatusChip(
                  key: const Key('storeOpenChip'),
                  label: AppLocalization.get(
                    context,
                    _open! ? 'shop_open' : 'shop_closed',
                  ),
                  tone: _open! ? AppTone.success : AppTone.neutral,
                  icon: _open! ? Icons.storefront : Icons.lock_outline,
                ),
              ),
            ),
        ],
        bottom: _bottom(context),
      ),
      body: _drivers
          ? _driverOrders(context)
          : SafeArea(
              child: Column(
                children: [
                  _todayStrip(context),
                  Expanded(
                    child: TabBarView(
                      controller: _tabs,
                      children: [
                        for (final tab in StoreOrderTab.values)
                          _tabBody(context, tab),
                      ],
                    ),
                  ),
                ],
              ),
            ),
    );
  }

  /// Today at a glance: the orders the customers agreed to and their sales.
  Widget _todayStrip(BuildContext context) {
    final counts = _lists[StoreOrderTab.newOrders];
    if (counts == null) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    Widget figure(Key key, String label, String value, IconData icon) =>
        Expanded(
          child: Semantics(
            container: true,
            label: '$label: $value',
            excludeSemantics: true,
            child: Row(
              key: key,
              children: [
                Icon(icon, size: AppSizes.iconSm, color: scheme.primary),
                const SizedBox(width: AppSpacing.xs),
                Flexible(
                  child: Text(
                    label,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                const SizedBox(width: AppSpacing.xs),
                Text(
                  value,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
          ),
        );
    return Container(
      key: const Key('storeTodayStrip'),
      width: double.infinity,
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.lg,
        vertical: AppSpacing.sm,
      ),
      color: scheme.surfaceContainerLow,
      child: Row(
        children: [
          figure(
            const Key('storeTodayOrders'),
            AppLocalization.get(context, 'store_today_orders'),
            '${counts.todayOrders}',
            Icons.receipt_long_outlined,
          ),
          const SizedBox(width: AppSpacing.md),
          figure(
            const Key('storeTodaySales'),
            AppLocalization.get(context, 'store_today_sales'),
            moneyText(counts.todaySales),
            Icons.payments_outlined,
          ),
        ],
      ),
    );
  }

  /// On the new tab: "you have n being prepared", which opens that tab.
  Widget? _preparingLink(BuildContext context, StoreOrderList list) {
    if (list.preparing <= 0) return null;
    final scheme = Theme.of(context).colorScheme;
    return Card(
      margin: EdgeInsetsDirectional.zero,
      child: InkWell(
        key: const Key('storePreparingLink'),
        borderRadius: BorderRadius.circular(AppRadius.md),
        onTap: () => _tabs.animateTo(StoreOrderTab.preparing.index),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: AppSpacing.md,
              vertical: AppSpacing.sm,
            ),
            child: Row(
              children: [
                Icon(Icons.soup_kitchen_outlined, color: scheme.primary),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    AppLocalization.get(
                      context,
                      'store_orders_preparing_link',
                    ).replaceAll('{n}', '${list.preparing}'),
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                Icon(
                  Directionality.of(context) == TextDirection.rtl
                      ? Icons.chevron_left
                      : Icons.chevron_right,
                  color: scheme.onSurfaceVariant,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// The empty new tab says why: open and waiting, or closed (with a way
  /// to open).
  Widget _emptyNew(BuildContext context) {
    final open = _open;
    if (open == null) {
      return AppEmptyState(
        title: AppLocalization.get(context, 'store_orders_empty_new'),
        icon: Icons.receipt_long_outlined,
      );
    }
    if (open) {
      return AppEmptyState(
        key: const Key('storeEmptyOpen'),
        title: AppLocalization.get(context, 'store_orders_empty_new_open'),
        message: AppLocalization.get(
          context,
          'store_orders_empty_new_open_body',
        ),
        icon: Icons.notifications_active_outlined,
      );
    }
    return AppEmptyState(
      key: const Key('storeEmptyClosed'),
      title: AppLocalization.get(context, 'store_orders_empty_new_closed'),
      icon: Icons.lock_outline,
      action: FilledButton.icon(
        key: const Key('storeOpenNow'),
        onPressed: _opening ? null : _openStore,
        icon: const Icon(Icons.storefront),
        label: Text(AppLocalization.get(context, 'store_open_now')),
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
    final link = tab == StoreOrderTab.newOrders
        ? _preparingLink(context, list)
        : null;
    return RefreshIndicator(
      onRefresh: () => Future.wait([_load(tab), _loadOpen()]),
      child: orders.isEmpty
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              children: [
                ?link,
                const SizedBox(height: AppSpacing.xxl),
                if (tab == StoreOrderTab.newOrders)
                  _emptyNew(context)
                else
                  AppEmptyState(
                    title: AppLocalization.get(context, switch (tab) {
                      StoreOrderTab.newOrders => 'store_orders_empty_new',
                      StoreOrderTab.preparing => 'store_orders_empty_preparing',
                      StoreOrderTab.withDriver =>
                        'store_orders_empty_with_driver',
                      StoreOrderTab.pickup => 'store_pickup_tab_empty',
                      StoreOrderTab.ownDelivery => 'store_own_tab_empty',
                      StoreOrderTab.past => 'store_orders_empty_past',
                    }),
                    icon: Icons.receipt_long_outlined,
                  ),
              ],
            )
          : ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              itemCount: orders.length + (link == null ? 0 : 1),
              separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.md),
              itemBuilder: (context, index) {
                if (link != null) {
                  if (index == 0) return link;
                  index -= 1;
                }
                return _orderCard(context, orders[index]);
              },
            ),
    );
  }

  /// "إبلاغ" about the order's customer or its driver, the ID filled in.
  Widget _reportMenu(BuildContext context, StoreOrderItem order) {
    return PopupMenuButton<String>(
      key: Key('storeOrderMore-${order.id}'),
      tooltip: AppLocalization.get(context, 'store_order_report'),
      icon: const Icon(Icons.more_vert),
      onSelected: (type) => openStoreReport(
        context,
        token: widget.token,
        type: type,
        publicId: type == 'driver'
            ? order.driverPublicId
            : order.customerPublicId,
        service: widget.reportService,
      ),
      itemBuilder: (menuContext) => [
        if (order.customerPublicId.isNotEmpty)
          PopupMenuItem(
            key: Key('storeOrderReportCustomer-${order.id}'),
            value: 'user',
            child: ListTile(
              contentPadding: EdgeInsetsDirectional.zero,
              leading: const Icon(Icons.flag_outlined),
              title: Text(
                AppLocalization.get(menuContext, 'store_order_report_customer'),
              ),
            ),
          ),
        if (order.driverPublicId.isNotEmpty)
          PopupMenuItem(
            key: Key('storeOrderReportDriver-${order.id}'),
            value: 'driver',
            child: ListTile(
              contentPadding: EdgeInsetsDirectional.zero,
              leading: const Icon(Icons.flag_outlined),
              title: Text(
                AppLocalization.get(menuContext, 'store_order_report_driver'),
              ),
            ),
          ),
      ],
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
          // «استلام من المحل» has no delivery: waiting for the customer, or
          // handed to them.
          StoreOrderStatus.ready =>
            order.closedByStore
                ? storePickupStep(context, order)
                : storeDeliveryStep(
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
            label: t(
              order.pickupStage == StorePickupStage.noShow
                  ? (order.isStoreDelivery
                        ? 'store_own_stage_no_show'
                        : 'store_pickup_stage_no_show')
                  : switch (order.cancelledBy) {
                      'store' => 'store_order_past_cancelled_store',
                      'admin' => 'store_order_past_cancelled_admin',
                      _ => 'store_order_past_cancelled',
                    },
            ),
            icon: Icons.cancel_outlined,
            tone: AppTone.neutral,
          ),
          StoreOrderStatus.expired => (
            label:
                t(
                  order.expiredWaitingFor == 'customer'
                      ? 'store_order_past_expired_customer'
                      : 'store_order_past_expired_store',
                ).replaceAll(
                  '{time}',
                  storeAnswerTimeText(context, order.expiredMinutes),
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
                if (order.customerPublicId.isNotEmpty ||
                    order.driverPublicId.isNotEmpty)
                  _reportMenu(context, order),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            // «استلام من المحل»: said on the card in every step, so the store
            // knows before it prices and before it presses ready.
            if (order.isPickup) ...[
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: StoreOrderStepBadge(
                  key: Key('storeOrderPickupBadge-${order.id}'),
                  label: t('store_pickup_badge'),
                  icon: Icons.storefront_outlined,
                  tone: AppTone.info,
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
            ],
            // «بوصّلها أنا»: the store takes it itself, from its price on.
            if (order.isStoreDelivery) ...[
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: StoreOrderStepBadge(
                  key: Key('storeOrderOwnBadge-${order.id}'),
                  label: t('store_own_badge'),
                  icon: Icons.two_wheeler_rounded,
                  tone: AppTone.info,
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
            ],
            if (order.customerEditedAt != null &&
                order.status == StoreOrderStatus.pending) ...[
              Row(
                key: const Key('storeOrderCustomerEdited'),
                children: [
                  Icon(
                    Icons.edit_note,
                    size: 20,
                    color: theme.colorScheme.primary,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    t('store_order_customer_edited'),
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: theme.colorScheme.primary,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: AppSpacing.xs),
            ],
            if (order.isCart && order.cartLines.isNotEmpty)
              StoreCartLinesView(order: order)
            else
              Text(order.description, style: theme.textTheme.bodyLarge),
            if (price != null) ...[
              const SizedBox(height: AppSpacing.sm),
              Text(
                '${t('store_order_goods_price')}: ${moneyText(price)}',
                style: theme.textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (order.discount > 0)
                Text(
                  t(
                    'store_cart_discount_given',
                  ).replaceAll('{amount}', moneyNumber(order.discount)),
                  key: Key('storeOrderDiscount-${order.id}'),
                  style: theme.textTheme.bodyMedium,
                ),
              // A pickup: the store collects the insurance and an earlier
              // insurance debt itself, each on its own line, and the total.
              // Not on one that ended with no sale (cancelled, «الزبون ما
              // إجا», unanswered): nothing was collected, nothing is owed.
              if (order.closedByStore) ...[
                if (!order.pickupUnsold) ...[
                  const SizedBox(height: AppSpacing.xs),
                  StorePickupCollectLines(order: order),
                ],
              ] else if (order.insuranceFee > 0)
                Text(
                  t('insurance_store_note')
                      .replaceFirst(
                        '%s',
                        moneyNumber(price + order.insuranceFee),
                      )
                      .replaceFirst('%s', moneyNumber(order.insuranceFee)),
                  key: Key('storeOrderInsurance-${order.id}'),
                  style: theme.textTheme.bodySmall,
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
              PendingPriceBox(
                key: Key('storeOrderPriceChangePending-${order.id}'),
                price: order.priceChange!.goodsPrice,
                expiresAt: order.priceChange!.expiresAt,
                // The button it holds back, by its name on this card.
                bodyKey: order.isPickup
                    ? 'store_pickup_price_change_waiting_body'
                    : 'store_price_change_waiting_body',
              ),
            ],
            if (order.status == StoreOrderStatus.refused &&
                order.refuseReason.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.xs),
              Text('${t('store_order_reason')}: ${order.refuseReason}'),
            ],
            if (order.status == StoreOrderStatus.cancelled &&
                order.cancelReason.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.xs),
              Text('${t('store_order_reason')}: ${order.cancelReason}'),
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
            // A pickup has no driver to call the customer: the store does
            // (the owner, 2026-12-23), from the agreed price until it closes.
            if (order.closedByStore && order.customerPhone.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.md),
              StoreContactCard(
                key: Key('storeOrderCustomer-${order.id}'),
                icon: Icons.person_outline,
                title: t(
                  order.isStoreDelivery
                      ? 'store_own_contact_customer'
                      : 'store_pickup_contact_customer',
                ),
                name: order.customerName,
                phone: order.customerPhone,
                callLabel: t('store_pickup_call_customer'),
              ),
            ],
            // Its own delivery, until it closes: where to take it.
            if (order.isStoreDelivery &&
                (order.status == StoreOrderStatus.preparing ||
                    order.waitingForCustomer)) ...[
              const SizedBox(height: AppSpacing.sm),
              StoreOwnDeliveryAddress(
                key: Key('storeOrderOwnAddress-${order.id}'),
                order: order,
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
              // More of this store's orders with the same driver (up to 3,
              // the owner 2026-12-20): a label on each bag.
              if (order.driverOrdersHere > 1 && order.orderId != null) ...[
                const SizedBox(height: AppSpacing.sm),
                StoreBatchNote(
                  key: Key('storeOrderBatch-${order.id}'),
                  icon: Icons.sell_outlined,
                  text: t('store_driver_orders_here')
                      .replaceFirst('%d', '${order.driverOrdersHere}')
                      .replaceFirst(
                        '%s',
                        storeBagLabel(order.orderId!, order.customerName),
                      ),
                ),
              ],
            ],
            // The driver on the way to pick it up: the map with the way and
            // the time of arrival (2026-12-18).
            if (order.deliveryStage == StoreDeliveryStage.driverOnWay &&
                (order.orderId ?? '').isNotEmpty) ...[
              const SizedBox(height: AppSpacing.sm),
              FilledButton.tonalIcon(
                key: Key('storeOrderTrackDriver-${order.id}'),
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => StoreDriverTrackingScreen(
                      token: widget.token,
                      orderId: order.orderId!,
                      driverName: order.driverName,
                      driverPhone: order.driverPhone,
                    ),
                  ),
                ),
                icon: const Icon(Icons.map_outlined),
                label: Text(t('store_track_driver')),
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
            if (storeOrderChatOpenFor(order) ||
                (chatSummary[order.id]?.total ?? 0) > 0) ...[
              const SizedBox(height: AppSpacing.md),
              StoreChatButton(
                key: Key('storeOrderChat-${order.id}'),
                label: t('store_chat_button_customer'),
                unread: chatSummary[order.id]?.unread ?? 0,
                open: storeOrderChatOpenFor(order),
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
                    child: order.isCart
                        // From the list: the price is known, one tap.
                        ? ElevatedButton.icon(
                            key: Key('storeOrderConfirm-${order.id}'),
                            onPressed: busy ? null : () => _confirm(order),
                            icon: const Icon(Icons.check_circle_outline),
                            label: Text(t('store_cart_confirm')),
                          )
                        : ElevatedButton.icon(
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
                      // Refusing in red, as every cancel button.
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Theme.of(context).colorScheme.error,
                        side: BorderSide(
                          color: Theme.of(context).colorScheme.error,
                          width: 2,
                        ),
                      ),
                      onPressed: busy ? null : () => _refuse(order),
                      icon: const Icon(Icons.close, size: 18),
                      label: Text(t('store_order_refuse')),
                    ),
                  ),
                ],
              ),
              if (order.isCart) ...[
                const SizedBox(height: AppSpacing.xs),
                OutlinedButton.icon(
                  key: Key('storeOrderEditCart-${order.id}'),
                  onPressed: busy ? null : () => _editCart(order),
                  icon: const Icon(Icons.edit_note_outlined),
                  label: Text(t('store_cart_edit')),
                ),
              ],
            ],
            // With a return code: the store takes the goods back and gives
            // the driver the code, or refuses them.
            if (order.deliveryStage == StoreDeliveryStage.returning &&
                order.returnCode.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.md),
              SizedBox(
                height: 48,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(
                      flex: 3,
                      child: ElevatedButton.icon(
                        key: Key('storeReturnConfirm-${order.id}'),
                        onPressed: busy ? null : () => _showReturnCode(order),
                        icon: const Icon(Icons.assignment_return_outlined),
                        label: Text(t('store_return_confirm_button')),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      flex: 2,
                      child: OutlinedButton.icon(
                        key: Key('storeReturnRefuse-${order.id}'),
                        onPressed: busy ? null : () => _refuseReturn(order),
                        icon: const Icon(Icons.block, size: 18),
                        label: Text(t('store_return_refuse_button')),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            // An older driver app: the store confirms without a code.
            if (order.deliveryStage == StoreDeliveryStage.returning &&
                order.returnCode.isEmpty) ...[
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
            // «استلام من المحل», ready: the customer came and paid, or (from
            // an hour after ready) did not come.
            if (order.waitingForCustomer) ...[
              const SizedBox(height: AppSpacing.md),
              SizedBox(
                height: 48,
                child: ElevatedButton.icon(
                  key: Key('storeOrderPickedUp-${order.id}'),
                  onPressed: busy ? null : () => _pickedUp(order),
                  icon: const Icon(Icons.task_alt),
                  label: Text(t('store_pickup_done_button')),
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              StorePickupNoShowGate(
                key: Key('storeOrderNoShowGate-${order.id}'),
                allowedAt: order.noShowAllowedAt,
                serverAhead: _serverAhead,
                onPressed: busy ? null : () => _noShow(order),
                labelKey: order.isStoreDelivery
                    ? 'store_own_no_show_button'
                    : 'store_pickup_no_show_button',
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
                        label: Text(
                          t(
                            order.isStoreDelivery
                                ? 'store_own_ready_button'
                                : order.isPickup
                                ? 'store_pickup_ready_button'
                                : 'store_order_ready_button',
                          ),
                        ),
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
              const SizedBox(height: AppSpacing.xs),
              Align(
                alignment: AlignmentDirectional.centerEnd,
                child: TextButton.icon(
                  key: Key('storeOrderCancelPreparing-${order.id}'),
                  style: TextButton.styleFrom(
                    foregroundColor: scheme.error,
                    minimumSize: const Size(48, 48),
                  ),
                  onPressed: busy ? null : () => _cancelPreparing(order),
                  icon: const Icon(Icons.cancel_outlined, size: 18),
                  label: Text(t('store_order_cancel_preparing')),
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
    StoreDeliveryStage.keptByDriver => (
      label: t('store_delivery_kept_by_driver'),
      icon: Icons.block,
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

/// The badge of a ready «استلام من المحل» order: waiting for the customer
/// to come, or handed to them.
({String label, IconData icon, AppTone tone}) storePickupStep(
  BuildContext context,
  StoreOrderItem order,
) {
  String t(String key) => AppLocalization.get(context, key);
  final own = order.isStoreDelivery;
  return order.pickupStage == StorePickupStage.handedOver
      ? (
          label: t(own ? 'store_own_stage_done' : 'store_pickup_stage_done'),
          icon: Icons.check_circle_outline,
          tone: AppTone.success,
        )
      : (
          label: t(
            own ? 'store_own_stage_on_way' : 'store_pickup_stage_waiting',
          ),
          icon: own ? Icons.two_wheeler_rounded : Icons.hourglass_top_outlined,
          tone: AppTone.warning,
        );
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
          CopyCodeButton(
            key: const Key('storeHandoverCodeCopy'),
            code: code,
            color: style.foreground,
          ),
        ],
      ),
    );
  }
}

/// What the store sent from the price window: the goods price, and its own
/// delivery price when it picked «بوصّلها أنا» (null: a driver).
typedef _PriceAnswer = ({double price, double? fee});

/// The goods price the store writes when it accepts an order.
class _GoodsPriceDialog extends StatefulWidget {
  /// «وقت التحضير» (the owner, 2026-12-18): the choice stays in it.
  final StorePrepChoice prep;

  /// «استلام من المحل»: the customer pays the store, not a driver.
  final bool pickup;

  /// «بوصّلها أنا» may be picked for this order.
  final bool ownDelivery;
  final OwnDeliveryCommission? ownCommission;

  const _GoodsPriceDialog({
    required this.prep,
    this.pickup = false,
    this.ownDelivery = false,
    this.ownCommission,
  });

  @override
  State<_GoodsPriceDialog> createState() => _GoodsPriceDialogState();
}

class _GoodsPriceDialogState extends State<_GoodsPriceDialog> {
  final _formKey = GlobalKey<FormState>();
  final _price = TextEditingController();
  final _own = ValueNotifier(false);
  final _fee = TextEditingController();

  @override
  void dispose() {
    _price.dispose();
    _own.dispose();
    _fee.dispose();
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
    final price = parse(_price.text);
    if (price == null) return;
    final own = widget.ownDelivery && _own.value;
    Navigator.pop<_PriceAnswer>(context, (
      price: price,
      fee: own ? parseStoreDeliveryFee(_fee.text) : null,
    ));
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    return AlertDialog(
      title: Text(t('store_order_price_title')),
      content: SingleChildScrollView(
        child: Form(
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
                t(
                  widget.pickup
                      ? 'store_pickup_price_note'
                      : 'store_order_price_note',
                ),
                key: const Key('storeOrderPriceNote'),
                style: Theme.of(context).textTheme.bodySmall,
              ),
              if (widget.ownDelivery) ...[
                const SizedBox(height: AppSpacing.md),
                OwnDeliveryChoice(
                  own: _own,
                  fee: _fee,
                  commission: widget.ownCommission,
                ),
              ],
              const SizedBox(height: AppSpacing.md),
              StorePrepPicker(notifier: widget.prep),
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
          key: const Key('storeOrderPriceSend'),
          onPressed: _submit,
          child: Text(t('store_order_price_send')),
        ),
      ],
    );
  }
}

/// Refusing an order, with an optional reason the customer reads.
/// Asks the store why: when refusing a new order (optional), or when
/// cancelling one it is preparing ([cancelling], required).
class _RefuseDialog extends StatefulWidget {
  const _RefuseDialog({this.cancelling = false});

  final bool cancelling;

  @override
  State<_RefuseDialog> createState() => _RefuseDialogState();
}

class _RefuseDialogState extends State<_RefuseDialog> {
  final _reason = TextEditingController();
  bool _tooShort = false;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  void _send() {
    final reason = _reason.text.trim();
    if (widget.cancelling && reason.length < 3) {
      setState(() => _tooShort = true);
      return;
    }
    Navigator.pop(context, reason);
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final scheme = Theme.of(context).colorScheme;
    return AlertDialog(
      title: Text(
        t(
          widget.cancelling
              ? 'store_order_cancel_preparing_title'
              : 'store_order_refuse_title',
        ),
      ),
      content: TextField(
        key: const Key('storeOrderRefuseReason'),
        controller: _reason,
        maxLength: StoreOrderService.maxRefuseReasonLength,
        maxLines: 2,
        decoration: InputDecoration(
          hintText: t(
            widget.cancelling
                ? 'store_order_cancel_preparing_hint'
                : 'store_order_refuse_hint',
          ),
          errorText: _tooShort
              ? t('store_order_cancel_preparing_required')
              : null,
        ),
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
          onPressed: _send,
          child: Text(
            t(
              widget.cancelling
                  ? 'store_order_cancel_preparing'
                  : 'store_order_refuse',
            ),
          ),
        ),
      ],
    );
  }
}

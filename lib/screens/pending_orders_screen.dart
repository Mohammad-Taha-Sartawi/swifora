import 'package:flutter/material.dart';
import '../models/provider_stats.dart';
import '../widgets/new_order_seen_on_touch.dart';
import '../widgets/store_batch_parts.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'dart:async';
import '../services/poll_gate.dart';
import '../bloc/offer/offer_bloc.dart';
import '../bloc/app/app_bloc.dart';
import '../services/responsive.dart';
import '../services/location_catalog.dart';
import '../services/localization_service.dart';
import '../services/provider_service.dart';
import '../services/socket_service.dart';
import '../models/user_model.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_phone_link.dart';
import '../widgets/order_card_parts.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/rating_summary_bar.dart';
import '../widgets/ui/governorate_scope_warning.dart';
import 'submit_offer_screen.dart';
import '../services/list_screen_navigation.dart';
import '../services/live_refresh.dart';
import '../services/error_text.dart';
import '../widgets/ui/private_car_warning.dart';

class PendingOrdersScreen extends StatefulWidget {
  final List<Map<String, dynamic>> orders;
  final String token;
  final UserModel? user;
  final VoidCallback? onRefresh;
  const PendingOrdersScreen({
    super.key,
    required this.orders,
    required this.token,
    this.user,
    this.onRefresh,
  });

  @override
  State<PendingOrdersScreen> createState() => _PendingOrdersScreenState();
}

class _PendingOrdersScreenState extends State<PendingOrdersScreen>
    with ListScreenNavigation, LiveRefresh {
  final ProviderService _providerService = ProviderService();

  late final List<Map<String, dynamic>> _orders = List.of(widget.orders);
  StreamSubscription? _offerAcceptedSub;
  StreamSubscription? _offerNotSelectedSub;
  StreamSubscription? _newOrderSub;
  Timer? _cooldownTimer;
  Timer? _refreshTimer;
  final PollGate _poll = PollGate();
  bool _refreshing = false;

  /// Asked for again during a load: that load may miss what came since.
  bool _refreshAgain = false;

  /// The loads are numbered: the last one sent, and the one on the screen
  /// (NewOrderSeenOnTouch).
  int _asked = 0;
  int _loaded = 0;
  DateTime? _cooldownUntil;

  /// Orders of one store already with the driver, none picked up: the list
  /// holds only that store's orders (up to 3, the owner 2026-12-20).
  StoreBatch? _storeBatch;
  bool get _batchActive => _storeBatch?.open == true;

  bool get _cooldownActive {
    final until = _cooldownUntil;
    return until != null && until.isAfter(DateTime.now());
  }

  int get _cooldownSeconds {
    final until = _cooldownUntil;

    if (until == null) {
      return 0;
    }

    final seconds = until.difference(DateTime.now()).inSeconds;
    return seconds > 0 ? seconds : 0;
  }

  @override
  void initState() {
    super.initState();

    _loadCooldown();
    _refreshOrders();
    _refreshTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (_poll.shouldRun(context)) _refreshOrders();
    });
    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && _cooldownActive) {
        setState(() {});
      }
    });

    _newOrderSub = SocketService.instance.onNewOrder.listen((_) {
      _refreshOrders();
    });

    _offerAcceptedSub = SocketService.instance.onOfferAccepted.listen((_) {
      if (!mounted) {
        return;
      }

      setState(() => _orders.clear());
      widget.onRefresh?.call();
    });

    _offerNotSelectedSub = SocketService.instance.onOfferNotSelected.listen((
      data,
    ) {
      if (!mounted) {
        return;
      }

      final orderId = data['orderId']?.toString();
      if (orderId == null || orderId.isEmpty) {
        return;
      }

      setState(
        () =>
            _orders.removeWhere((order) => order['_id']?.toString() == orderId),
      );
      widget.onRefresh?.call();
    });
  }

  @override
  void dispose() {
    _cooldownTimer?.cancel();
    _refreshTimer?.cancel();
    _offerAcceptedSub?.cancel();
    _offerNotSelectedSub?.cancel();
    _newOrderSub?.cancel();
    super.dispose();
  }

  /// Back in the app, or connected again: what arrived meanwhile.
  @override
  Future<void> refreshLive() => _refreshOrders();

  Future<void> _refreshOrders({bool userInitiated = false}) async {
    if (_refreshing) {
      _refreshAgain = true;
      return;
    }
    _refreshing = true;
    final number = ++_asked;

    try {
      final orders = await _providerService.getPendingOrders(widget.token);
      if (!mounted) return;

      setState(() {
        _orders
          ..clear()
          ..addAll(orders);
        _loaded = number;
      });
    } catch (_) {
      // Keep the current list; the next refresh or pull-to-refresh retries.
      if (userInitiated && mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'refresh_failed'),
        );
      }
    } finally {
      _refreshing = false;
    }
    if (_refreshAgain && mounted) {
      _refreshAgain = false;
      await _refreshOrders();
    }
  }

  Future<void> _loadCooldown() async {
    try {
      final stats = await _providerService.getStats(widget.token);

      if (!mounted) {
        return;
      }

      setState(() {
        _cooldownUntil = DateTime.tryParse(stats.offerCooldownUntil ?? '');
        _storeBatch = stats.storeBatch;
      });
    } catch (_) {}
  }

  void _showCooldownMessage() {
    AppFeedback.warning(
      context,
      '${AppLocalization.get(context, 'offer_cooldown_active')} - '
      '${AppLocalization.get(context, 'cooldown_remaining').replaceAll('%d', '$_cooldownSeconds')}',
    );
  }

  /// «طلبات جديدة من …»: the driver already has orders of this store.
  Widget _buildStoreBatchBanner(BuildContext context) {
    final batch = _storeBatch!;
    final store = batch.displayName;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: StoreBatchNote(
        key: const Key('storeBatchListBanner'),
        icon: Icons.storefront_outlined,
        text:
            '${AppLocalization.get(context, 'store_batch_list_title').replaceFirst('%s', store)}\n'
            '${AppLocalization.get(context, 'store_batch_list_body').replaceFirst('%1', '${batch.count}').replaceFirst('%2', '${batch.max}')}',
      ),
    );
  }

  Widget _buildCooldownBanner(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;

    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: scheme.errorContainer,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: scheme.error.withValues(alpha: 0.4)),
      ),
      child: Row(
        children: [
          Icon(Icons.timer_off_outlined, color: scheme.onErrorContainer),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  AppLocalization.get(context, 'offer_cooldown_active'),
                  style: TextStyle(
                    color: scheme.onErrorContainer,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  AppLocalization.get(
                    context,
                    'cooldown_remaining',
                  ).replaceAll('%d', '$_cooldownSeconds'),
                  style: TextStyle(
                    color: scheme.onErrorContainer,
                    fontSize: 12,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  bool _isOutsideArea(Map<String, dynamic> order) {
    final user = widget.user;
    if (user == null) return false;

    final driverArea = user.area.trim();
    final orderArea = (order['area'] ?? '').toString().trim();
    if (driverArea.isEmpty || orderArea.isEmpty || driverArea == orderArea) {
      return false;
    }

    final driverGovernorate = user.governorate.trim();
    final orderGovernorate = (order['governorate'] ?? '').toString().trim();
    if (driverGovernorate.isNotEmpty && orderGovernorate.isNotEmpty) {
      return driverGovernorate == orderGovernorate;
    }
    return true;
  }

  String _outsideAreaMessage(Map<String, dynamic> order) {
    final user = widget.user;
    final orderArea = (order['area'] ?? '').toString().trim();
    final orderGovernorate = (order['governorate'] ?? '').toString().trim();
    final governorate = orderGovernorate.isNotEmpty
        ? orderGovernorate
        : (user?.governorate.trim().isNotEmpty == true
              ? user!.governorate.trim()
              : (user?.area.trim().isNotEmpty == true
                    ? user!.area.trim()
                    : AppLocalization.get(context, 'your_governorate')));
    final driverArea = user?.area.trim().isNotEmpty == true
        ? user!.area.trim()
        : AppLocalization.get(context, 'area_region');

    return AppLocalization.get(context, 'governorate_outside_area_message')
        .replaceFirst('%s', LocationCatalog.localize(context, orderArea))
        .replaceFirst('%s', LocationCatalog.localize(context, governorate))
        .replaceFirst('%s', LocationCatalog.localize(context, driverArea));
  }

  Widget _buildOutsideAreaBanner(
    BuildContext context,
    Map<String, dynamic> order,
  ) {
    final tone = appToneStyle(context, AppTone.warning);

    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: tone.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.warning_amber_rounded, color: tone.foreground, size: 22),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  AppLocalization.get(
                    context,
                    'governorate_outside_area_title',
                  ),
                  style: TextStyle(
                    color: tone.foreground,
                    fontWeight: FontWeight.bold,
                    fontSize: 13,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  _outsideAreaMessage(order),
                  style: TextStyle(
                    color: tone.foreground,
                    fontSize: 12,
                    height: 1.45,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _openSubmitOffer(
    String orderId,
    Map<String, dynamic> order,
  ) async {
    if (_cooldownActive) {
      _showCooldownMessage();
      return;
    }

    if (_isOutsideArea(order)) {
      final proceed = await showGovernorateScopeWarning(
        context,
        title: AppLocalization.get(context, 'governorate_outside_area_title'),
        message: _outsideAreaMessage(order),
        note: AppLocalization.get(context, 'governorate_outside_area_note'),
        confirmLabel: AppLocalization.get(
          context,
          'governorate_outside_area_confirm',
        ),
      );
      if (!proceed || !mounted) return;
    }

    // A private car and a ride: «احذر» first (the owner, 2026-12-21).
    if (!await confirmPrivateCarRide(context, order) || !mounted) return;

    final submitted = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider(
          create: (_) => OfferBloc(),
          child: SubmitOfferScreen(
            token: widget.token,
            orderId: orderId,
            order: order,
          ),
        ),
      ),
    );

    if (!mounted || submitted != true) {
      return;
    }

    setState(() {
      _orders.removeWhere((order) => order['_id']?.toString() == orderId);
    });

    widget.onRefresh?.call();
    await _loadCooldown();
  }

  Future<void> _rejectOrder(String orderId) async {
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'reject_order'),
      message: AppLocalization.get(context, 'reject_order_confirm'),
      confirmLabel: AppLocalization.get(context, 'confirm'),
      cancelLabel: AppLocalization.get(context, 'cancel'),
      destructive: true,
    );

    if (!confirmed || !mounted) {
      return;
    }

    try {
      await _providerService.rejectOrder(widget.token, orderId);

      if (!mounted) {
        return;
      }

      setState(() {
        _orders.removeWhere((order) => order['_id']?.toString() == orderId);
      });

      widget.onRefresh?.call();

      AppFeedback.info(context, AppLocalization.get(context, 'order_rejected'));
    } catch (error) {
      if (!mounted) {
        return;
      }

      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  /// A new order, read from top to bottom (the owner, 2026-12-08): what it
  /// is, the way from pick-up to delivery, what was asked for, the goods
  /// price to collect, the customer, then "تقديم عرض سعر" / "رفض".
  Widget _buildOrderCard(BuildContext context, Map<String, dynamic> o) {
    final scheme = Theme.of(context).colorScheme;
    final id = o['_id']?.toString() ?? '';
    final phone = (o['phone'] ?? '').toString();
    final outsideArea = _isOutsideArea(o);
    final goodsPrice = OrderCardParts.goodsPriceOf(o);

    return Card(
      key: Key('pendingOrder:$id'),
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
            OrderCardHeader(order: o),
            if (outsideArea) ...[
              const SizedBox(height: 12),
              _buildOutsideAreaBanner(context, o),
            ],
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
            // Who it is for, and how other drivers rated them.
            OrderPersonRow.customerOf(
              context,
              o,
              below: RatingSummaryBar.fromSummary(
                o['customerRatingSummary'],
                key: const Key('customerRatingBar'),
                positiveLabelKey: 'positive_ratings_by_drivers',
                noRatingsKey: 'customer_no_ratings',
              ),
              contact: phone.isNotEmpty
                  ? AppPhoneLink(phone: phone)
                  : Text(
                      AppLocalization.get(context, 'hidden_phone'),
                      style: TextStyle(color: scheme.onSurfaceVariant),
                    ),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: SizedBox(
                    height: 50,
                    child: ElevatedButton.icon(
                      key: Key('submitOffer:$id'),
                      onPressed: () => _openSubmitOffer(id, o),
                      icon: const Icon(Icons.local_offer_outlined, size: 20),
                      label: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          AppLocalization.get(context, 'submit_offer_btn'),
                          maxLines: 1,
                          style: const TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 15,
                          ),
                        ),
                      ),
                      style: ElevatedButton.styleFrom(
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                SizedBox(
                  height: 50,
                  child: OutlinedButton.icon(
                    key: Key('rejectOrder:$id'),
                    onPressed: () => _rejectOrder(id),
                    icon: const Icon(Icons.close, size: 20),
                    label: Text(
                      AppLocalization.get(context, 'reject_order'),
                      maxLines: 1,
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: scheme.error,
                      side: BorderSide(color: scheme.error, width: 1.5),
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  @override
  String get listScreenTag => 'driver:new_orders';

  @override
  Widget build(BuildContext context) => NewOrderSeenOnTouch(
    kind: 'order',
    asked: () => _asked,
    loaded: () => _loaded,
    child: _screen(context),
  );

  Widget _screen(BuildContext context) {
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
            AppLocalization.get(context, 'new_orders_title'),
            style: TextStyle(
              color: scheme.onSurface,
              fontWeight: FontWeight.bold,
            ),
          ),
          centerTitle: true,
          leading: IconButton(
            icon: Icon(Icons.arrow_back, color: scheme.onSurface),
            onPressed: () => Navigator.pop(context),
          ),
        ),
        body: SafeArea(
          top: false,
          child: RefreshIndicator(
            onRefresh: () async {
              await _refreshOrders(userInitiated: true);
              await _loadCooldown();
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
                                  Icons.inbox_outlined,
                                  size: 48,
                                  color: scheme.onSurfaceVariant,
                                ),
                                const SizedBox(height: 12),
                                Text(
                                  AppLocalization.get(context, 'no_new_orders'),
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
                        itemCount:
                            _orders.length +
                            (_cooldownActive ? 1 : 0) +
                            (_batchActive ? 1 : 0),
                        itemBuilder: (context, index) {
                          var at = index;
                          if (_batchActive) {
                            if (at == 0) return _buildStoreBatchBanner(context);
                            at -= 1;
                          }
                          if (_cooldownActive) {
                            if (at == 0) return _buildCooldownBanner(context);
                            at -= 1;
                          }
                          return _buildOrderCard(context, _orders[at]);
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

import 'package:flutter/material.dart';
import '../widgets/store_batch_parts.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'dart:async';
import '../services/live_refresh.dart';
import '../services/poll_gate.dart';
import '../services/provider_service.dart';
import '../services/error_text.dart';
import '../bloc/provider/provider_bloc.dart';
import '../bloc/provider/provider_event.dart';
import '../bloc/app/app_bloc.dart';
import '../services/responsive.dart';
import '../services/localization_service.dart';
import '../services/location_service.dart';
import '../services/delivery_location_sharing.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_busy_actions.dart';
import '../widgets/delivery_code_dialog.dart';
import '../widgets/store_report.dart';
import '../widgets/delivery_photo.dart';
import '../widgets/handover_code_dialog.dart';
import '../widgets/order_card_parts.dart';
import '../widgets/price_change.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/cannot_deliver_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_phone_link.dart';
import '../widgets/ui/app_stale_note.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';
import '../services/list_screen_navigation.dart';
import '../services/money.dart';
import '../services/order_chat_service.dart';
import 'driver_route_screen.dart';
import 'order_chat_screen.dart';
import '../widgets/ui/directions_button.dart';
import '../widgets/delivery_return_panel.dart';

class ProviderActiveOrdersScreen extends StatefulWidget {
  final String token;
  const ProviderActiveOrdersScreen({super.key, required this.token});
  @override
  State<ProviderActiveOrdersScreen> createState() =>
      _ProviderActiveOrdersScreenState();
}

class _ProviderActiveOrdersScreenState extends State<ProviderActiveOrdersScreen>
    with ListScreenNavigation, AppBusyActions, LiveRefresh {
  final ProviderService _service = ProviderService();
  List<Map<String, dynamic>>? _orders;
  bool _loading = true;
  String? _error;
  final List<StreamSubscription> _socketSubs = [];
  Timer? _locationTimer;
  // "I can't deliver" is limited per week; once used up it is hidden.
  bool _cannotDeliverAllowed = true;

  @override
  void initState() {
    super.initState();
    _loadOrders();
    _loadCannotDeliverStatus();
    _loadChatSummary();
    _socketSubs.add(
      SocketService.instance.onOrderChatMessage.listen(
        (_) => _loadChatSummary(),
      ),
    );
    _locationTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (mounted && (_orders?.isNotEmpty ?? false) && GpsSyncThrottle.take()) {
        LocationService.syncToBackend(widget.token);
      }
    });
    for (final stream in [
      SocketService.instance.onOfferAccepted,
      SocketService.instance.onOrderStatusChanged,
    ]) {
      _socketSubs.add(
        stream.listen((_) {
          if (mounted) _loadOrders();
        }),
      );
    }
    _socketSubs.add(
      SocketService.instance.onDeliveryConfirmationResult.listen((data) {
        if (!mounted) return;
        _loadOrders();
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
  }

  @override
  void dispose() {
    _locationTimer?.cancel();
    for (final subscription in _socketSubs) {
      subscription.cancel();
    }
    super.dispose();
  }

  @override
  Future<void> refreshLive() => Future.wait([
    _loadOrders(),
    _loadChatSummary(),
    _loadCannotDeliverStatus(),
  ]);

  /// Once a list is on screen a reload is silent, and one that fails keeps
  /// it (the driver needs the addresses and phones most where the network
  /// is weak), with the "not refreshed" line above.
  Future<void> _loadOrders() async {
    if (!mounted) return;
    if (_orders == null) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final orders = await _service.getMyOrders(widget.token);
      if (!mounted) return;
      setState(() {
        // Only orders under way. The server sends only these; older servers
        // sent the whole history, which left the list blank instead of empty
        // and kept location syncing with no delivery.
        _orders = orders.where(_isActive).toList();
        _error = null;
        _loading = false;
      });
      // On a delivery the location also goes out while the driver follows
      // directions in another app; it stops when none is left.
      DeliveryLocationSharing.instance.update(
        token: widget.token,
        onDelivery: _orders!.isNotEmpty,
        languageCode: AppLocalization.of(context),
      );
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = ErrorText.of(e);
        _loading = false;
      });
    }
  }

  static bool _isActive(Map<String, dynamic> order) =>
      order['status'] == 'accepted' || order['status'] == 'fulfilling';

  String _statusLabel(String? s) {
    switch (s) {
      case 'accepted':
        return AppLocalization.get(context, 'status_accepted');
      case 'fulfilling':
        return AppLocalization.get(context, 'status_fulfilling');
      case 'completed':
        return AppLocalization.get(context, 'status_completed');
      default:
        return s ?? '';
    }
  }

  AppTone _statusTone(String? s) {
    switch (s) {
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

  Future<void> _markFulfilling(
    String orderId, {
    Map<String, dynamic>? order,
  }) async {
    // A store order starts with the store's hand-over code.
    if (order != null && order['storeOrderId'] != null) {
      final code = await showHandoverCodeDialog(context, order: order);
      if (code == null || !mounted) return;
      await runBusyAction(
        'trip:$orderId',
        () => _sendFulfilling(orderId, code: code),
      );
      return;
    }
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'start_delivery_confirm_title'),
      message: AppLocalization.get(context, 'start_delivery_confirm_message'),
      confirmLabel: AppLocalization.get(context, 'start_delivery'),
    );
    if (!confirmed || !mounted) return;
    await runBusyAction('trip:$orderId', () => _sendFulfilling(orderId));
  }

  Future<void> _sendFulfilling(String orderId, {String? code}) async {
    try {
      await _service.markFulfilling(widget.token, orderId, code: code);
      _loadOrders();
      if (mounted) {
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
        AppFeedback.success(
          context,
          AppLocalization.get(context, 'status_updated'),
        );
      }
    } catch (e) {
      if (mounted) AppFeedback.error(context, ErrorText.of(e));
    }
  }

  Future<void> _markComplete(
    String orderId, {
    Map<String, dynamic>? order,
  }) async {
    // An order with the customer's delivery code: the driver types it.
    if (order != null && order['deliveryCodeRequired'] == true) {
      final answer = await showDeliveryCodeDialog(context);
      if (answer == null || !mounted) return;
      await runBusyAction(
        'trip:$orderId',
        () => _sendComplete(
          orderId,
          code: answer.code,
          withoutCode: answer.withoutCode,
        ),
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
    await runBusyAction('trip:$orderId', () => _sendComplete(orderId));
  }

  Future<void> _sendComplete(
    String orderId, {
    String? code,
    bool withoutCode = false,
  }) async {
    try {
      final completed = await _service.markComplete(
        widget.token,
        orderId,
        code: code,
        withoutCode: withoutCode,
      );
      _loadOrders();
      if (mounted) {
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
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
      }
    } catch (e) {
      if (mounted) AppFeedback.error(context, ErrorText.of(e));
    }
  }

  Future<void> _loadCannotDeliverStatus() async {
    try {
      final allowed = await _service.cannotDeliverAllowed(widget.token);
      if (mounted) setState(() => _cannotDeliverAllowed = allowed);
    } catch (_) {}
  }

  Future<void> _cannotDeliver(String orderId, {required bool started}) async {
    final answer = await showCannotDeliverDialog(context, started: started);
    if (answer == null || !mounted) return;
    await runBusyAction('trip:$orderId', () async {
      try {
        final message = await _service.cannotDeliver(
          widget.token,
          orderId,
          answer.reason,
          note: answer.note,
        );
        if (!mounted) return;
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
        AppFeedback.info(context, message);
      } catch (e) {
        if (mounted) {
          AppFeedback.error(
            context,
            e.toString().replaceFirst('Exception: ', ''),
          );
        }
      }
      await _loadOrders();
      await _loadCannotDeliverStatus();
    });
  }

  // The chat with the customer (screens/order_chat_screen.dart), with how
  // many of their messages are unread.
  Map<String, ({int total, int unread})> _chatSummary = const {};

  Future<void> _loadChatSummary() async {
    try {
      final summary = await OrderChatService(widget.token).summary();
      if (mounted) setState(() => _chatSummary = summary);
    } catch (_) {}
  }

  Future<void> _openChat(String orderId, {Map<String, dynamic>? order}) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => OrderChatScreen(
          token: widget.token,
          orderId: orderId,
          // Until "بدء التوصيل" the driver may ask for a new price there too.
          onChangePrice: order != null && order['status'] == 'accepted'
              ? () => _changePrice(order)
              : null,
        ),
      ),
    );
    await _loadChatSummary();
  }

  /// "تعديل السعر" until "بدء التوصيل": the customer accepted this price, so
  /// the new one waits for their yes (30 minutes, then the old one stays).
  Future<void> _changePrice(Map<String, dynamic> order) async {
    final id = order['_id']?.toString() ?? '';
    if (id.isEmpty) return;
    final change = await showPriceChangeDialog(
      context,
      current: (order['price'] as num?)?.toDouble(),
      min: 9,
      max: 100000,
      invalidKey: 'driver_price_change_invalid',
      infoKey: 'driver_price_change_info',
      sendKey: 'store_price_change_send_ask',
    );
    if (change == null || !mounted) return;
    await runBusyAction('price:$id', () async {
      try {
        await _service.requestPriceChange(
          widget.token,
          id,
          change.price,
          note: change.note,
        );
        if (!mounted) return;
        AppFeedback.success(
          context,
          AppLocalization.get(context, 'driver_price_change_sent'),
        );
      } catch (e) {
        if (mounted) AppFeedback.error(context, ErrorText.of(e));
      }
      await _loadOrders();
    });
  }

  /// How many store orders are on the list (a label on each bag when more
  /// than one).
  int get _storeOrderCount => (_orders ?? const <Map<String, dynamic>>[])
      .where((order) => order['storeOrderId'] != null)
      .length;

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
      padding: const EdgeInsets.only(top: 8),
      child: SizedBox(
        width: double.infinity,
        child: OutlinedButton.icon(
          key: Key('orderChat:$id'),
          onPressed: () => _openChat(id, order: o),
          icon: Badge(
            isLabelVisible: unread > 0,
            label: Text('$unread'),
            child: const Icon(Icons.chat_bubble_outline_rounded, size: 18),
          ),
          label: Text(AppLocalization.get(context, 'chat_with_customer')),
        ),
      ),
    );
  }

  // A report after the pick-up (services/storeReturns.js on the server):
  // after the wait, «استرجاع» takes a store order's goods back, and the
  // store's return code closes the order. A store that refuses them leaves
  // them with the driver, who is compensated.
  Future<void> _startReturn(String orderId) async {
    await runBusyAction('return:$orderId', () async {
      try {
        final message = await _service.startReturn(widget.token, orderId);
        if (mounted) AppFeedback.info(context, message);
      } catch (e) {
        if (mounted) {
          AppFeedback.error(
            context,
            e.toString().replaceFirst('Exception: ', ''),
          );
        }
      }
      await _loadOrders();
    });
  }

  Future<void> _enterReturnCode(Map<String, dynamic> order) async {
    final orderId = order['_id']?.toString() ?? '';
    final code = await showReturnCodeDialog(context, order: order);
    if (code == null || !mounted) return;
    await runBusyAction('return:$orderId', () async {
      try {
        final message = await _service.confirmReturn(
          widget.token,
          orderId,
          code,
        );
        if (!mounted) return;
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
        AppFeedback.success(context, message);
      } catch (e) {
        if (mounted) {
          AppFeedback.error(
            context,
            e.toString().replaceFirst('Exception: ', ''),
          );
        }
      }
      await _loadOrders();
    });
  }

  Widget _buildCannotDeliver(BuildContext context, Map<String, dynamic> o) {
    final error = Theme.of(context).colorScheme.error;
    final started = o['status'] == 'fulfilling';
    if (!_cannotDeliverAllowed) {
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          AppLocalization.get(context, 'cannot_deliver_limit_note'),
          key: Key('cannotDeliverLimit:${o['_id']}'),
          style: TextStyle(
            fontSize: 12,
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: SizedBox(
        width: double.infinity,
        child: TextButton.icon(
          key: Key('cannotDeliver:${o['_id']}'),
          onPressed: isActionBusy('trip:${o['_id']}')
              ? null
              : () => _cannotDeliver(
                  o['_id']?.toString() ?? '',
                  started: started,
                ),
          style: TextButton.styleFrom(
            foregroundColor: error,
            minimumSize: const Size.fromHeight(48),
          ),
          icon: Icon(
            started ? Icons.report_problem_outlined : Icons.undo_rounded,
            size: 18,
          ),
          label: Text(
            AppLocalization.get(
              context,
              started ? 'delivery_problem' : 'cannot_deliver',
            ),
          ),
        ),
      ),
    );
  }

  @override
  String get listScreenTag => 'driver:active';

  @override
  Widget build(BuildContext context) {
    trackListItems(_loading ? null : _orders?.length);
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(AppLocalization.get(context, 'active_orders_btn')),
          centerTitle: true,
        ),
        body: SafeArea(
          top: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: Column(
                children: [
                  if (_orders != null && _error != null)
                    AppStaleNote(onRetry: _loadOrders),
                  Expanded(
                    child: _loading
                        ? const Center(child: CircularProgressIndicator())
                        : _orders == null
                        ? AppErrorState(
                            message:
                                _error ?? AppLocalization.get(context, 'error'),
                            onRetry: _loadOrders,
                          )
                        : _orders!.isEmpty
                        ? AppEmptyState(
                            icon: Icons.local_shipping_outlined,
                            title: AppLocalization.get(
                              context,
                              'no_active_orders_title',
                            ),
                            message: AppLocalization.get(
                              context,
                              'no_active_orders_driver_hint',
                            ),
                          )
                        : RefreshIndicator(
                            onRefresh: () => _loadOrders(),
                            child: ListView.builder(
                              padding: EdgeInsets.symmetric(
                                horizontal: Responsive.paddingHorizontal(
                                  context,
                                ),
                                vertical: Responsive.paddingVertical(context),
                              ),
                              itemCount: _orders!.length,
                              itemBuilder: (_, i) {
                                final o = _orders![i];
                                final completionRequested =
                                    o['completionRequestedAt'] != null &&
                                    o['completionRequestedAt']
                                        .toString()
                                        .isNotEmpty;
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
                                        OrderCardHeader(
                                          order: o,
                                          trailing: AppStatusChip(
                                            label: _statusLabel(o['status']),
                                            tone: _statusTone(o['status']),
                                          ),
                                        ),
                                        // Orders of one store together (up to 3,
                                        // the owner 2026-12-20): the store wrote
                                        // this on the bag.
                                        if (o['storeOrderId'] != null &&
                                            _storeOrderCount > 1) ...[
                                          const SizedBox(height: 10),
                                          StoreBatchNote(
                                            key: Key(
                                              'driverBagLabel:${o['_id']}',
                                            ),
                                            icon: Icons.sell_outlined,
                                            text:
                                                AppLocalization.get(
                                                  context,
                                                  'store_batch_bag',
                                                ).replaceFirst(
                                                  '%s',
                                                  storeBagLabel(
                                                    '${o['_id'] ?? ''}',
                                                    OrderPersonRow.customerNameOf(
                                                      o,
                                                    ),
                                                  ),
                                                ),
                                          ),
                                        ],
                                        const SizedBox(height: 12),
                                        // The customer's number once the delivery
                                        // started; the way while it is theirs.
                                        OrderRoute(
                                          order: o,
                                          storeActions: true,
                                          deliveryExtras: [
                                            if ((o['status'] == 'fulfilling' ||
                                                    o['status'] ==
                                                        'completed') &&
                                                o['phone'] != null)
                                              AppPhoneLink(
                                                phone: o['phone'].toString(),
                                              ),
                                            if (o['status'] == 'accepted' ||
                                                o['status'] ==
                                                    'fulfilling') ...[
                                              // The blue line on the app's map
                                              // (the owner, 2026-12-20).
                                              Padding(
                                                padding: const EdgeInsets.only(
                                                  top: 8,
                                                ),
                                                child: SizedBox(
                                                  width: double.infinity,
                                                  child: FilledButton.tonalIcon(
                                                    key: Key(
                                                      'driverRouteOpen:${o['_id']}',
                                                    ),
                                                    onPressed: () =>
                                                        Navigator.of(
                                                          context,
                                                        ).push(
                                                          MaterialPageRoute<
                                                            void
                                                          >(
                                                            builder: (_) =>
                                                                DriverRouteScreen(
                                                                  token: widget
                                                                      .token,
                                                                  orderId: o['_id']
                                                                      .toString(),
                                                                ),
                                                          ),
                                                        ),
                                                    icon: const Icon(
                                                      Icons.map_outlined,
                                                      size: 18,
                                                    ),
                                                    label: Text(
                                                      AppLocalization.get(
                                                        context,
                                                        'driver_route_open',
                                                      ),
                                                    ),
                                                  ),
                                                ),
                                              ),
                                              DirectionsButton(order: o),
                                            ],
                                          ],
                                        ),
                                        const SizedBox(height: 10),
                                        OrderItemsBox(order: o),
                                        if (OrderCardParts.goodsPriceOf(o) !=
                                            null) ...[
                                          const SizedBox(height: 10),
                                          GoodsPriceStrip(
                                            order: o,
                                            forDriver: true,
                                          ),
                                        ],
                                        if (OrderCardParts.forPlatformOf(o) >
                                                0 ||
                                            OrderCardParts.goodsPriceOf(o) !=
                                                null) ...[
                                          const SizedBox(height: 10),
                                          InsuranceCollectStrip(order: o),
                                        ],
                                        const SizedBox(height: 10),
                                        OrderPersonRow.customerOf(
                                          context,
                                          o,
                                          trailing: o['price'] == null
                                              ? null
                                              : Text(
                                                  moneyText(
                                                    moneyOf(o['price']),
                                                  ),
                                                  key: Key(
                                                    'orderPrice:${o['_id']}',
                                                  ),
                                                  style: TextStyle(
                                                    fontSize: 16,
                                                    fontWeight: FontWeight.bold,
                                                    color: appToneStyle(
                                                      context,
                                                      AppTone.success,
                                                    ).foreground,
                                                  ),
                                                ),
                                        ),
                                        if (o['status'] == 'accepted' &&
                                            o['priceChange'] is Map) ...[
                                          const SizedBox(height: 12),
                                          PendingPriceBox(
                                            key: Key(
                                              'driverPriceChangePending:${o['_id']}',
                                            ),
                                            price:
                                                ((o['priceChange']
                                                            as Map)['price']
                                                        as num?)
                                                    ?.toDouble() ??
                                                0,
                                            expiresAt: DateTime.tryParse(
                                              '${(o['priceChange'] as Map)['expiresAt']}',
                                            )?.toLocal(),
                                            bodyKey:
                                                'driver_price_change_waiting_body',
                                          ),
                                        ],
                                        if (o['status'] == 'accepted') ...[
                                          const SizedBox(height: 12),
                                          OutlinedButton.icon(
                                            key: Key(
                                              'driverChangePrice:${o['_id']}',
                                            ),
                                            onPressed:
                                                isActionBusy(
                                                  'price:${o['_id']}',
                                                )
                                                ? null
                                                : () => _changePrice(o),
                                            icon: const Icon(
                                              Icons.edit_outlined,
                                              size: 18,
                                            ),
                                            label: Text(
                                              AppLocalization.get(
                                                context,
                                                'store_price_change_button',
                                              ),
                                            ),
                                          ),
                                          const SizedBox(height: 8),
                                          SizedBox(
                                            width: double.infinity,
                                            child: ElevatedButton(
                                              key: Key(
                                                'startDelivery:${o['_id']}',
                                              ),
                                              // Not while the customer has a new
                                              // price to answer.
                                              onPressed:
                                                  isActionBusy(
                                                        'trip:${o['_id']}',
                                                      ) ||
                                                      o['priceChange'] is Map
                                                  ? null
                                                  : () => _markFulfilling(
                                                      o['_id']?.toString() ??
                                                          '',
                                                      order: o,
                                                    ),
                                              style: ElevatedButton.styleFrom(
                                                backgroundColor: appToneStyle(
                                                  context,
                                                  AppTone.info,
                                                ).solid,
                                                foregroundColor: appToneStyle(
                                                  context,
                                                  AppTone.info,
                                                ).onSolid,
                                                shape: RoundedRectangleBorder(
                                                  borderRadius:
                                                      BorderRadiusDirectional.circular(
                                                        AppRadius.xs,
                                                      ),
                                                ),
                                              ),
                                              child: Text(
                                                AppLocalization.get(
                                                  context,
                                                  'start_delivery',
                                                ),
                                                style: const TextStyle(
                                                  fontWeight: FontWeight.bold,
                                                ),
                                              ),
                                            ),
                                          ),
                                        ],
                                        if (o['status'] == 'fulfilling') ...[
                                          const SizedBox(height: 12),
                                          // Optional, before «تم التوصيل» (the
                                          // owner, 2026-12-18).
                                          DeliveryPhotoButton(
                                            key: ValueKey(
                                              'deliveryPhoto-${o['_id']}',
                                            ),
                                            token: widget.token,
                                            orderId: o['_id']?.toString() ?? '',
                                            sentAt: o['deliveryPhotoAt'],
                                          ),
                                          const SizedBox(height: 8),
                                          if (completionRequested)
                                            Container(
                                              width: double.infinity,
                                              padding: const EdgeInsets.all(12),
                                              decoration: BoxDecoration(
                                                color: appToneStyle(
                                                  context,
                                                  AppTone.warning,
                                                ).background,
                                                borderRadius:
                                                    BorderRadiusDirectional.circular(
                                                      AppRadius.xs,
                                                    ),
                                                border: Border.all(
                                                  color: appToneStyle(
                                                    context,
                                                    AppTone.warning,
                                                  ).border,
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
                                                  color: appToneStyle(
                                                    context,
                                                    AppTone.warning,
                                                  ).foreground,
                                                ),
                                              ),
                                            )
                                          else
                                            SizedBox(
                                              width: double.infinity,
                                              child: ElevatedButton(
                                                onPressed:
                                                    isActionBusy(
                                                      'trip:${o['_id']}',
                                                    )
                                                    ? null
                                                    : () => _markComplete(
                                                        o['_id']?.toString() ??
                                                            '',
                                                        order:
                                                            Map<
                                                              String,
                                                              dynamic
                                                            >.from(o as Map),
                                                      ),
                                                style: ElevatedButton.styleFrom(
                                                  backgroundColor: appToneStyle(
                                                    context,
                                                    AppTone.success,
                                                  ).solid,
                                                  foregroundColor: appToneStyle(
                                                    context,
                                                    AppTone.success,
                                                  ).onSolid,
                                                  shape: RoundedRectangleBorder(
                                                    borderRadius:
                                                        BorderRadiusDirectional.circular(
                                                          AppRadius.xs,
                                                        ),
                                                  ),
                                                ),
                                                child: Text(
                                                  AppLocalization.get(
                                                    context,
                                                    'confirm_delivery',
                                                  ),
                                                  style: const TextStyle(
                                                    fontWeight: FontWeight.bold,
                                                  ),
                                                ),
                                              ),
                                            ),
                                        ],
                                        _buildChatButton(context, o),
                                        // «بلّغ عن الزبون» and, on a store's
                                        // delivery, «بلّغ عن المتجر» (the owner,
                                        // 2026-12-18).
                                        ReportOrderButtons(
                                          token: widget.token,
                                          about: {
                                            'orderId':
                                                o['_id']?.toString() ?? '',
                                          },
                                          types: [
                                            'user',
                                            if (o['storeOrderId'] != null)
                                              'store',
                                          ],
                                        ),
                                        // A problem reported after the start: the
                                        // wait, then the return or the team.
                                        if (o['deliveryIssue'] is Map) ...[
                                          DeliveryReturnPanel(
                                            key: Key(
                                              'deliveryReturn:${o['_id']}',
                                            ),
                                            orderId: o['_id']?.toString() ?? '',
                                            issue: o['deliveryIssue'] as Map,
                                            busy: isActionBusy(
                                              'return:${o['_id']}',
                                            ),
                                            onStartReturn: () => _startReturn(
                                              o['_id']?.toString() ?? '',
                                            ),
                                            onEnterCode: () => _enterReturnCode(
                                              Map<String, dynamic>.from(
                                                o as Map,
                                              ),
                                            ),
                                          ),
                                          // Until the goods head back to the store
                                          // the driver may report again, e.g. the
                                          // customer answered, then refused (the
                                          // owner, 2026-12-17; it counts toward
                                          // the 3 a week).
                                          if ((o['deliveryIssue']
                                                      as Map)['returnStarted'] !=
                                                  true &&
                                              !completionRequested)
                                            _buildCannotDeliver(context, o),
                                        ]
                                        // Before the start the order can be given
                                        // back; after it, a problem reported. Not
                                        // once the customer is asked to confirm.
                                        else if (o['status'] == 'accepted' ||
                                            (o['status'] == 'fulfilling' &&
                                                !completionRequested))
                                          _buildCannotDeliver(context, o),
                                      ],
                                    ),
                                  ),
                                );
                              },
                            ),
                          ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

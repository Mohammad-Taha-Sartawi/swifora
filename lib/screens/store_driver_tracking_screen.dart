import 'dart:async';

import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/order_route.dart';
import '../services/order_service.dart';
import '../services/poll_gate.dart';
import '../widgets/order_route_map.dart';
import '../widgets/store_contact_card.dart';

/// The store follows the driver coming to pick an order up (the approved
/// look «الخريطة», 2026-12-18): the driver's way to the store as a blue
/// line, the minutes left and when the driver reaches the store, and the
/// driver with «اتصال». The server gives the way only until the pick-up;
/// after it the screen says the driver picked the order up.
class StoreDriverTrackingScreen extends StatefulWidget {
  final String token;

  /// The delivery order of the store order.
  final String orderId;
  final String driverName;
  final String driverPhone;
  final OrderService? service;

  const StoreDriverTrackingScreen({
    super.key,
    required this.token,
    required this.orderId,
    this.driverName = '',
    this.driverPhone = '',
    this.service,
  });

  @override
  State<StoreDriverTrackingScreen> createState() =>
      _StoreDriverTrackingScreenState();
}

class _StoreDriverTrackingScreenState extends State<StoreDriverTrackingScreen> {
  late final OrderService _service = widget.service ?? OrderService();
  final PollGate _poll = PollGate(whenLive: const Duration(seconds: 10));
  Timer? _timer;
  OrderRoute? _route;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (_poll.shouldRun(context)) _load();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final route = await _service.getRoute(widget.token, widget.orderId);
    if (!mounted) return;
    setState(() {
      _route = route;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final route = _route;
    return Scaffold(
      appBar: AppBar(title: Text(t('store_track_driver')), centerTitle: true),
      body: Column(
        children: [
          Expanded(child: OrderRouteMap(route: route)),
          Material(
            color: scheme.surface,
            elevation: 6,
            child: SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_loading)
                      const Center(
                        child: SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                      )
                    else if (route != null) ...[
                      OrderRouteEta(route: route, forStore: true),
                      const SizedBox(height: 2),
                      Text(
                        t('route_to_store'),
                        key: const Key('storeRouteDoing'),
                        style: TextStyle(
                          color: scheme.onSurfaceVariant,
                          fontSize: 13,
                        ),
                      ),
                    ] else
                      Text(
                        t('driver_location_unavailable'),
                        key: const Key('storeRouteNone'),
                        style: TextStyle(color: scheme.onSurfaceVariant),
                      ),
                    if (widget.driverName.isNotEmpty ||
                        widget.driverPhone.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      StoreContactCard(
                        key: const Key('storeRouteDriver'),
                        icon: Icons.delivery_dining_outlined,
                        title: t('store_contact_driver'),
                        name: widget.driverName,
                        phone: widget.driverPhone,
                        callLabel: t('store_contact_call_driver'),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

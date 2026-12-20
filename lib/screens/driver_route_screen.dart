import 'dart:async';

import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/order_route.dart';
import '../services/order_service.dart';
import '../services/poll_gate.dart';
import '../widgets/order_route_map.dart';
import '../widgets/ui/directions_button.dart';

/// The driver's own way on the app's one map (the owner, 2026-12-20: the
/// driver sees the blue line too): from where they are to the store while
/// the goods are not picked up, then to the customer; the minutes left and
/// when they get there. Google Maps or Waze still give the spoken way.
class DriverRouteScreen extends StatefulWidget {
  final String token;
  final String orderId;
  final OrderService? service;

  const DriverRouteScreen({
    super.key,
    required this.token,
    required this.orderId,
    this.service,
  });

  @override
  State<DriverRouteScreen> createState() => _DriverRouteScreenState();
}

class _DriverRouteScreenState extends State<DriverRouteScreen> {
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
    // The next stop: the store until the pick-up, then the customer.
    final next = route?.store ?? route?.dropoff;
    final toStore = route?.store != null;
    return Scaffold(
      appBar: AppBar(title: Text(t('driver_route_title')), centerTitle: true),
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
                      OrderRouteEta(route: route, forDriver: true),
                      const SizedBox(height: 2),
                      Text(
                        t(
                          toStore
                              ? 'driver_route_to_store'
                              : 'driver_route_to_customer',
                        ),
                        key: const Key('driverRouteDoing'),
                        style: TextStyle(
                          color: scheme.onSurfaceVariant,
                          fontSize: 13,
                        ),
                      ),
                    ] else
                      Text(
                        t('driver_route_none'),
                        key: const Key('driverRouteNone'),
                        style: TextStyle(color: scheme.onSurfaceVariant),
                      ),
                    if (next != null) ...[
                      const SizedBox(height: 10),
                      OutlinedButton.icon(
                        key: const Key('driverRouteSpoken'),
                        onPressed: () => DirectionsButton.chooseMapsApp(
                          context,
                          destination: '${next.latitude},${next.longitude}',
                          chooseKey: toStore
                              ? 'directions_choose_app_store'
                              : 'directions_choose_app_customer',
                        ),
                        icon: const Icon(Icons.record_voice_over_outlined),
                        label: Text(t('driver_route_spoken')),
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

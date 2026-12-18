import 'dart:async';
import '../services/poll_gate.dart';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:latlong2/latlong.dart';

import '../bloc/app/app_bloc.dart';
import '../services/localization_service.dart';
import '../services/order_service.dart';
import '../widgets/ui/driver_photo_avatar.dart';
import '../widgets/ui/verified_badge.dart';
import '../services/error_text.dart';
import '../services/date_format.dart';
import '../services/order_route.dart';
import '../widgets/order_route_map.dart';
import 'order_chat_screen.dart';

/// The customer follows the driver on the map (the approved look
/// «الخريطة», 2026-12-18): the driver's way on the streets as a blue line
/// (through the store first until the pick-up), the minutes left and the
/// time of arrival; under it the driver, the plate and «محادثة». Without a
/// way (no position yet, no place set) it shows what is known.
class OrderTrackingScreen extends StatefulWidget {
  final String token;
  final String orderId;
  final OrderService? service;

  const OrderTrackingScreen({
    super.key,
    required this.token,
    required this.orderId,
    this.service,
  });

  /// "2.4 km" or "350 m" between the driver and the delivery place.
  static String distanceText(BuildContext context, LatLng a, LatLng b) {
    final meters = const Distance().as(LengthUnit.Meter, a, b);
    if (meters < 1000) {
      final rounded = ((meters / 10).round() * 10).clamp(10, 990);
      return AppLocalization.get(
        context,
        'driver_distance_m',
      ).replaceAll('%s', '$rounded');
    }
    return AppLocalization.get(
      context,
      'driver_distance_km',
    ).replaceAll('%s', (meters / 1000).toStringAsFixed(1));
  }

  @override
  State<OrderTrackingScreen> createState() => _OrderTrackingScreenState();
}

class _OrderTrackingScreenState extends State<OrderTrackingScreen> {
  late final OrderService _orderService = widget.service ?? OrderService();
  Timer? _refreshTimer;
  // The driver's position does not come live: every tick while on screen.
  final PollGate _poll = PollGate(whenLive: const Duration(seconds: 10));
  LatLng? _driverLocation;
  // Where the order goes, when the customer set it on the map.
  LatLng? _dropoff;
  OrderRoute? _route;
  String _status = '';
  String _storeName = '';
  String _driverName = '';
  bool _driverVerified = false;
  // Shown once the customer accepted the driver (the server decides).
  String _driverPlate = '';
  bool _driverHasPhoto = false;
  String? _updatedAt;
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _loadLocation();
    _refreshTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (_poll.shouldRun(context)) _loadLocation(showLoading: false);
    });
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    super.dispose();
  }

  Future<void> _loadLocation({bool showLoading = true}) async {
    if (showLoading && mounted) {
      setState(() => _loading = true);
    }

    try {
      // The way comes on its own: the driver's details do not wait for it.
      unawaited(_loadRoute());
      final order = await _orderService.getOrder(widget.token, widget.orderId);
      if (!mounted) return;

      final location = order['providerLocation'];
      final pin = order['dropoff'];
      LatLng? dropoff;
      if (pin is Map && pin['lat'] is num && pin['lng'] is num) {
        dropoff = LatLng(
          (pin['lat'] as num).toDouble(),
          (pin['lng'] as num).toDouble(),
        );
      }
      LatLng? nextLocation;
      String? updatedAt;
      if (location is Map) {
        final latitude = (location['latitude'] as num?)?.toDouble();
        final longitude = (location['longitude'] as num?)?.toDouble();
        if (latitude != null && longitude != null) {
          nextLocation = LatLng(latitude, longitude);
        }
        updatedAt = location['updatedAt']?.toString();
      }

      setState(() {
        _driverLocation = nextLocation;
        _updatedAt = updatedAt;
        _dropoff = dropoff;
        _status = order['status']?.toString() ?? '';
        _storeName = (order['storeName'] ?? '').toString().trim();
        _driverName = order['providerName']?.toString() ?? '';
        _driverVerified = order['providerAccountVerified'] == true;
        _driverPlate = (order['providerVehiclePlate'] ?? '').toString().trim();
        _driverHasPhoto = order['providerHasPhoto'] == true;
        _error = null;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = ErrorText.of(error);
        _loading = false;
      });
    }
  }

  Future<void> _loadRoute() async {
    final route = await _orderService.getRoute(widget.token, widget.orderId);
    if (mounted) setState(() => _route = route);
  }

  String _timeLabel(String? raw) {
    final value = DateTime.tryParse(raw ?? '');
    if (value == null) return '';
    return formatRecentTime(value);
  }

  void _openChat() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            OrderChatScreen(token: widget.token, orderId: widget.orderId),
      ),
    );
  }

  /// What the driver is doing now, under the time.
  String _doing(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final route = _route;
    if (route != null && route.store != null && _status == 'accepted') {
      return _storeName.isEmpty
          ? t('route_via_store_plain')
          : t('route_via_store').replaceAll('%s', _storeName);
    }
    return t('route_on_way');
  }

  @override
  Widget build(BuildContext context) {
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final scheme = Theme.of(context).colorScheme;
    final driver = _driverLocation;
    final dropoff = _dropoff;
    final route = _route;

    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(AppLocalization.get(context, 'track_driver')),
          centerTitle: true,
        ),
        body: Column(
          children: [
            Expanded(
              child: OrderRouteMap(
                route: route,
                driver: driver,
                dropoff: dropoff,
              ),
            ),
            Material(
              color: scheme.surface,
              elevation: 6,
              child: SafeArea(
                top: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
                  child: _loading
                      ? const Center(
                          child: SizedBox(
                            width: 22,
                            height: 22,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                        )
                      : Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (route != null) ...[
                              OrderRouteEta(route: route),
                              const SizedBox(height: 2),
                              Text(
                                _doing(context),
                                key: const Key('routeDoing'),
                                style: TextStyle(
                                  color: scheme.onSurfaceVariant,
                                  fontSize: 13,
                                ),
                              ),
                              const SizedBox(height: 10),
                            ] else if (driver != null && dropoff != null) ...[
                              Text(
                                OrderTrackingScreen.distanceText(
                                  context,
                                  driver,
                                  dropoff,
                                ),
                                key: const Key('trackingDistance'),
                                style: TextStyle(
                                  color: scheme.primary,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                              const SizedBox(height: 8),
                            ],
                            Row(
                              children: [
                                DriverPhotoAvatar(
                                  hasPhoto: _driverHasPhoto,
                                  loadPhoto: () => _orderService.getDriverPhoto(
                                    widget.token,
                                    widget.orderId,
                                  ),
                                  radius: 22,
                                  placeholder: Icon(
                                    Icons.local_shipping_outlined,
                                    color: scheme.primary,
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      NameWithBadge(
                                        name: _driverName.isEmpty
                                            ? AppLocalization.get(
                                                context,
                                                'driver_location',
                                              )
                                            : _driverName,
                                        verified:
                                            _driverName.isNotEmpty &&
                                            _driverVerified,
                                        maxLines: 2,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.bold,
                                        ),
                                      ),
                                      if (_driverPlate.isNotEmpty) ...[
                                        const SizedBox(height: 4),
                                        VehiclePlateLine(plate: _driverPlate),
                                      ],
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                OutlinedButton.icon(
                                  key: const Key('trackingChat'),
                                  onPressed: _openChat,
                                  icon: const Icon(
                                    Icons.chat_bubble_outline,
                                    size: 18,
                                  ),
                                  label: Text(
                                    AppLocalization.get(context, 'route_chat'),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            Text(
                              _driverLocation == null
                                  ? AppLocalization.get(
                                      context,
                                      'driver_location_unavailable',
                                    )
                                  : _timeLabel(_updatedAt).isEmpty
                                  ? AppLocalization.get(
                                      context,
                                      'driver_location_updated',
                                    )
                                  : AppLocalization.get(
                                      context,
                                      'driver_location_updated_at',
                                    ).replaceAll('%s', _timeLabel(_updatedAt)),
                              style: TextStyle(
                                color: scheme.onSurfaceVariant,
                                fontSize: 12,
                              ),
                            ),
                            if (_error != null) ...[
                              const SizedBox(height: 8),
                              Row(
                                children: [
                                  Icon(
                                    Icons.error_outline,
                                    size: 16,
                                    color: scheme.error,
                                  ),
                                  const SizedBox(width: 4),
                                  Expanded(
                                    child: Text(
                                      _error!,
                                      style: TextStyle(
                                        color: scheme.error,
                                        fontSize: 12,
                                      ),
                                    ),
                                  ),
                                  TextButton(
                                    onPressed: () => _loadLocation(),
                                    child: Text(
                                      AppLocalization.get(context, 'retry'),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ],
                        ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

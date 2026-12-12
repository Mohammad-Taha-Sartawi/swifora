import 'dart:async';
import '../services/poll_gate.dart';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../bloc/app/app_bloc.dart';
import '../services/localization_service.dart';
import '../services/order_service.dart';
import '../widgets/ui/driver_photo_avatar.dart';
import '../widgets/ui/verified_badge.dart';
import '../services/error_text.dart';
import '../services/date_format.dart';

/// The customer follows the driver on the map: the driver's last position
/// (sent every 10 seconds on a delivery) and, when the customer set it, the
/// exact delivery place, with the distance between them.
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
  static const _defaultCenter = LatLng(31.7054, 35.2024);

  late final OrderService _orderService = widget.service ?? OrderService();
  final MapController _mapController = MapController();
  Timer? _refreshTimer;
  // The driver's position does not come live: every tick while on screen.
  final PollGate _poll = PollGate(whenLive: const Duration(seconds: 10));
  LatLng? _driverLocation;
  // Where the order goes, when the customer set it on the map.
  LatLng? _dropoff;
  bool _framed = false;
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
      final order = await _orderService.getOrder(widget.token, widget.orderId);
      if (!mounted) return;

      final location = order['providerLocation'];
      final providerName = order['providerName']?.toString() ?? '';
      final pin = order['dropoff'];
      LatLng? dropoff;
      if (pin is Map && pin['lat'] is num && pin['lng'] is num) {
        dropoff = LatLng(
          (pin['lat'] as num).toDouble(),
          (pin['lng'] as num).toDouble(),
        );
      }
      final previousLocation = _driverLocation;
      LatLng? nextLocation;

      if (location is Map) {
        final latitude = (location['latitude'] as num?)?.toDouble();
        final longitude = (location['longitude'] as num?)?.toDouble();
        if (latitude != null && longitude != null) {
          nextLocation = LatLng(latitude, longitude);
        }
        _updatedAt = location['updatedAt']?.toString();
      }

      setState(() {
        _driverLocation = nextLocation;
        _dropoff = dropoff;
        _driverName = providerName;
        _driverVerified = order['providerAccountVerified'] == true;
        _driverPlate = (order['providerVehiclePlate'] ?? '').toString().trim();
        _driverHasPhoto = order['providerHasPhoto'] == true;
        _error = null;
        _loading = false;
      });

      final locationChanged =
          nextLocation != null &&
          (previousLocation == null ||
              previousLocation.latitude != nextLocation.latitude ||
              previousLocation.longitude != nextLocation.longitude);

      if (locationChanged) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted) return;
          // The first time both are known: show both; afterwards the map
          // stays where the customer moved it, following the driver only
          // when there is no delivery place.
          if (dropoff != null && !_framed) {
            _framed = true;
            _mapController.fitCamera(
              CameraFit.coordinates(
                coordinates: [nextLocation!, dropoff],
                padding: const EdgeInsets.fromLTRB(48, 170, 48, 48),
                maxZoom: 16,
              ),
            );
          } else if (dropoff == null) {
            _mapController.move(nextLocation!, 15);
          }
        });
      }
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = ErrorText.of(error);
        _loading = false;
      });
    }
  }

  String _timeLabel(String? raw) {
    final value = DateTime.tryParse(raw ?? '');
    if (value == null) return '';
    return formatRecentTime(value);
  }

  @override
  Widget build(BuildContext context) {
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final scheme = Theme.of(context).colorScheme;
    final center = _driverLocation ?? _dropoff ?? _defaultCenter;
    final driver = _driverLocation;
    final dropoff = _dropoff;

    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(AppLocalization.get(context, 'track_driver')),
          centerTitle: true,
        ),
        body: Stack(
          children: [
            FlutterMap(
              mapController: _mapController,
              options: MapOptions(
                initialCenter: center,
                initialZoom: 15,
                minZoom: 8,
                maxZoom: 18,
              ),
              children: [
                TileLayer(
                  urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                  userAgentPackageName: 'com.swifora.app',
                ),
                if (driver != null && dropoff != null)
                  PolylineLayer(
                    polylines: [
                      Polyline(
                        points: [driver, dropoff],
                        strokeWidth: 4,
                        color: scheme.primary.withValues(alpha: 0.55),
                        pattern: StrokePattern.dashed(segments: const [12, 8]),
                      ),
                    ],
                  ),
                MarkerLayer(
                  markers: [
                    if (dropoff != null)
                      Marker(
                        key: const Key('trackingDropoff'),
                        point: dropoff,
                        width: 48,
                        height: 48,
                        alignment: Alignment.topCenter,
                        child: Semantics(
                          label: AppLocalization.get(context, 'your_place'),
                          child: Icon(
                            Icons.location_on,
                            size: 44,
                            color: scheme.error,
                          ),
                        ),
                      ),
                    if (driver != null)
                      Marker(
                        key: const Key('trackingDriver'),
                        point: driver,
                        width: 56,
                        height: 56,
                        child: Icon(
                          Icons.local_shipping,
                          size: 44,
                          color: scheme.primary,
                        ),
                      ),
                  ],
                ),
              ],
            ),
            Positioned(
              left: 8,
              bottom: 8,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: scheme.surface.withValues(alpha: 0.85),
                  borderRadius: BorderRadius.circular(4),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 3,
                  ),
                  child: Text(
                    '© OpenStreetMap contributors',
                    style: TextStyle(
                      fontSize: 10,
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                ),
              ),
            ),
            Positioned(
              left: 12,
              right: 12,
              top: 12,
              child: Material(
                color: scheme.surface.withValues(alpha: 0.94),
                borderRadius: BorderRadius.circular(14),
                elevation: 2,
                child: Padding(
                  padding: const EdgeInsets.all(14),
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
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Align(
                                    alignment: AlignmentDirectional.centerStart,
                                    child: NameWithBadge(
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
                                  ),
                                ),
                              ],
                            ),
                            if (_driverPlate.isNotEmpty) ...[
                              const SizedBox(height: 6),
                              VehiclePlateLine(plate: _driverPlate),
                            ],
                            if (driver != null && dropoff != null) ...[
                              const SizedBox(height: 6),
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
                            ],
                            const SizedBox(height: 6),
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
                                fontSize: 13,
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

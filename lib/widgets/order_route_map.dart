import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/order_route.dart';

/// The blue of a way on a map (the approved look, 2026-12-18): the colour
/// people know from map apps, the same in both themes, with a white edge
/// so it stays clear over any street.
const routeBlue = Color(0xFF1A73E8);

/// The map of an order on its way (the approved look «الخريطة»,
/// 2026-12-18): the driver's way on the streets as a blue line, the driver,
/// the store and the delivery place, and the minutes left in a bubble half
/// way. The first route frames itself; afterwards the map stays where the
/// person moved it, and the round button brings it back.
class OrderRouteMap extends StatefulWidget {
  final OrderRoute? route;

  /// Shown when there is no route yet (the driver's last position, or the
  /// delivery place), then the default.
  final LatLng? driver;
  final LatLng? dropoff;

  const OrderRouteMap({super.key, this.route, this.driver, this.dropoff});

  @override
  State<OrderRouteMap> createState() => _OrderRouteMapState();
}

class _OrderRouteMapState extends State<OrderRouteMap> {
  static const _defaultCenter = LatLng(31.7054, 35.2024);
  final MapController _controller = MapController();
  bool _framed = false;
  bool _ready = false;

  @override
  void didUpdateWidget(OrderRouteMap old) {
    super.didUpdateWidget(old);
    if (!_framed && widget.route != null) _frameLater();
  }

  void _frameLater() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_ready) return;
      _frame();
    });
  }

  void _frame() {
    final route = widget.route;
    final points =
        route?.points ??
        [
          if (widget.driver != null) widget.driver!,
          if (widget.dropoff != null) widget.dropoff!,
        ];
    if (points.isEmpty) return;
    _framed = route != null;
    if (points.length == 1) {
      _controller.move(points.first, 15);
      return;
    }
    _controller.fitCamera(
      CameraFit.coordinates(
        coordinates: points,
        padding: const EdgeInsets.fromLTRB(48, 64, 48, 48),
        maxZoom: 17,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final route = widget.route;
    final driver = route?.driver ?? widget.driver;
    final dropoff = route?.dropoff ?? widget.dropoff;
    final store = route?.store;
    final center = driver ?? dropoff ?? _defaultCenter;
    return Stack(
      children: [
        FlutterMap(
          mapController: _controller,
          options: MapOptions(
            initialCenter: center,
            initialZoom: 15,
            minZoom: 8,
            maxZoom: 18,
            onMapReady: () {
              _ready = true;
              _frame();
            },
          ),
          children: [
            TileLayer(
              urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
              userAgentPackageName: 'com.swifora.app',
            ),
            if (route != null)
              PolylineLayer(
                key: const Key('routeLine'),
                polylines: [
                  Polyline(
                    points: route.points,
                    strokeWidth: 9,
                    color: Colors.white,
                    strokeCap: StrokeCap.round,
                    strokeJoin: StrokeJoin.round,
                  ),
                  Polyline(
                    points: route.points,
                    strokeWidth: 6,
                    color: routeBlue,
                    strokeCap: StrokeCap.round,
                    strokeJoin: StrokeJoin.round,
                    // A straight estimate is dashed: not the real way.
                    pattern: route.approximate
                        ? StrokePattern.dashed(segments: const [14, 8])
                        : const StrokePattern.solid(),
                  ),
                ],
              ),
            MarkerLayer(
              markers: [
                if (route != null)
                  Marker(
                    key: const Key('routeEtaBubble'),
                    point: route.middle,
                    width: 96,
                    height: 32,
                    child: Center(
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: routeBlue,
                          borderRadius: BorderRadius.circular(16),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 4,
                          ),
                          child: Text(
                            routeMinutesText(context, route),
                            style: const TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w700,
                              fontSize: 13,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                if (store != null)
                  Marker(
                    key: const Key('trackingStore'),
                    point: store,
                    width: 40,
                    height: 40,
                    child: _Pin(
                      color: scheme.tertiary,
                      onColor: scheme.onTertiary,
                      icon: Icons.storefront,
                      square: true,
                    ),
                  ),
                if (dropoff != null)
                  Marker(
                    key: const Key('trackingDropoff'),
                    point: dropoff,
                    width: 48,
                    height: 48,
                    alignment: Alignment.topCenter,
                    child: Semantics(
                      label: t('your_place'),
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
                    width: 44,
                    height: 44,
                    child: _Pin(
                      color: scheme.primary,
                      onColor: scheme.onPrimary,
                      icon: Icons.directions_car,
                    ),
                  ),
              ],
            ),
          ],
        ),
        PositionedDirectional(
          top: 12,
          end: 12,
          child: Material(
            color: scheme.surface,
            shape: const CircleBorder(),
            elevation: 2,
            child: IconButton(
              key: const Key('routeRecenter'),
              tooltip: t('route_center'),
              icon: Icon(Icons.my_location, color: scheme.primary),
              onPressed: _frame,
            ),
          ),
        ),
        PositionedDirectional(
          start: 8,
          bottom: 8,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: scheme.surface.withValues(alpha: 0.85),
              borderRadius: BorderRadius.circular(4),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
              child: Text(
                '© OpenStreetMap contributors',
                style: TextStyle(fontSize: 10, color: scheme.onSurfaceVariant),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// A round (or rounded square) mark with a white edge and an icon.
class _Pin extends StatelessWidget {
  final Color color;
  final Color onColor;
  final IconData icon;
  final bool square;

  const _Pin({
    required this.color,
    required this.onColor,
    required this.icon,
    this.square = false,
  });

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: color,
      shape: square ? BoxShape.rectangle : BoxShape.circle,
      borderRadius: square ? BorderRadius.circular(10) : null,
      border: Border.all(color: Colors.white, width: 3),
    ),
    child: Center(child: Icon(icon, color: onColor, size: 20)),
  );
}

/// «7 دقايق» (or «دقيقة»).
String routeMinutesText(BuildContext context, OrderRoute route) {
  final minutes = route.minutes;
  if (minutes <= 1) return AppLocalization.get(context, 'route_minute');
  return AppLocalization.get(
    context,
    'route_minutes',
  ).replaceAll('%s', '$minutes');
}

/// «2.1 كم» or «350 متر» along the way.
String routeDistanceText(BuildContext context, OrderRoute route) {
  final metres = route.distanceMeters;
  if (metres < 1000) {
    final rounded = ((metres / 10).round() * 10).clamp(10, 990);
    return AppLocalization.get(context, 'route_m').replaceAll('%s', '$rounded');
  }
  return AppLocalization.get(
    context,
    'route_km',
  ).replaceAll('%s', (metres / 1000).toStringAsFixed(1));
}

/// The big time on top of the sheet, then «بيوصلك الساعة 3:42 PM · 2.1 كم»
/// (or «بيوصل محلك …» for the store), and a grey line when the time is an
/// estimate or the driver's position is old.
class OrderRouteEta extends StatelessWidget {
  final OrderRoute route;
  final bool forStore;

  const OrderRouteEta({super.key, required this.route, this.forStore = false});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final eta = route.etaAt;
    final when = eta == null
        ? ''
        : t(
            forStore ? 'route_arrives_store' : 'route_arrives_you',
          ).replaceAll('%s', formatDisplayTime(eta));
    final line = [
      when,
      routeDistanceText(context, route),
    ].where((part) => part.isNotEmpty).join(' · ');
    final notes = [
      if (route.approximate) t('route_approximate'),
      if (route.stale) t('route_stale'),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Wrap(
          crossAxisAlignment: WrapCrossAlignment.end,
          spacing: 8,
          children: [
            Text(
              routeMinutesText(context, route),
              key: const Key('routeMinutes'),
              style: theme.textTheme.headlineSmall?.copyWith(
                fontWeight: FontWeight.w800,
                color: scheme.primary,
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(bottom: 3),
              child: Text(
                line,
                key: const Key('routeArrives'),
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ),
          ],
        ),
        if (notes.isNotEmpty)
          Text(
            notes.join(' · '),
            key: const Key('routeNote'),
            style: theme.textTheme.bodySmall?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
      ],
    );
  }
}

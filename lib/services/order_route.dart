import 'package:latlong2/latlong.dart';

/// The driver's way on the streets and the time of arrival (the owner,
/// 2026-12-18): GET /api/orders/:id/route. [points] start at the driver;
/// [target] is where it ends: the customer's place or the store.
/// [approximate]: the routing server did not answer, so the line is
/// straight and the time an estimate. [stale]: the driver's position is
/// more than 5 minutes old.
class OrderRoute {
  final List<LatLng> points;
  final int distanceMeters;
  final int durationSeconds;
  final DateTime? etaAt;
  final OrderRouteTarget target;
  final LatLng driver;
  final DateTime? driverUpdatedAt;
  final LatLng? store;
  final LatLng? dropoff;
  final bool approximate;
  final bool stale;

  const OrderRoute({
    required this.points,
    required this.distanceMeters,
    required this.durationSeconds,
    required this.target,
    required this.driver,
    this.etaAt,
    this.driverUpdatedAt,
    this.store,
    this.dropoff,
    this.approximate = false,
    this.stale = false,
  });

  /// The route in the server's answer, or null when there is none.
  static OrderRoute? fromJson(Object? json) {
    if (json is! Map) return null;
    final points = <LatLng>[];
    final raw = json['points'];
    if (raw is List) {
      for (final point in raw) {
        if (point is List &&
            point.length >= 2 &&
            point[0] is num &&
            point[1] is num) {
          points.add(
            LatLng((point[0] as num).toDouble(), (point[1] as num).toDouble()),
          );
        }
      }
    }
    final driver = _point(json['driver']);
    if (points.length < 2 || driver == null) return null;
    final rawDriver = json['driver'];
    return OrderRoute(
      points: points,
      distanceMeters: (json['distanceMeters'] as num?)?.round() ?? 0,
      durationSeconds: (json['durationSeconds'] as num?)?.round() ?? 0,
      etaAt: DateTime.tryParse(json['etaAt']?.toString() ?? '')?.toLocal(),
      target: json['target'] == 'store'
          ? OrderRouteTarget.store
          : OrderRouteTarget.dropoff,
      driver: driver,
      driverUpdatedAt: rawDriver is Map
          ? DateTime.tryParse(rawDriver['updatedAt']?.toString() ?? '')
          : null,
      store: _point(json['store']),
      dropoff: _point(json['dropoff']),
      approximate: json['approximate'] == true,
      stale: json['stale'] == true,
    );
  }

  static LatLng? _point(Object? value) {
    if (value is! Map) return null;
    final lat = value['lat'];
    final lng = value['lng'];
    if (lat is! num || lng is! num) return null;
    return LatLng(lat.toDouble(), lng.toDouble());
  }

  /// Whole minutes to go, at least 1.
  int get minutes => (durationSeconds / 60).ceil().clamp(1, 24 * 60);

  /// The point half way along the line, for the time bubble.
  LatLng get middle {
    var total = 0.0;
    const distance = Distance();
    final parts = <double>[];
    for (var i = 1; i < points.length; i++) {
      final part = distance.as(LengthUnit.Meter, points[i - 1], points[i]);
      parts.add(part);
      total += part;
    }
    var left = total / 2;
    for (var i = 0; i < parts.length; i++) {
      if (left <= parts[i] && parts[i] > 0) {
        final share = left / parts[i];
        final a = points[i];
        final b = points[i + 1];
        return LatLng(
          a.latitude + (b.latitude - a.latitude) * share,
          a.longitude + (b.longitude - a.longitude) * share,
        );
      }
      left -= parts[i];
    }
    return points[points.length ~/ 2];
  }
}

enum OrderRouteTarget { dropoff, store }

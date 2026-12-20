import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../services/localization_service.dart';

/// Palestine (the West Bank and Gaza) with a margin, as the server checks
/// it (storeFields.js): a point outside is a wrong reading (0,0 from a
/// failed GPS read, swapped numbers, a computer's browser guessing from the
/// internet — the owner found himself in Bangladesh, 2026-12-20).
final palestineBounds = LatLngBounds(
  const LatLng(31.0, 34.0),
  const LatLng(32.8, 35.8),
);

bool isInPalestine(LatLng point) =>
    point.latitude >= 31.0 &&
    point.latitude <= 32.8 &&
    point.longitude >= 34.0 &&
    point.longitude <= 35.8;

/// [point] when it is in Palestine, else null.
LatLng? palestinePointOrNull(LatLng? point) =>
    point != null && isInPalestine(point) ? point : null;

/// Ramallah, where a map with nothing to show starts.
const palestineDefaultCenter = LatLng(31.9038, 35.2034);

/// The one map of the whole app (the owner, 2026-12-20: «خريطة وحدة لكل
/// التطبيق»): the same streets, held inside Palestine (it never wanders to
/// another country), the round «رجّعني» button on top, the map's credit at
/// the bottom. Choosing a place and following a driver draw their own
/// layers ([layers]) over it: a pin, or the blue line.
class SwiforaMap extends StatelessWidget {
  final MapController controller;

  /// Where it opens; a point outside Palestine opens at Ramallah instead.
  final LatLng? initialCenter;
  final double initialZoom;
  final double maxZoom;
  final void Function(LatLng point)? onTap;
  final VoidCallback? onMapReady;

  /// What is drawn over the streets (markers, the blue line).
  final List<Widget> layers;

  /// «رجّعني»: shown when given.
  final VoidCallback? onRecenter;
  final Key recenterKey;

  const SwiforaMap({
    super.key,
    required this.controller,
    this.initialCenter,
    this.initialZoom = 13,
    this.maxZoom = 18,
    this.onTap,
    this.onMapReady,
    this.layers = const [],
    this.onRecenter,
    this.recenterKey = const Key('mapRecenter'),
  });

  /// The smallest zoom: the whole of Palestine fits, never the world.
  static const minZoom = 8.0;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final onTap = this.onTap;
    return Stack(
      children: [
        FlutterMap(
          mapController: controller,
          options: MapOptions(
            initialCenter:
                palestinePointOrNull(initialCenter) ?? palestineDefaultCenter,
            initialZoom: initialZoom,
            minZoom: minZoom,
            maxZoom: maxZoom,
            cameraConstraint: CameraConstraint.containCenter(
              bounds: palestineBounds,
            ),
            onMapReady: onMapReady,
            onTap: onTap == null ? null : (_, point) => onTap(point),
          ),
          children: [
            TileLayer(
              urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
              userAgentPackageName: 'com.swifora.app',
            ),
            ...layers,
          ],
        ),
        if (onRecenter != null)
          PositionedDirectional(
            top: 12,
            end: 12,
            child: Material(
              color: scheme.surface,
              shape: const CircleBorder(),
              elevation: 2,
              child: IconButton(
                key: recenterKey,
                tooltip: AppLocalization.get(context, 'route_center'),
                icon: Icon(Icons.my_location, color: scheme.primary),
                onPressed: onRecenter,
              ),
            ),
          ),
        PositionedDirectional(
          start: 8,
          bottom: 8,
          child: IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: scheme.surface.withValues(alpha: 0.85),
                borderRadius: BorderRadius.circular(4),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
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
        ),
      ],
    );
  }
}

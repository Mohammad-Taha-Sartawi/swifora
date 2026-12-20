import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';

import '../services/localization_service.dart';
import '../services/location_service.dart';
import '../services/theme_service.dart';
import '../widgets/swifora_map.dart';
import '../widgets/ui/app_feedback.dart';

/// Palestine with a margin, as the server checks it (storeFields.js).
bool isStoreLocationInPalestine(LatLng point) => isInPalestine(point);

/// The store's place on the map: a tap on the map, or the phone's current
/// location. Returns the chosen point, or null when left without choosing.
/// Also the customer's exact delivery place ([forDelivery]).
class StoreLocationPickerScreen extends StatefulWidget {
  final LatLng? initial;

  /// The texts: the store's place, or the customer's delivery place.
  final String titleKey;
  final String hintKey;
  final String outsideKey;

  const StoreLocationPickerScreen({super.key, this.initial})
    : titleKey = 'store_location_title',
      hintKey = 'store_location_hint',
      outsideKey = 'store_location_outside';

  /// Where the driver should deliver the customer's order.
  const StoreLocationPickerScreen.forDelivery({super.key, this.initial})
    : titleKey = 'dropoff_title',
      hintKey = 'dropoff_picker_hint',
      outsideKey = 'dropoff_outside';

  /// Where a ride starts or goods are loaded (a new order).
  const StoreLocationPickerScreen.forPickup({super.key, this.initial})
    : titleKey = 'pickup_title',
      hintKey = 'pickup_picker_hint',
      outsideKey = 'dropoff_outside';

  @override
  State<StoreLocationPickerScreen> createState() =>
      _StoreLocationPickerScreenState();
}

class _StoreLocationPickerScreenState extends State<StoreLocationPickerScreen> {
  final _mapController = MapController();
  LatLng? _point;
  bool _locating = false;

  @override
  void initState() {
    super.initState();
    _point = palestinePointOrNull(widget.initial);
  }

  /// «رجّعني»: back to the chosen place, or to Ramallah.
  void _recenter() {
    final point = _point;
    _mapController.move(
      point ?? palestineDefaultCenter,
      point == null ? 13 : 17,
    );
  }

  void _choose(LatLng point) {
    if (!isStoreLocationInPalestine(point)) {
      AppFeedback.error(
        context,
        AppLocalization.get(context, widget.outsideKey),
      );
      return;
    }
    setState(() => _point = point);
  }

  Future<void> _useMyLocation() async {
    setState(() => _locating = true);
    try {
      final access = await LocationService.ensureAccess();
      if (!mounted) return;
      if (access != LocationAccess.granted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'store_location_permission'),
        );
        return;
      }
      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 15),
        ),
      );
      if (!mounted) return;
      final point = LatLng(position.latitude, position.longitude);
      _choose(point);
      if (isStoreLocationInPalestine(point)) _mapController.move(point, 17);
    } catch (_) {
      if (mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'store_location_failed'),
        );
      }
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final point = _point;
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, widget.titleKey)),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsetsDirectional.all(AppSpacing.md),
            child: Text(
              AppLocalization.get(context, widget.hintKey),
              style: Theme.of(context).textTheme.bodyMedium,
            ),
          ),
          Expanded(
            child: SwiforaMap(
              controller: _mapController,
              initialCenter: point,
              initialZoom: point == null ? 13 : 17,
              maxZoom: 19,
              onTap: _choose,
              onRecenter: _recenter,
              layers: [
                if (point != null)
                  MarkerLayer(
                    markers: [
                      Marker(
                        point: point,
                        width: 48,
                        height: 48,
                        alignment: Alignment.topCenter,
                        child: Icon(
                          Icons.location_on,
                          size: 48,
                          color: scheme.error,
                        ),
                      ),
                    ],
                  ),
              ],
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsetsDirectional.all(AppSpacing.md),
              child: Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      key: const Key('storeUseMyLocation'),
                      onPressed: _locating ? null : _useMyLocation,
                      icon: _locating
                          ? const SizedBox.square(
                              dimension: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.my_location),
                      label: Text(
                        AppLocalization.get(context, 'store_location_mine'),
                      ),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: ElevatedButton.icon(
                      key: const Key('storeConfirmLocation'),
                      onPressed: point == null
                          ? null
                          : () => Navigator.pop(context, point),
                      icon: const Icon(Icons.check),
                      label: Text(
                        AppLocalization.get(context, 'store_location_confirm'),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

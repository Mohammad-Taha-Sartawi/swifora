import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../services/localization_service.dart';
import '../../services/location_catalog.dart';
import 'app_feedback.dart';

/// Opens the way to an order's delivery place in Google Maps, Waze or
/// another maps app on the phone.
///
/// Orders keep the place as the customer wrote it (neighbourhood, nearest
/// landmark) with the city/village and governorate, not coordinates, so the
/// maps app searches for that text; the trip starts from where the driver
/// is. Nothing is sent anywhere until the driver picks an app.
class DirectionsButton extends StatelessWidget {
  final Map<String, dynamic> order;

  /// A place of its own (the store's "lat,lng") instead of the order's
  /// delivery place, with its own words.
  final String? destination;
  final String labelKey;
  final String chooseKey;

  const DirectionsButton({super.key, required this.order})
    : destination = null,
      labelKey = 'directions',
      chooseKey = 'directions_choose_app';

  /// The way to the store a driver picks a store order up from.
  const DirectionsButton.toStore({super.key, required String this.destination})
    : order = const {},
      labelKey = 'directions_to_store',
      chooseKey = 'directions_choose_app_store';

  /// The way to the customer, for a store taking its own delivery
  /// («بوصّلها أنا»): the map point when there is one, else the place text.
  const DirectionsButton.toCustomer({
    super.key,
    required String this.destination,
  }) : order = const {},
       labelKey = 'directions_to_customer',
       chooseKey = 'directions_choose_app';

  /// The way to where a ride starts or goods are loaded (its driver).
  const DirectionsButton.toPickup({super.key, required String this.destination})
    : order = const {},
      labelKey = 'directions_to_pickup',
      chooseKey = 'directions_choose_app_pickup';

  /// "lat,lng" of a map location (`{lat, lng}`), or null.
  static String? coordinatesOf(Object? location) {
    if (location is! Map) return null;
    final lat = location['lat'];
    final lng = location['lng'];
    if (lat is! num || lng is! num) return null;
    return '$lat,$lng';
  }

  /// Opens [uri] outside the app; replaced in tests.
  @visibleForTesting
  static Future<bool> Function(Uri uri) launch = _launchExternally;

  static Future<bool> _launchExternally(Uri uri) =>
      launchUrl(uri, mode: LaunchMode.externalApplication);

  /// The text the maps app searches for: the place the customer wrote, then
  /// the city/village and the governorate in Arabic, and «فلسطين», so a
  /// place of the same name in another country is never found (the owner,
  /// 2026-12-20); empty when the order has no place.
  static String destinationOf(Map<String, dynamic> order) {
    final parts = <String>[];
    for (final key in const ['location', 'area', 'governorate']) {
      final raw = order[key]?.toString().trim() ?? '';
      final value = key == 'location' ? raw : LocationCatalog.arabicName(raw);
      if (value.isNotEmpty && !parts.contains(value)) parts.add(value);
    }
    if (parts.isEmpty) return '';
    if (!parts.any((part) => part.contains('فلسطين'))) parts.add('فلسطين');
    return parts.join('، ');
  }

  static Uri googleMapsUri(String destination, {bool navigate = true}) =>
      navigate
      ? Uri.https('www.google.com', '/maps/dir/', {
          'api': '1',
          'destination': destination,
          'travelmode': 'driving',
        })
      : Uri.https('www.google.com', '/maps/search/', {
          'api': '1',
          'query': destination,
        });

  static final _coordinates = RegExp(r'^-?\d+(\.\d+)?,-?\d+(\.\d+)?$');

  /// Coordinates ("lat,lng") go as a point, other text as a search.
  static Uri wazeUri(String destination, {bool navigate = true}) =>
      Uri.https('waze.com', '/ul', {
        if (_coordinates.hasMatch(destination))
          'll': destination
        else
          'q': destination,
        if (navigate) 'navigate': 'yes',
      });

  /// Any maps app on the phone: on Android a `geo:` link, which the phone
  /// offers to every maps app it has; on an iPhone Apple Maps. Null where
  /// there is no such link (the web).
  static Uri? otherMapsUri(String destination, {bool navigate = true}) {
    if (kIsWeb) return null;
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return Uri.parse('geo:0,0?q=${Uri.encodeComponent(destination)}');
      case TargetPlatform.iOS:
      case TargetPlatform.macOS:
        return Uri.https('maps.apple.com', '/', {
          navigate ? 'daddr' : 'q': destination,
          if (navigate) 'dirflg': 'd',
        });
      default:
        return null;
    }
  }

  /// Asks which maps app to open [destination] in (Google Maps, Waze or
  /// another one on the phone), then opens it; says so when it can't. The
  /// way there when [navigate], else the place itself.
  static Future<void> chooseMapsApp(
    BuildContext context, {
    required String destination,
    required String chooseKey,
    bool navigate = true,
    Future<bool> Function(Uri uri)? open,
  }) async {
    final other = otherMapsUri(destination, navigate: navigate);
    final uri = await showModalBottomSheet<Uri>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Text(
                AppLocalization.get(sheetContext, chooseKey),
                style: Theme.of(sheetContext).textTheme.titleMedium,
              ),
            ),
            const SizedBox(height: 8),
            ListTile(
              key: const Key('directionsGoogleMaps'),
              leading: const Icon(Icons.map_outlined),
              title: const Text('Google Maps'),
              onTap: () => Navigator.pop(
                sheetContext,
                googleMapsUri(destination, navigate: navigate),
              ),
            ),
            ListTile(
              key: const Key('directionsWaze'),
              leading: const Icon(Icons.navigation_outlined),
              title: const Text('Waze'),
              onTap: () => Navigator.pop(
                sheetContext,
                wazeUri(destination, navigate: navigate),
              ),
            ),
            if (other != null)
              ListTile(
                key: const Key('directionsOtherApp'),
                leading: const Icon(Icons.apps_outlined),
                title: Text(
                  AppLocalization.get(
                    sheetContext,
                    other.scheme == 'geo'
                        ? 'directions_other_app'
                        : 'directions_apple_maps',
                  ),
                ),
                onTap: () => Navigator.pop(sheetContext, other),
              ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (uri == null || !context.mounted) return;
    var opened = false;
    try {
      opened = await (open ?? launch)(uri);
    } catch (_) {
      opened = false;
    }
    if (!opened && context.mounted) {
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'directions_failed'),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    // The customer's exact place, when they set it on the map (sent to the
    // driver only once the order is theirs); else the address as written.
    final pin = this.destination == null
        ? coordinatesOf(order['dropoff'])
        : null;
    final destination = this.destination ?? pin ?? destinationOf(order);
    if (destination.isEmpty) return const SizedBox.shrink();
    final labelKey = pin != null ? 'directions_to_customer' : this.labelKey;
    final chooseKey = pin != null
        ? 'directions_choose_app_customer'
        : this.chooseKey;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: SizedBox(
        width: double.infinity,
        child: OutlinedButton.icon(
          key: this.destination == null
              ? Key('directions:${order['_id']}')
              : labelKey == 'directions_to_pickup'
              ? const Key('directionsToPickup')
              : const Key('directionsToStore'),
          onPressed: () => chooseMapsApp(
            context,
            destination: destination,
            chooseKey: chooseKey,
          ),
          icon: const Icon(Icons.directions_outlined, size: 18),
          label: Text(AppLocalization.get(context, labelKey)),
        ),
      ),
    );
  }
}

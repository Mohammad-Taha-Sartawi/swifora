import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../services/localization_service.dart';
import 'app_feedback.dart';

/// Opens the way to an order's delivery place in Google Maps or Waze.
///
/// Orders keep the place as the customer wrote it (neighbourhood, nearest
/// landmark) with the city/village and governorate, not coordinates, so the
/// maps app searches for that text; the trip starts from where the driver
/// is. Nothing is sent anywhere until the driver picks an app.
class DirectionsButton extends StatelessWidget {
  final Map<String, dynamic> order;

  const DirectionsButton({super.key, required this.order});

  /// Opens [uri] outside the app; replaced in tests.
  @visibleForTesting
  static Future<bool> Function(Uri uri) launch = _launchExternally;

  static Future<bool> _launchExternally(Uri uri) =>
      launchUrl(uri, mode: LaunchMode.externalApplication);

  /// The text the maps app searches for: the place the customer wrote, then
  /// the city/village and the governorate; empty when the order has none.
  static String destinationOf(Map<String, dynamic> order) {
    final parts = <String>[];
    for (final key in const ['location', 'area', 'governorate']) {
      final value = order[key]?.toString().trim() ?? '';
      if (value.isNotEmpty && !parts.contains(value)) parts.add(value);
    }
    return parts.join('، ');
  }

  static Uri googleMapsUri(String destination) => Uri.https(
    'www.google.com',
    '/maps/dir/',
    {'api': '1', 'destination': destination, 'travelmode': 'driving'},
  );

  static Uri wazeUri(String destination) =>
      Uri.https('waze.com', '/ul', {'q': destination, 'navigate': 'yes'});

  Future<void> _open(BuildContext context, Uri uri) async {
    var opened = false;
    try {
      opened = await launch(uri);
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

  Future<void> _choose(BuildContext context, String destination) async {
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
                AppLocalization.get(sheetContext, 'directions_choose_app'),
                style: Theme.of(sheetContext).textTheme.titleMedium,
              ),
            ),
            const SizedBox(height: 8),
            ListTile(
              key: const Key('directionsGoogleMaps'),
              leading: const Icon(Icons.map_outlined),
              title: const Text('Google Maps'),
              onTap: () =>
                  Navigator.pop(sheetContext, googleMapsUri(destination)),
            ),
            ListTile(
              key: const Key('directionsWaze'),
              leading: const Icon(Icons.navigation_outlined),
              title: const Text('Waze'),
              onTap: () => Navigator.pop(sheetContext, wazeUri(destination)),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (uri != null && context.mounted) await _open(context, uri);
  }

  @override
  Widget build(BuildContext context) {
    final destination = destinationOf(order);
    if (destination.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: SizedBox(
        width: double.infinity,
        child: OutlinedButton.icon(
          key: Key('directions:${order['_id']}'),
          onPressed: () => _choose(context, destination),
          icon: const Icon(Icons.directions_outlined, size: 18),
          label: Text(AppLocalization.get(context, 'directions')),
        ),
      ),
    );
  }
}

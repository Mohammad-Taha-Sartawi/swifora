import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:dio/dio.dart';
import 'api_config.dart';
import 'mobile_api_client.dart';
import 'session_storage.dart';
import 'session_token.dart';
import 'poll_gate.dart';

/// What the app may do with the GPS right now. [foregroundOnly]: allowed
/// only while the app is in use, when "all the time" was asked for.
enum LocationAccess {
  granted,
  foregroundOnly,
  denied,
  deniedForever,
  serviceDisabled,
}

class LocationService {
  static bool _initialized = false;

  /// Makes sure the app may use the GPS: the location service must be on
  /// and the permission granted (asked for when it was not decided yet).
  /// With [background], the permission must be "all the time" (the location
  /// is also collected while the app is closed): a second request asks for
  /// it (Android shows its settings page from Android 11).
  static Future<LocationAccess> ensureAccess({bool background = false}) async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        return LocationAccess.serviceDisabled;
      }
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (background && permission == LocationPermission.whileInUse) {
        permission = await Geolocator.requestPermission();
      }
      return switch (permission) {
        LocationPermission.deniedForever => LocationAccess.deniedForever,
        LocationPermission.denied ||
        LocationPermission.unableToDetermine => LocationAccess.denied,
        LocationPermission.whileInUse when background =>
          LocationAccess.foregroundOnly,
        _ => LocationAccess.granted,
      };
    } catch (_) {
      return LocationAccess.denied;
    }
  }

  /// A silent push asked for the location (also when the app is closed):
  /// sends it with the saved session.
  static Future<void> reportFromBackground() async {
    try {
      await ApiConfig.init();
      // On iPhone this runs in the app itself, which may hold the session
      // already (and a locked phone's Keychain may not be readable).
      final token = SessionToken.current ?? await SessionStorage().readToken();
      if (token == null || token.trim().isEmpty) return;
      await syncToBackend(token);
    } catch (_) {}
  }

  /// Opens the system page where the user can fix [access].
  static Future<void> openSettingsFor(LocationAccess access) async {
    try {
      if (access == LocationAccess.serviceDisabled) {
        await Geolocator.openLocationSettings();
      } else {
        await Geolocator.openAppSettings();
      }
    } catch (_) {}
  }

  /// At the app's start: the area, when the GPS may already be used. It
  /// never asks: a driver sees why first (the owner, 2026-12-18, Google
  /// Play's prominent disclosure), a customer is asked on their home.
  static Future<void> initialize() async {
    if (_initialized) return;
    _initialized = true;

    if (await needsAsking()) return;
    if (!await _requestLocationPermission()) return;

    final pos = await _safeGetCurrentPosition();
    if (pos == null) return;

    final area = await _findNearestArea(pos.latitude, pos.longitude);
    if (area != null) {
      ApiConfig.detectedArea = area;
    }
  }

  static Future<bool> _requestLocationPermission() async {
    final permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      final result = await Geolocator.requestPermission();
      if (result == LocationPermission.denied ||
          result == LocationPermission.deniedForever) {
        return false;
      }
    }
    if (permission == LocationPermission.deniedForever) return false;
    return true;
  }

  static Future<Position?> _safeGetCurrentPosition() async {
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) return null;
      return await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 10),
        ),
      );
    } catch (_) {
      return null;
    }
  }

  /// Asks the backend for the nearest Palestine governorate
  /// (`GET /api/locations/nearest`). The lookup used to decode a 46.5 MB
  /// bundled JSON asset on the UI thread every time it ran.
  static Future<String?> _findNearestArea(double lat, double lng) async {
    // Still near the last point looked up: same area, no request.
    final known = NearestAreaCache.reuse(lat, lng);
    if (known != null) return known;
    try {
      final dio = MobileApiClient.create(
        baseUrl: ApiConfig.apiUrl,
        connectTimeout: const Duration(seconds: 5),
        receiveTimeout: const Duration(seconds: 5),
      );
      final response = await dio.get(
        '/locations/nearest',
        queryParameters: {'lat': '$lat', 'lng': '$lng'},
      );
      final data = response.data;
      final area = data is Map ? data['area'] : null;
      if (area is! String || area.trim().isEmpty) return null;
      NearestAreaCache.remember(lat, lng, area.trim());
      return area.trim();
    } catch (_) {
      return null;
    }
  }

  /// Replaces [syncToBackend] in widget tests (there is no GPS there).
  @visibleForTesting
  static Future<void> Function(String token)? debugSyncOverride;

  /// Whether the location permission was not given yet and may still be
  /// asked for (false when it cannot be known).
  static Future<bool> needsAsking() async {
    try {
      return await Geolocator.checkPermission() == LocationPermission.denied;
    } catch (_) {
      return false;
    }
  }

  /// Sends the location now. With [ask], the permission is asked for first
  /// when it was not decided yet (the customer's home).
  ///
  /// Asked again while one is still under way (the 10-second updates of a
  /// delivery on a slow network), the caller waits for that one.
  static Future<void> syncToBackend(String token, {bool ask = false}) {
    final override = debugSyncOverride;
    if (override != null) return override(token);
    return _syncs[token] ??= _sync(token, ask: ask).whenComplete(() {
      // A block: returning the removed future would wait for itself.
      _syncs.remove(token);
    });
  }

  static final Map<String, Future<void>> _syncs = {};

  static Future<void> _sync(String token, {required bool ask}) async {
    if (ask && await needsAsking()) await ensureAccess();
    final pos = await _safeGetCurrentPosition();
    if (pos == null) return;
    await sendPosition(token, pos);
  }

  /// Sends [pos] as the user's location (`PUT /users/location`), with the
  /// area it lies in. Used for a fresh GPS fix and for the positions of a
  /// delivery's location stream (see DeliveryLocationSharing).
  ///
  /// One at a time, given up after [sendTimeout]: with no network the
  /// updates do not pile up; the next one, a few seconds later, is fresher.
  static Future<void> sendPosition(String token, Position pos) async {
    if (!_sending.add(token)) return;
    try {
      await _send(token, pos);
    } finally {
      _sending.remove(token);
    }
  }

  static const Duration sendTimeout = Duration(seconds: 10);
  static final Set<String> _sending = {};

  static Future<void> _send(String token, Position pos) async {
    final area = await _findNearestArea(pos.latitude, pos.longitude);
    if (area != null) {
      ApiConfig.detectedArea = area;
    }

    try {
      final dio = MobileApiClient.create(
        baseUrl: ApiConfig.apiUrl,
        connectTimeout: sendTimeout,
        receiveTimeout: sendTimeout,
      );

      await dio
          .put(
            '/users/location',
            data: {
              'latitude': pos.latitude,
              'longitude': pos.longitude,
              'area': area,
              'isMocked': pos.isMocked,
              'accuracy': pos.accuracy,
            },
            options: Options(
              headers: {'Authorization': 'Bearer $token'},
              sendTimeout: sendTimeout,
            ),
          )
          .timeout(sendTimeout);
    } catch (_) {}
  }
}

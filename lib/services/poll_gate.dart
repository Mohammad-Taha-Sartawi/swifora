import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'socket_service.dart';

/// Whether a screen's periodic refresh should really ask the server now.
///
/// Screens refresh on a timer as a safety net: the live connection already
/// brings new orders, offers, status changes and replies as they happen. A
/// refresh is skipped while the app is in the background (the screens
/// refresh when it comes back) and while another screen covers this one;
/// with the live connection up it runs at most every [whenLive], and without
/// it on every tick of the screen's own timer, as before.
class PollGate {
  PollGate({this.whenLive = liveInterval, DateTime Function()? clock})
    : _clock = clock ?? (() => debugNow()) {
    // The screen loads its data when it opens.
    _lastRun = _clock();
  }

  /// How often a screen refreshes while the live connection is up.
  static const Duration liveInterval = Duration(seconds: 60);

  /// The time, for widget tests (whose timers run on a fake clock).
  @visibleForTesting
  static DateTime Function() debugNow = DateTime.now;

  final Duration whenLive;
  final DateTime Function() _clock;
  late DateTime _lastRun;

  /// True when the refresh for [context]'s screen should run now (and
  /// counts it as run).
  bool shouldRun(BuildContext context) {
    if (!appInForeground || !context.mounted) return false;
    if (ModalRoute.isCurrentOf(context) == false) return false;
    final now = _clock();
    if (SocketService.instance.isConnected &&
        now.difference(_lastRun) < whenLive) {
      return false;
    }
    _lastRun = now;
    return true;
  }

  /// The app is on screen (not in the background or being closed).
  static bool get appInForeground {
    final state = WidgetsBinding.instance.lifecycleState;
    return state == null || state == AppLifecycleState.resumed;
  }
}

/// The routine GPS updates of a driver on a delivery (the dashboard and the
/// active orders screen both send one every 10 seconds, so the customer
/// follows the driver closely): one at most every [gap], whichever screen
/// asks.
class GpsSyncThrottle {
  GpsSyncThrottle._();

  static const Duration gap = Duration(seconds: 8);
  static DateTime? _last;

  /// True when a routine update is due now (and counts it as sent).
  static bool take([DateTime? now]) {
    final at = now ?? DateTime.now();
    final last = _last;
    if (last != null && at.difference(last) < gap) return false;
    _last = at;
    return true;
  }

  @visibleForTesting
  static void reset() => _last = null;
}

/// The area name of the last GPS point looked up (`/locations/nearest`):
/// reused while the phone stays within [radiusMeters] of it, for up to
/// [maxAge], instead of asking the server on every location update.
class NearestAreaCache {
  NearestAreaCache._();

  static const double radiusMeters = 1000;
  static const Duration maxAge = Duration(minutes: 10);

  static double? _latitude;
  static double? _longitude;
  static DateTime? _at;
  static String? _area;

  /// The area found for a point near ([latitude], [longitude]) recently, if
  /// any.
  static String? reuse(double latitude, double longitude, [DateTime? now]) {
    final at = _at;
    final area = _area;
    if (at == null || area == null) return null;
    if ((now ?? DateTime.now()).difference(at) > maxAge) return null;
    final meters = distanceMeters(_latitude!, _longitude!, latitude, longitude);
    return meters <= radiusMeters ? area : null;
  }

  static void remember(
    double latitude,
    double longitude,
    String area, [
    DateTime? now,
  ]) {
    _latitude = latitude;
    _longitude = longitude;
    _area = area;
    _at = now ?? DateTime.now();
  }

  @visibleForTesting
  static void reset() {
    _latitude = _longitude = null;
    _at = null;
    _area = null;
  }

  /// Great-circle distance in meters.
  static double distanceMeters(
    double lat1,
    double lng1,
    double lat2,
    double lng2,
  ) {
    const earth = 6371000.0;
    double rad(double d) => d * math.pi / 180;
    final dLat = rad(lat2 - lat1);
    final dLng = rad(lng2 - lng1);
    final a =
        math.pow(math.sin(dLat / 2), 2) +
        math.cos(rad(lat1)) *
            math.cos(rad(lat2)) *
            math.pow(math.sin(dLng / 2), 2);
    return 2 * earth * math.asin(math.min(1, math.sqrt(a)));
  }
}

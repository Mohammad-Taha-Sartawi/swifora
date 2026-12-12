import 'dart:async';
import 'dart:ui' show Color;

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';

import 'localization_service.dart';
import 'location_service.dart';
import 'poll_gate.dart';
import 'provider_service.dart';

/// The words of the notification Android shows while the location is shared.
@immutable
class DeliveryLocationNotice {
  const DeliveryLocationNotice({
    required this.title,
    required this.text,
    required this.channelName,
  });

  /// The notice in [languageCode] ('ar' or 'en').
  factory DeliveryLocationNotice.forLanguage(String languageCode) =>
      DeliveryLocationNotice(
        title: AppLocalization.getForLanguage(
          languageCode,
          'delivery_location_notice_title',
        ),
        text: AppLocalization.getForLanguage(
          languageCode,
          'delivery_location_notice_text',
        ),
        channelName: AppLocalization.getForLanguage(
          languageCode,
          'delivery_location_notice_channel',
        ),
      );

  final String title;
  final String text;
  final String channelName;
}

/// Shares a driver's location with the customer during a delivery, also
/// while the app is in the background (the driver follows directions in
/// Google Maps or Waze).
///
/// While a delivery is under way (an order accepted or being delivered) a
/// GPS position stream runs. On Android it runs in a foreground service of
/// type "location", which shows a persistent notification; on iOS it uses
/// the "location" background mode (the blue location indicator). It is
/// started only while the app is on screen, so the "while in use" location
/// permission is enough. Positions are sent at most every
/// [GpsSyncThrottle.gap], shared with the screens' 10-second updates.
///
/// When the delivery ends (delivered, cancelled, returned, no delivery
/// left) or the driver signs out, the stream and the notification stop.
/// When the stream cannot start (no permission, GPS off, web), nothing
/// changes: the screens keep sending the location every 10 seconds while
/// the app is open.
class DeliveryLocationSharing {
  DeliveryLocationSharing({
    bool? supported,
    Future<bool> Function()? canUseLocation,
    Stream<Position> Function(DeliveryLocationNotice notice)? positionStream,
    Future<void> Function(String token, Position position)? send,
    bool Function()? takeTurn,
    bool Function()? isAppVisible,
    Future<bool?> Function(String token)? stillOnDelivery,
    this.recheckEvery = const Duration(minutes: 1),
  }) : _supported = supported ?? _platformSupported,
       _canUseLocation = canUseLocation ?? _defaultCanUseLocation,
       _positionStream = positionStream ?? _defaultPositionStream,
       _send = send ?? LocationService.sendPosition,
       _takeTurn = takeTurn ?? (() => GpsSyncThrottle.take()),
       _isAppVisible = isAppVisible ?? (() => PollGate.appInForeground),
       _stillOnDelivery = stillOnDelivery ?? _defaultStillOnDelivery;

  /// The one used by the app.
  static DeliveryLocationSharing instance = DeliveryLocationSharing();

  final bool _supported;
  final Future<bool> Function() _canUseLocation;
  final Stream<Position> Function(DeliveryLocationNotice notice)
  _positionStream;
  final Future<void> Function(String token, Position position) _send;
  final bool Function() _takeTurn;
  final bool Function() _isAppVisible;
  final Future<bool?> Function(String token) _stillOnDelivery;

  /// How often the server is asked whether the delivery is still under way
  /// while sharing (an order cancelled while the app is in the background).
  final Duration recheckEvery;

  String? _token;
  bool _wanted = false;
  bool _starting = false;
  DeliveryLocationNotice _notice = DeliveryLocationNotice.forLanguage('ar');
  StreamSubscription<Position>? _subscription;
  Timer? _recheckTimer;

  /// Changes each time sharing is stopped, so a start that was waiting for
  /// the permission check does not go on after a stop.
  int _generation = 0;

  /// Whether the location stream (and on Android its notification) runs.
  bool get isSharing => _subscription != null;

  /// Tells whether the driver with [token] is on a delivery now: starts the
  /// sharing (when the app is on screen) or stops it. [languageCode] is the
  /// app's language, for the notification's words. Safe to call often.
  void update({
    required String token,
    required bool onDelivery,
    String? languageCode,
  }) {
    if (!onDelivery) {
      stop();
      return;
    }
    if (_token != null && _token != token) stop();
    _token = token;
    _wanted = true;
    if (languageCode != null) {
      _notice = DeliveryLocationNotice.forLanguage(languageCode);
    }
    unawaited(_start());
  }

  /// Stops the sharing and removes the notification (the delivery ended or
  /// the driver signed out).
  void stop() {
    _generation++;
    _wanted = false;
    _starting = false;
    _token = null;
    _recheckTimer?.cancel();
    _recheckTimer = null;
    final subscription = _subscription;
    _subscription = null;
    if (subscription != null) unawaited(_cancelQuietly(subscription));
  }

  Future<void> _start() async {
    if (!_supported || _subscription != null || _starting) return;
    // A foreground service may only be started while the app is on screen;
    // the screens call [update] again when the app comes back.
    if (!_isAppVisible()) return;
    _starting = true;
    final generation = _generation;
    var allowed = false;
    try {
      allowed = await _canUseLocation();
    } catch (_) {
      allowed = false;
    }
    if (generation != _generation) return;
    _starting = false;
    if (!allowed || !_wanted || _subscription != null) return;
    try {
      _subscription = _positionStream(_notice).listen(
        _onPosition,
        onError: (Object _) => _streamFailed(generation),
        onDone: () => _streamFailed(generation),
        cancelOnError: true,
      );
    } catch (_) {
      _subscription = null;
      return;
    }
    _recheckTimer?.cancel();
    _recheckTimer = Timer.periodic(recheckEvery, (_) => _recheck(generation));
  }

  void _onPosition(Position position) {
    final token = _token;
    if (token == null || !_wanted) return;
    if (!_takeTurn()) return;
    unawaited(_sendQuietly(token, position));
  }

  /// The stream ended or failed (permission withdrawn, GPS turned off):
  /// back to the screens' updates; the next [update] tries again.
  void _streamFailed(int generation) {
    if (generation != _generation) return;
    _subscription = null;
    _recheckTimer?.cancel();
    _recheckTimer = null;
  }

  Future<void> _recheck(int generation) async {
    final token = _token;
    if (token == null) return;
    bool? onDelivery;
    try {
      onDelivery = await _stillOnDelivery(token);
    } catch (_) {
      onDelivery = null;
    }
    // Unknown (no network): keep sharing.
    if (onDelivery == false && generation == _generation) stop();
  }

  Future<void> _sendQuietly(String token, Position position) async {
    try {
      await _send(token, position);
    } catch (_) {}
  }

  static Future<void> _cancelQuietly(StreamSubscription<Position> s) async {
    try {
      await s.cancel();
    } catch (_) {}
  }

  static bool get _platformSupported =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.android ||
          defaultTargetPlatform == TargetPlatform.iOS);

  /// The GPS is on and the location may be used (never asks: the app asks
  /// for the permission elsewhere).
  static Future<bool> _defaultCanUseLocation() async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) return false;
      final permission = await Geolocator.checkPermission();
      return permission == LocationPermission.whileInUse ||
          permission == LocationPermission.always;
    } catch (_) {
      return false;
    }
  }

  static Stream<Position> _defaultPositionStream(
    DeliveryLocationNotice notice,
  ) {
    final LocationSettings settings;
    if (defaultTargetPlatform == TargetPlatform.android) {
      settings = AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 0,
        intervalDuration: const Duration(seconds: 10),
        foregroundNotificationConfig: ForegroundNotificationConfig(
          notificationTitle: notice.title,
          notificationText: notice.text,
          notificationChannelName: notice.channelName,
          notificationIcon: const AndroidResource(
            name: 'ic_stat_swifora',
            defType: 'drawable',
          ),
          // The brand teal (notification_color).
          color: const Color(0xFF00838F),
          // Positions keep coming with the screen off.
          enableWakeLock: true,
          setOngoing: true,
        ),
      );
    } else {
      settings = AppleSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 10,
        activityType: ActivityType.automotiveNavigation,
        pauseLocationUpdatesAutomatically: false,
        allowBackgroundLocationUpdates: true,
        showBackgroundLocationIndicator: true,
      );
    }
    return Geolocator.getPositionStream(locationSettings: settings);
  }

  /// Whether the driver still has an order accepted or being delivered;
  /// null when the server could not be asked.
  static Future<bool?> _defaultStillOnDelivery(String token) async {
    try {
      final orders = await ProviderService().getMyOrders(token);
      return orders.any(
        (o) => o['status'] == 'accepted' || o['status'] == 'fulfilling',
      );
    } catch (_) {
      return null;
    }
  }
}

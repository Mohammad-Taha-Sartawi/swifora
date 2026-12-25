import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import 'api_config.dart';
import 'app_update_service.dart';
import 'firebase_bootstrap.dart';
import 'location_service.dart';
import 'mobile_api_client.dart';
import 'new_order_sound.dart';
import 'order_chat_service.dart';
import 'socket_service.dart';

/// A silent push: the server wants this driver's location (orders while in
/// other governorates). Nothing is shown.
const locationRefreshPushType = 'location_refresh';

/// A new order a driver can take; it has its own sound.
const newOrderPushType = 'new_order';

/// A new order that reached a store; it rings as a driver's does.
const storeNewOrderPushType = 'store_new_order';

/// Runs in a background isolate when a push arrives while the app is in the
/// background or closed. The system tray shows the notification by itself
/// (the server sends a `notification` block on the `swifora_notify_v3`
/// channel, or `swifora_new_order_v3` for a new order; both ring with
/// Swifora's own sound); a
/// silent location request sends the location.
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {
  await FirebaseBootstrap.initialize();
  if (message.data['type'] == locationRefreshPushType) {
    await LocationService.reportFromBackground();
  }
}

/// A push that arrived while the app was open.
class ForegroundPush {
  const ForegroundPush({
    required this.title,
    required this.body,
    required this.data,
  });

  final String title;
  final String body;
  final Map<String, dynamic> data;
}

class PushNotificationService {
  static final PushNotificationService instance = PushNotificationService._();

  PushNotificationService._();

  bool _started = false;
  String? _authToken;
  String? _deviceToken;
  final List<StreamSubscription<dynamic>> _subs = [];

  /// Pushes received while the app is open, signed in or not; kept after
  /// sign-out (see [listenForeground]).
  Future<void>? _foregroundListening;

  final StreamController<Map<String, dynamic>> _openedController =
      StreamController<Map<String, dynamic>>.broadcast();
  final StreamController<ForegroundPush> _foregroundController =
      StreamController<ForegroundPush>.broadcast();

  /// Data of a notification the user tapped. The home screens listen and
  /// open the related screen.
  Stream<Map<String, dynamic>> get onOpened => _openedController.stream;

  /// Pushes received while the app is in the foreground (Android does not
  /// show those in the tray).
  Stream<ForegroundPush> get onForeground => _foregroundController.stream;

  /// A tap that arrived before any home screen was listening (the app was
  /// launched from the notification). Read once with [takePendingOpen].
  Map<String, dynamic>? _pendingOpen;

  /// Returns and clears the notification that launched the app, if any.
  Map<String, dynamic>? takePendingOpen() {
    final pending = _pendingOpen;
    _pendingOpen = null;
    return pending;
  }

  @visibleForTesting
  void handleOpened(Map<String, dynamic> data) {
    // An update notice opens the update message, not a screen.
    if (data['type']?.toString() == appUpdatePushType) {
      AppUpdateService.instance.requestCheck();
      return;
    }
    // A new order tapped: it is opened, so it stops ringing.
    final ringKind = _ringKindOf(data);
    if (ringKind != null) NewOrderSound.seen(ringKind);
    if (_openedController.hasListener) {
      _openedController.add(data);
    } else {
      _pendingOpen = data;
    }
  }

  /// Push types the open app already shows through its live connection
  /// (a broadcast opens its own pop-up), so a second message is not shown.
  static const shownByLiveConnection = {'broadcast'};

  /// Push types the open app shows through its live connection while that
  /// connection is up (a new rating); without it the push is shown.
  static const shownWhileConnected = {'new_rating'};

  /// 'order' / 'store_order' for a new order's push, else null.
  static String? _ringKindOf(Map<String, dynamic> data) =>
      ringKindOfType(data['type']?.toString());

  /// The same for a notification's [type].
  static String? ringKindOfType(String? type) => switch (type) {
    newOrderPushType => 'order',
    storeNewOrderPushType => 'store_order',
    _ => null,
  };

  @visibleForTesting
  void handleForeground(ForegroundPush push) {
    // The server ringing a new order again (services/orderRings.js): the
    // open app rings by itself, so nothing while it does; else it starts
    // ringing again here (back from the background), not shown twice.
    if (push.data['ringRepeat']?.toString() == '1' &&
        _ringKindOf(push.data) != null) {
      if (!NewOrderSound.isRepeating) NewOrderSound.playAndRepeat();
      return;
    }
    // A silent location request: send it, show nothing.
    if (push.data['type']?.toString() == locationRefreshPushType) {
      final token = _authToken;
      if (token != null) unawaited(LocationService.syncToBackend(token));
      return;
    }
    // An update notice: the app shows its own update message.
    if (push.data['type']?.toString() == appUpdatePushType) {
      AppUpdateService.instance.requestCheck();
      return;
    }
    // Shown by the live connection, which has no sound of its own: it rings
    // here, once, as every notification does (the owner, 2026-12-18).
    if (shownByLiveConnection.contains(push.data['type']?.toString()) ||
        (shownWhileConnected.contains(push.data['type']?.toString()) &&
            SocketService.instance.isConnected)) {
      unawaited(NewOrderSound.playNotice());
      return;
    }
    // A store's new order also arrives live, and the store's home rings for
    // it: nothing more while it rings. Without the live connection the push
    // is the only news of it, and rings again as the live one does.
    if (push.data['type']?.toString() == storeNewOrderPushType) {
      if (!SocketService.instance.isConnected) {
        NewOrderSound.playAndRepeat();
      } else if (!NewOrderSound.isRepeating) {
        unawaited(NewOrderSound.play());
      }
      _foregroundController.add(push);
      return;
    }
    // A new order sounds the same as when the app is closed, and again
    // until the driver has seen it.
    final isNewOrder = push.data['type']?.toString() == newOrderPushType;
    if (isNewOrder) {
      NewOrderSound.playAndRepeat();
    }
    // A message in the chat that is open on screen is already shown there.
    const chatTypes = {'order_chat', 'store_order_chat'};
    if (chatTypes.contains(push.data['type']?.toString()) &&
        push.data['orderId']?.toString() == OrderChatPresence.openOrderId) {
      return;
    }
    // Any other notice shown rings once with the short Swifora sound, as
    // it would with the app closed (the owner, 2026-12-23).
    if (!isNewOrder) unawaited(NewOrderSound.playNotice());
    _foregroundController.add(push);
  }

  /// Starts showing pushes that arrive while the app is open, also on the
  /// sign-in screen: a frozen account is sent there, and the push that it
  /// is active again arrives while the app is open. Registers nothing with
  /// the server; called by [start] and by the sign-in screen, once in all.
  Future<void> listenForeground() => _foregroundListening ??= _listen();

  Future<void> _listen() async {
    if (!await FirebaseBootstrap.initialize()) return;
    try {
      FirebaseMessaging.onMessage.listen((message) {
        final notification = message.notification;
        handleForeground(
          ForegroundPush(
            title: notification?.title ?? '',
            body: notification?.body ?? '',
            data: message.data,
          ),
        );
      });
    } catch (error) {
      debugPrint('Foreground push listener skipped: $error');
    }
  }

  /// A tapped push with its title: some notices are known by it only
  /// ([isPapersNotice]).
  static Map<String, dynamic> _tapped(RemoteMessage message) => {
    'title': ?message.notification?.title,
    ...message.data,
  };

  Future<void> start(String authToken) async {
    if (_started) return;
    _started = true;
    _authToken = authToken;
    NewOrderSound.seenReporter = (kind) => unawaited(reportOrdersSeen(kind));

    if (!await FirebaseBootstrap.initialize()) {
      return;
    }

    final FirebaseMessaging messaging;
    try {
      messaging = FirebaseMessaging.instance;
      await messaging.requestPermission(alert: true, badge: true, sound: true);
      FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
    } catch (error) {
      debugPrint('Push notification setup skipped: $error');
      return;
    }

    // Live pushes and taps do not wait for the device's token: on iPhone it
    // may not be in yet right after start (then it is asked again below).
    try {
      _subs.add(
        // ignore: deprecated_member_use
        messaging.onTokenRefresh.listen((token) {
          _deviceToken = token;
          unawaited(_register(token));
        }),
      );

      await listenForeground();

      // Tapped while the app was in the background.
      _subs.add(
        FirebaseMessaging.onMessageOpenedApp.listen(
          (message) => handleOpened(_tapped(message)),
        ),
      );

      // Tapped while the app was closed: delivered once, after login.
      final initial = await messaging.getInitialMessage();
      if (initial != null) {
        handleOpened(_tapped(initial));
      }
    } catch (error) {
      debugPrint('Push notification listeners skipped: $error');
    }

    await _fetchToken(messaging);
  }

  /// The device's token, sent to the server. On iPhone it fails while the
  /// system has not given the app its push address yet: asked again a few
  /// times, a little later each time.
  Future<void> _fetchToken(FirebaseMessaging messaging) async {
    for (var attempt = 1; attempt <= 4; attempt++) {
      if (!_started) return;
      try {
        // ignore: deprecated_member_use
        final token = await messaging.getToken();
        if (token != null && token.isNotEmpty) {
          _deviceToken = token;
          await _register(token);
        }
        return;
      } catch (error) {
        debugPrint('Push token not ready ($attempt): $error');
        if (attempt == 4) return;
        await Future<void>.delayed(Duration(seconds: 5 * attempt));
      }
    }
  }

  Future<void> _register(String token) async {
    final auth = _authToken;
    if (auth == null || token.isEmpty) return;

    try {
      final dio = _client(auth);
      // The app's version, so an update notice reaches only older ones.
      final appBuild = await AppUpdateService.instance.currentBuild();
      await dio.post(
        '/users/push-token',
        data: {
          'token': token,
          'platform': Platform.isIOS ? 'ios' : 'android',
          'appBuild': ?appBuild,
          // This app has the sounds of 2026-12-23 («توقيع سويفورا»); without
          // it the server names the ones before (pushNotifications.js).
          'soundSet': 2,
          // It can show the window of the new terms (LegalConsentGate).
          'legalWindow': true,
          // It says when a new order is opened ([reportOrdersSeen]), so the
          // server may ring it again until then (services/orderRings.js).
          'ringRepeat': true,
        },
      );
    } catch (_) {
      // Registration retries on the next token refresh or app start.
    }
  }

  /// The new orders of [kind] ('order' / 'store_order') were opened or
  /// silenced: the server stops ringing them again. A failure only means it
  /// rings again; the next opening tells it.
  Future<void> reportOrdersSeen(String kind) async {
    final auth = _authToken;
    if (auth == null) return;
    try {
      await _client(auth).post('/users/order-rings/seen', data: {'kind': kind});
    } catch (_) {}
  }

  /// Stops delivery to this device for the signed-in account. Call it before
  /// revoking the session: the token removal needs a valid session. (The
  /// server also drops the account's tokens on logout.)
  Future<void> stop() async {
    for (final sub in _subs) {
      await sub.cancel();
    }
    _subs.clear();
    _pendingOpen = null;

    final auth = _authToken;
    final deviceToken = _deviceToken;
    _started = false;
    _authToken = null;
    _deviceToken = null;
    NewOrderSound.seenReporter = null;

    if (auth == null) return;

    try {
      final dio = _client(auth);
      final data = <String, dynamic>{};
      if (deviceToken != null) {
        data['token'] = deviceToken;
      }
      await dio.delete('/users/push-token', data: data);
    } catch (_) {}
  }

  Dio _client(String authToken) => MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    headers: {
      'Authorization': 'Bearer $authToken',
      'Content-Type': 'application/json',
    },
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 15),
  );
}

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

/// The new-order sound while the app is open, and the short one of every
/// other notification ([playNotice]). With the app in the background or
/// closed, Android plays them from the `swifora_new_order_v3` and
/// `swifora_notify_v3` notification channels (NotificationChannels.kt);
/// while it is open no notification is shown, so the app asks for the
/// sound itself.
///
/// A new order rings again every 15 seconds until it is opened (the owner,
/// 2026-12-24: «كل 15 ثانية ترن كمان مرة لحد ما ينفتح الطلب»; before, every
/// 5 seconds for 30 seconds), for the available driver and for the store.
/// It stops when they open it or press «سكّت» on the gold card
/// (NewOrderRingCard), which also tells the server ([seen]) so the phone
/// stops ringing with the app closed (services/orderRings.js), when the app
/// leaves the screen (the server's pushes ring there), or when no new order
/// is left ([stopRepeating]). [ringingSince] drives the card.
class NewOrderSound {
  NewOrderSound._();

  static const _channel = MethodChannel('swifora/sound');

  static const repeatEvery = Duration(seconds: 15);

  /// Tells the server the new orders were opened: 'order' (a driver's) or
  /// 'store_order' (a store's). Set by PushNotificationService while signed in.
  static void Function(String kind)? seenReporter;

  /// When the latest new order started ringing, while it rings; null once
  /// it stopped.
  static final ValueNotifier<DateTime?> ringingSince = ValueNotifier(null);

  /// Plays the new-order sound; replaced in tests.
  @visibleForTesting
  static Future<void> Function() player = () => _playOnDevice('playNewOrder');

  /// Plays the short sound of any other notification; replaced in tests.
  @visibleForTesting
  static Future<void> Function() noticePlayer = () =>
      _playOnDevice('playNotice');

  static Timer? _repeat;
  static AppLifecycleListener? _lifecycle;

  /// Whether the sound is still ringing again.
  static bool get isRepeating => _repeat != null;

  /// The new-order sound, once.
  static Future<void> play() => _try(player);

  /// The short sound, once: any notification that is not a new order (the
  /// owner, 2026-12-23).
  static Future<void> playNotice() => _try(noticePlayer);

  static Future<void> _try(Future<void> Function() sound) async {
    try {
      await sound();
    } catch (error) {
      // No sound is not worth failing over: the notification still shows.
      debugPrint('Notification sound skipped: $error');
    }
  }

  /// Plays now and again every [repeatEvery] until it is stopped; a newer
  /// order rings at once and counts the 15 seconds from there.
  static void playAndRepeat() {
    unawaited(play());
    ringingSince.value = DateTime.now();
    _repeat?.cancel();
    _repeat = Timer.periodic(repeatEvery, (_) => unawaited(play()));
    if (_lifecycle != null) return;
    // Out of sight the server rings it (services/orderRings.js): no sound
    // from the app.
    _lifecycle = AppLifecycleListener(
      onStateChange: (state) {
        if (state != AppLifecycleState.resumed) stopRepeating();
      },
    );
  }

  /// The new orders of [kind] were opened (or silenced): no more ringing,
  /// here or from the server.
  static void seen(String kind) {
    stopRepeating();
    try {
      seenReporter?.call(kind);
    } catch (error) {
      debugPrint('New order seen not reported: $error');
    }
  }

  /// Stops ringing again (the sound playing now ends on its own).
  static void stopRepeating() {
    _repeat?.cancel();
    _repeat = null;
    ringingSince.value = null;
    _lifecycle?.dispose();
    _lifecycle = null;
  }

  static Future<void> _playOnDevice(String method) async {
    if (kIsWeb) return;
    // Android and iPhone play it natively (MainActivity.kt, AppDelegate.swift).
    if (defaultTargetPlatform != TargetPlatform.android &&
        defaultTargetPlatform != TargetPlatform.iOS) {
      return;
    }
    await _channel.invokeMethod<bool>(method);
  }
}

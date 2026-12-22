import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

/// The new-order sound while the app is open. With the app in the
/// background or closed, Android plays it from the `swifora_new_order_v2`
/// notification channel (NotificationChannels.kt); while it is open no
/// notification is shown, so the app asks for the sound itself.
///
/// A new order rings again every 5 seconds for 30 seconds after the latest
/// one, for the available driver and for the store (the owner, 2026-12-18:
/// «تتكرر حتى يفتحها»; it was every 20 seconds and any touch stopped it).
/// It stops when they open it or press «سكّت» on the gold card
/// (NewOrderRingCard), when the app leaves the screen, or when no new order
/// is left ([stopRepeating]). [ringingSince] drives the card.
class NewOrderSound {
  NewOrderSound._();

  static const _channel = MethodChannel('swifora/sound');

  static const repeatEvery = Duration(seconds: 5);
  static const repeatFor = Duration(seconds: 30);

  /// When the latest new order started ringing, while it rings; null once
  /// it stopped.
  static final ValueNotifier<DateTime?> ringingSince = ValueNotifier(null);

  /// Plays the sound; replaced in tests.
  @visibleForTesting
  static Future<void> Function() player = _playOnDevice;

  static Timer? _repeat;
  static int _ringsLeft = 0;
  static AppLifecycleListener? _lifecycle;

  /// Whether the sound is still ringing again.
  static bool get isRepeating => _repeat != null;

  static Future<void> play() async {
    try {
      await player();
    } catch (error) {
      // No sound is not worth failing over: the order still shows.
      debugPrint('New-order sound skipped: $error');
    }
  }

  /// Plays now and again every [repeatEvery]; a newer order restarts the
  /// [repeatFor] count.
  static void playAndRepeat() {
    unawaited(play());
    _ringsLeft = repeatFor.inSeconds ~/ repeatEvery.inSeconds;
    ringingSince.value = DateTime.now();
    if (_repeat != null) return;
    _repeat = Timer.periodic(repeatEvery, (_) {
      if (_ringsLeft <= 0) {
        stopRepeating();
        return;
      }
      _ringsLeft -= 1;
      unawaited(play());
    });
    // Out of sight, the notification already rang: no sound from the app.
    _lifecycle = AppLifecycleListener(
      onStateChange: (state) {
        if (state != AppLifecycleState.resumed) stopRepeating();
      },
    );
  }

  /// Stops ringing again (the sound playing now ends on its own).
  static void stopRepeating() {
    _repeat?.cancel();
    _repeat = null;
    _ringsLeft = 0;
    ringingSince.value = null;
    _lifecycle?.dispose();
    _lifecycle = null;
  }

  static Future<void> _playOnDevice() async {
    if (kIsWeb) return;
    // Android and iPhone play it natively (MainActivity.kt, AppDelegate.swift).
    if (defaultTargetPlatform != TargetPlatform.android &&
        defaultTargetPlatform != TargetPlatform.iOS) {
      return;
    }
    await _channel.invokeMethod<bool>('playNewOrder');
  }
}

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// The new-order sound while the app is open. With the app in the
/// background or closed, Android plays it from the `swifora_new_order`
/// notification channel (MainActivity.kt) and iPhone from the push's sound
/// (new_order.wav in the app); while it is open no notification is shown,
/// so the app asks for the sound itself (MainActivity.kt, AppDelegate.swift).
class NewOrderSound {
  NewOrderSound._();

  static const _channel = MethodChannel('swifora/sound');

  /// Plays the sound; replaced in tests.
  @visibleForTesting
  static Future<void> Function() player = _playOnDevice;

  static Future<void> play() async {
    try {
      await player();
    } catch (error) {
      // No sound is not worth failing over: the order still shows.
      debugPrint('New-order sound skipped: $error');
    }
  }

  static Future<void> _playOnDevice() async {
    if (kIsWeb ||
        (defaultTargetPlatform != TargetPlatform.android &&
            defaultTargetPlatform != TargetPlatform.iOS)) {
      return;
    }
    await _channel.invokeMethod<bool>('playNewOrder');
  }
}

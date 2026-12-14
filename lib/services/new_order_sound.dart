import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

/// The new-order sound while the app is open. With the app in the
/// background or closed, Android plays it from the `swifora_new_order`
/// notification channel (MainActivity.kt); while it is open no
/// notification is shown, so the app asks for the sound itself.
///
/// A driver's new order rings again every 20 seconds (owner decision
/// 2026-12-12), for at most 2 minutes after the latest one, until the
/// driver touches the screen, the app leaves the screen, or no new order is
/// left ([stopRepeating]).
class NewOrderSound {
  NewOrderSound._();

  static const _channel = MethodChannel('swifora/sound');

  static const repeatEvery = Duration(seconds: 20);
  static const repeatFor = Duration(minutes: 2);

  /// Plays the sound; replaced in tests.
  @visibleForTesting
  static Future<void> Function() player = _playOnDevice;

  static Timer? _repeat;
  static int _ringsLeft = 0;
  static AppLifecycleListener? _lifecycle;
  static bool _watchingTouches = false;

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
    if (_repeat != null) return;
    _repeat = Timer.periodic(repeatEvery, (_) {
      if (_ringsLeft <= 0) {
        stopRepeating();
        return;
      }
      _ringsLeft -= 1;
      unawaited(play());
    });
    // Any touch means the driver has seen it.
    GestureBinding.instance.pointerRouter.addGlobalRoute(_onPointer);
    _watchingTouches = true;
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
    if (_watchingTouches) {
      GestureBinding.instance.pointerRouter.removeGlobalRoute(_onPointer);
      _watchingTouches = false;
    }
    _lifecycle?.dispose();
    _lifecycle = null;
  }

  static void _onPointer(PointerEvent event) {
    if (event is PointerDownEvent) stopRepeating();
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

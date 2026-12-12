import 'dart:ui' show ErrorCallback;

import 'package:firebase_crashlytics/firebase_crashlytics.dart';
import 'package:flutter/foundation.dart';

import 'firebase_bootstrap.dart';

/// Where crash reports go; Crashlytics in the app, a fake in the tests.
abstract class CrashSink {
  Future<void> recordFlutterError(FlutterErrorDetails details);

  Future<void> recordError(Object error, StackTrace stack);
}

class _CrashlyticsSink implements CrashSink {
  const _CrashlyticsSink();

  @override
  Future<void> recordFlutterError(FlutterErrorDetails details) =>
      FirebaseCrashlytics.instance.recordFlutterFatalError(details);

  @override
  Future<void> recordError(Object error, StackTrace stack) =>
      FirebaseCrashlytics.instance.recordError(error, stack, fatal: true);
}

/// Sends uncaught errors to Firebase Crashlytics, best effort.
///
/// Only release builds on Android and iOS with Firebase configured report;
/// on the web (Crashlytics has no web support), in debug and profile builds,
/// in builds without Firebase (staging) or when Firebase fails to start,
/// everything stays as it was and nothing is sent. No user data is attached:
/// no user id, email or phone.
class CrashReporting {
  CrashReporting._();

  static CrashSink _sink = const _CrashlyticsSink();
  static bool _enabled = false;
  static bool _handlersInstalled = false;
  static FlutterExceptionHandler? _previousFlutterOnError;
  static ErrorCallback? _previousPlatformOnError;

  /// Whether errors are being sent.
  static bool get isEnabled => _enabled;

  /// Crashlytics runs on Android and iOS only.
  static bool isSupportedPlatform({
    bool isWeb = kIsWeb,
    TargetPlatform? platform,
  }) {
    if (isWeb) return false;
    final target = platform ?? defaultTargetPlatform;
    return target == TargetPlatform.android || target == TargetPlatform.iOS;
  }

  /// Hooks the framework and platform error handlers; called once from
  /// main, before runApp. Errors keep reaching the previous handlers (the
  /// console in debug) and also go to Crashlytics once [initialize] has
  /// turned reporting on.
  static void installErrorHandlers() {
    if (_handlersInstalled) return;
    _handlersInstalled = true;
    _previousFlutterOnError = FlutterError.onError;
    FlutterError.onError = handleFlutterError;
    _previousPlatformOnError = PlatformDispatcher.instance.onError;
    PlatformDispatcher.instance.onError = handlePlatformError;
  }

  /// Starts Firebase (if configured) and turns collection on in release
  /// builds, off otherwise. Never throws.
  static Future<void> initialize() async {
    if (!isSupportedPlatform()) return;
    try {
      if (!await FirebaseBootstrap.initialize()) return;
      await FirebaseCrashlytics.instance.setCrashlyticsCollectionEnabled(
        kReleaseMode,
      );
      _enabled = kReleaseMode;
    } catch (error) {
      _enabled = false;
      debugPrint('Crash reporting skipped: $error');
    }
  }

  @visibleForTesting
  static void handleFlutterError(FlutterErrorDetails details) {
    final previous = _previousFlutterOnError;
    if (previous != null) {
      previous(details);
    } else {
      FlutterError.presentError(details);
    }
    if (!_enabled) return;
    _send(() => _sink.recordFlutterError(details));
  }

  @visibleForTesting
  static bool handlePlatformError(Object error, StackTrace stack) {
    final handled = _previousPlatformOnError?.call(error, stack) ?? false;
    if (!_enabled) return handled;
    _send(() => _sink.recordError(error, stack));
    return true;
  }

  // A failing report must never become an error of its own.
  static void _send(Future<void> Function() report) {
    try {
      report().catchError((Object error) {
        debugPrint('Crash report not sent: $error');
      });
    } catch (error) {
      debugPrint('Crash report not sent: $error');
    }
  }

  /// Puts a fake sink in place of Crashlytics and sets whether reporting
  /// is on; call [debugReset] afterwards.
  @visibleForTesting
  static void debugOverride({required CrashSink sink, required bool enabled}) {
    _sink = sink;
    _enabled = enabled;
  }

  /// Restores the handlers and state that were there before.
  @visibleForTesting
  static void debugReset() {
    if (_handlersInstalled) {
      FlutterError.onError = _previousFlutterOnError;
      PlatformDispatcher.instance.onError = _previousPlatformOnError;
    }
    _handlersInstalled = false;
    _previousFlutterOnError = null;
    _previousPlatformOnError = null;
    _sink = const _CrashlyticsSink();
    _enabled = false;
  }
}

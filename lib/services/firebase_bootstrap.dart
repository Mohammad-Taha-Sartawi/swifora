import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';

class FirebaseBootstrap {
  static const _apiKey = String.fromEnvironment('FIREBASE_API_KEY');
  static const _projectId = String.fromEnvironment('FIREBASE_PROJECT_ID');
  static const _messagingSenderId = String.fromEnvironment(
    'FIREBASE_MESSAGING_SENDER_ID',
  );
  static const _storageBucket = String.fromEnvironment(
    'FIREBASE_STORAGE_BUCKET',
  );
  static const _androidAppId = String.fromEnvironment(
    'FIREBASE_ANDROID_APP_ID',
  );
  static const _iosAppId = String.fromEnvironment('FIREBASE_IOS_APP_ID');
  static const _iosBundleId = String.fromEnvironment('FIREBASE_IOS_BUNDLE_ID');
  static const _measurementId = String.fromEnvironment(
    'FIREBASE_MEASUREMENT_ID',
  );

  static Future<bool>? _initializing;

  static bool get isConfigured =>
      _apiKey.isNotEmpty &&
      _projectId.isNotEmpty &&
      _messagingSenderId.isNotEmpty &&
      (_androidAppId.isNotEmpty || _iosAppId.isNotEmpty);

  /// Starts Firebase once; callers that arrive while it is starting (crash
  /// reporting from main, push from the sign-in screen) share the same
  /// attempt. A failed attempt may be retried later.
  static Future<bool> initialize() {
    final pending = _initializing ??= _initialize();
    return pending.then((ok) {
      if (!ok && identical(_initializing, pending)) _initializing = null;
      return ok;
    });
  }

  static Future<bool> _initialize() async {
    // The web link has no push: Platform (dart:io) would throw there.
    if (kIsWeb || !isConfigured) return false;

    final appId = Platform.isIOS ? _iosAppId : _androidAppId;
    if (appId.isEmpty) return false;

    try {
      await Firebase.initializeApp(
        options: FirebaseOptions(
          apiKey: _apiKey,
          appId: appId,
          messagingSenderId: _messagingSenderId,
          projectId: _projectId,
          storageBucket: _storageBucket.isEmpty ? null : _storageBucket,
          iosBundleId: Platform.isIOS && _iosBundleId.isNotEmpty
              ? _iosBundleId
              : null,
          measurementId: _measurementId.isEmpty ? null : _measurementId,
        ),
      );
      return true;
    } catch (error) {
      debugPrint('Firebase initialization skipped: $error');
      return false;
    }
  }
}

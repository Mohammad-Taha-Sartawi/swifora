import 'dart:async';
import 'dart:io';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import 'app_update_service.dart';
import 'firebase_bootstrap.dart';

/// The phone's push address, sent with a driver's or a store's sign-up so
/// the server can tell this phone when the team accepts or refuses it: the
/// request cannot sign in until then, so the usual registration (after
/// sign-in, [PushNotificationService]) cannot happen
/// (swifora_backend/src/services/signupPush.js).
///
/// Asks for the notifications permission. Empty when push is not available
/// (web, tests, no Firebase, the permission refused): the sign-up goes
/// without it, as from an older app.
class SignupPush {
  SignupPush._();

  /// Replaced in tests.
  static Future<Map<String, Object>> Function() read = _read;

  static Future<Map<String, Object>> _read() async {
    if (kIsWeb) return const {};
    try {
      if (!await FirebaseBootstrap.initialize()) return const {};
      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        return const {};
      }
      // ignore: deprecated_member_use
      final token = await messaging.getToken().timeout(
        const Duration(seconds: 8),
      );
      if (token == null || token.isEmpty) return const {};
      final appBuild = await AppUpdateService.instance.currentBuild();
      return {
        'pushToken': token,
        'pushPlatform': Platform.isIOS ? 'ios' : 'android',
        'appBuild': ?appBuild,
      };
    } catch (error) {
      debugPrint('Sign-up push address skipped: $error');
      return const {};
    }
  }
}

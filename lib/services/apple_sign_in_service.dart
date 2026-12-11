import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';

/// What Apple gave for our server (see swifora_backend
/// src/services/appleSignIn.js).
class AppleCredential {
  /// Apple's signed identity token.
  final String identityToken;

  /// The random value whose SHA-256 Apple put in the token: the server
  /// checks it, so a token caught on its way cannot be sent again.
  final String rawNonce;

  /// The name, which Apple gives on the first sign-in only ('' after).
  final String fullName;

  const AppleCredential({
    required this.identityToken,
    required this.rawNonce,
    this.fullName = '',
  });
}

/// "Sign in with Apple" on iPhone.
///
/// The App ID has the "Sign in with Apple" capability (Apple Developer); the
/// server accepts tokens for the app's bundle ID (or `APPLE_CLIENT_IDS`).
/// Android and the web build show no button: Apple requires it beside
/// Google on iPhone only.
class AppleSignInService {
  /// On by default, as in the app already on the stores (release 1b296a6);
  /// `APPLE_SIGN_IN=false` hides the button.
  static const enabled = bool.fromEnvironment(
    'APPLE_SIGN_IN',
    defaultValue: true,
  );

  /// Tests switch the button on and supply Apple's answer.
  @visibleForTesting
  static bool? availableOverride;
  @visibleForTesting
  static Future<AppleCredential?> Function()? credentialOverride;

  static bool get isAvailable {
    if (availableOverride != null) return availableOverride!;
    if (!enabled || kIsWeb) return false;
    return Platform.isIOS;
  }

  /// Apple's answer, or null if the person closed Apple's sheet. Throws on
  /// other errors.
  Future<AppleCredential?> signIn() async {
    if (credentialOverride != null) return credentialOverride!();
    final rawNonce = randomNonce();
    try {
      final credential = await SignInWithApple.getAppleIDCredential(
        scopes: const [
          AppleIDAuthorizationScopes.email,
          AppleIDAuthorizationScopes.fullName,
        ],
        nonce: sha256Hex(rawNonce),
      );
      final token = credential.identityToken;
      if (token == null || token.isEmpty) {
        throw StateError('Apple returned no identity token');
      }
      return AppleCredential(
        identityToken: token,
        rawNonce: rawNonce,
        fullName: [credential.givenName, credential.familyName]
            .whereType<String>()
            .map((part) => part.trim())
            .where((part) => part.isNotEmpty)
            .join(' '),
      );
    } on SignInWithAppleAuthorizationException catch (error) {
      if (error.code == AuthorizationErrorCode.canceled) return null;
      rethrow;
    }
  }

  /// 32 random characters from a secure source.
  @visibleForTesting
  static String randomNonce([int length = 32]) {
    const charset =
        '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-._';
    final random = Random.secure();
    return List.generate(
      length,
      (_) => charset[random.nextInt(charset.length)],
    ).join();
  }

  @visibleForTesting
  static String sha256Hex(String value) =>
      sha256.convert(utf8.encode(value)).toString();
}

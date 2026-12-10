import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';

/// What Apple gave for "Sign in with Apple".
class AppleSignInCredential {
  /// The identity token (a JWT signed by Apple) for our server to check.
  final String identityToken;

  /// The random value whose SHA-256 went to Apple as the nonce: the server
  /// checks the token carries it, so a token cannot be replayed.
  final String rawNonce;

  /// The person's name: Apple gives it only the first time they sign in to
  /// the app, otherwise empty.
  final String fullName;

  const AppleSignInCredential({
    required this.identityToken,
    required this.rawNonce,
    this.fullName = '',
  });
}

/// "Sign in with Apple" on iPhone (the button is not shown elsewhere).
/// Needs the "Sign in with Apple" capability on the app's identifier in the
/// Apple developer account; the entitlement is in ios/Runner/*.entitlements.
class AppleSignInService {
  /// Tests switch the button on and supply Apple's answer.
  @visibleForTesting
  static bool? availableOverride;
  @visibleForTesting
  static Future<AppleSignInCredential?> Function()? credentialOverride;

  static bool get isAvailable {
    if (availableOverride != null) return availableOverride!;
    return !kIsWeb && Platform.isIOS;
  }

  /// Apple's answer, or null if the person closed Apple's sheet. Throws on
  /// other errors.
  Future<AppleSignInCredential?> signIn() async {
    if (credentialOverride != null) return credentialOverride!();
    final rawNonce = _randomNonce();
    try {
      final credential = await SignInWithApple.getAppleIDCredential(
        scopes: const [
          AppleIDAuthorizationScopes.email,
          AppleIDAuthorizationScopes.fullName,
        ],
        nonce: sha256.convert(utf8.encode(rawNonce)).toString(),
      );
      final token = credential.identityToken;
      if (token == null || token.isEmpty) {
        throw StateError('Apple returned no identity token');
      }
      final name = [credential.givenName, credential.familyName]
          .whereType<String>()
          .map((part) => part.trim())
          .where((part) => part.isNotEmpty)
          .join(' ');
      return AppleSignInCredential(
        identityToken: token,
        rawNonce: rawNonce,
        fullName: name,
      );
    } on SignInWithAppleAuthorizationException catch (error) {
      if (error.code == AuthorizationErrorCode.canceled) return null;
      rethrow;
    }
  }

  static String _randomNonce([int length = 32]) {
    const chars =
        '0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._';
    final random = Random.secure();
    return List.generate(
      length,
      (_) => chars[random.nextInt(chars.length)],
    ).join();
  }
}

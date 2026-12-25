import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'papers_draft.dart';
import 'saved_dropoff_places.dart';
import 'store_cart_storage.dart';

abstract interface class TokenVault {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class FlutterSecureTokenVault implements TokenVault {
  final FlutterSecureStorage _storage;
  final FlutterSecureStorage _legacy;

  /// On iPhone the session is readable from the first unlock on, so a
  /// silent push on a locked phone can still send the location
  /// (LocationService.reportFromBackground). Android is unchanged.
  static const _iosOptions = IOSOptions(
    accessibility: KeychainAccessibility.first_unlock_this_device,
  );

  FlutterSecureTokenVault({
    FlutterSecureStorage? storage,
    FlutterSecureStorage? legacy,
  }) : _storage = storage ?? const FlutterSecureStorage(iOptions: _iosOptions),
       _legacy = legacy ?? const FlutterSecureStorage();

  static bool get _onIos =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  @override
  Future<String?> read(String key) async {
    final value = await _storage.read(key: key);
    if (value != null || !_onIos) return value;
    // Saved by an earlier version, readable only while unlocked: moved
    // once. The Keychain takes one item per key whatever its access, so
    // the old one goes first.
    final old = await _legacy.read(key: key);
    if (old == null) return null;
    try {
      await _legacy.delete(key: key);
      await _storage.write(key: key, value: old);
    } catch (_) {}
    return old;
  }

  @override
  Future<void> write(String key, String value) async {
    try {
      await _storage.write(key: key, value: value);
    } on PlatformException {
      if (!_onIos) rethrow;
      // An item from an earlier version with another access level.
      await _storage.delete(key: key);
      await _storage.write(key: key, value: value);
    }
  }

  @override
  Future<void> delete(String key) {
    return _storage.delete(key: key);
  }
}

class SessionStorage {
  static const secureTokenKey = 'swifora_auth_token';

  /// Secure-storage key used before the Swifora rebrand; moved on read.
  static const preRebrandTokenKey = 'stars_auth_token';

  // Previous STARS releases stored these in SharedPreferences.
  static const legacyTokenKey = 'auth_token';
  static const legacyUserKey = 'auth_user';

  final TokenVault _vault;

  SessionStorage({TokenVault? vault})
    : _vault = vault ?? FlutterSecureTokenVault();

  Future<String?> readToken() async {
    final secureToken = await _vault.read(secureTokenKey);

    if (secureToken != null && secureToken.trim().isNotEmpty) {
      await _clearLegacyPreferences();
      return secureToken;
    }

    final preRebrandToken = await _vault.read(preRebrandTokenKey);
    if (preRebrandToken != null && preRebrandToken.trim().isNotEmpty) {
      // Write first. Never delete the old token if the write fails.
      await _vault.write(secureTokenKey, preRebrandToken);
      await _vault.delete(preRebrandTokenKey);
      await _clearLegacyPreferences();
      return preRebrandToken;
    }

    final prefs = await SharedPreferences.getInstance();
    final legacyToken = prefs.getString(legacyTokenKey);

    if (legacyToken == null || legacyToken.trim().isEmpty) {
      await prefs.remove(legacyTokenKey);
      await prefs.remove(legacyUserKey);
      return null;
    }

    // Write first. Never delete the old token if secure storage fails.
    await _vault.write(secureTokenKey, legacyToken);

    await prefs.remove(legacyTokenKey);
    await prefs.remove(legacyUserKey);

    return legacyToken;
  }

  Future<void> writeToken(String token) async {
    if (token.trim().isEmpty) {
      throw ArgumentError.value(
        token,
        'token',
        'Session token must not be empty',
      );
    }

    await _vault.write(secureTokenKey, token);
    await _clearLegacyPreferences();
  }

  Future<void> clear() async {
    await _vault.delete(secureTokenKey);
    await _vault.delete(preRebrandTokenKey);

    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(legacyTokenKey);
    await prefs.remove(legacyUserKey);
    // Signed out: the earlier delivery places kept on this phone go too.
    await SavedDropoffPlaces.clearAll(prefs);
    // And the carts kept for the stores.
    await StoreCartStorage.clearAll(prefs);
    // And the papers a driver had begun to photograph.
    await PapersDraft.forget();
  }

  Future<void> _clearLegacyPreferences() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(legacyTokenKey);
    await prefs.remove(legacyUserKey);
  }
}

import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import 'store_cart.dart';

/// The customer's cart at each store, kept ON THIS PHONE ONLY, per account
/// and store (the owner, 2026-12-23: «سلة محفوظة لكل متجر»): it is there
/// when they come back to the store, also after the app was closed. An
/// order sent, «إفراغ السلة» and signing out (SessionStorage.clear) forget
/// it. What is kept is what the customer chose; the store's list, then the
/// server, price it again.
abstract final class StoreCartStorage {
  static const keyPrefix = 'swifora_store_cart_';

  static String keyFor(String userId, String storeId) =>
      '$keyPrefix${userId.trim()}_${storeId.trim()}';

  /// The kept cart, or null: none, or not readable. Never throws.
  static Future<SavedStoreCart?> load(String userId, String storeId) async {
    if (userId.trim().isEmpty || storeId.trim().isEmpty) return null;
    try {
      final prefs = await SharedPreferences.getInstance();
      final stored = prefs.getString(keyFor(userId, storeId));
      return stored == null ? null : StoreCart.decode(jsonDecode(stored));
    } catch (_) {
      return null;
    }
  }

  /// Keeps [cart] as it is now; an empty one is forgotten. Never throws.
  static Future<void> save(
    String userId,
    String storeId,
    StoreCart cart,
  ) async {
    if (userId.trim().isEmpty || storeId.trim().isEmpty) return;
    // As it is at the call, whatever changes while the storage opens.
    final kept = cart.isEmpty ? null : jsonEncode(cart.encode());
    try {
      final prefs = await SharedPreferences.getInstance();
      if (kept == null) {
        await prefs.remove(keyFor(userId, storeId));
      } else {
        await prefs.setString(keyFor(userId, storeId), kept);
      }
    } catch (_) {
      // The cart on the screen still works.
    }
  }

  /// Forgets the cart at one store (its order was sent). Never throws.
  static Future<void> forget(String userId, String storeId) async {
    if (userId.trim().isEmpty || storeId.trim().isEmpty) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(keyFor(userId, storeId));
    } catch (_) {}
  }

  /// Forgets every cart on this phone (sign-out).
  static Future<void> clearAll([SharedPreferences? preferences]) async {
    final prefs = preferences ?? await SharedPreferences.getInstance();
    for (final key in prefs.getKeys().toList()) {
      if (key.startsWith(keyPrefix)) await prefs.remove(key);
    }
  }
}

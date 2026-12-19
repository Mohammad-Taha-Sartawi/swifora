import 'dart:convert';

import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// One delivery place the customer used: the point on the map, the address
/// written with it, and when.
class SavedDropoffPlace {
  final double lat;
  final double lng;

  /// The delivery address of the order (may be empty).
  final String label;
  final DateTime savedAt;

  const SavedDropoffPlace({
    required this.lat,
    required this.lng,
    required this.label,
    required this.savedAt,
  });

  LatLng get point => LatLng(lat, lng);

  Map<String, dynamic> toJson() => {
    'lat': lat,
    'lng': lng,
    'label': label,
    'savedAt': savedAt.toUtc().toIso8601String(),
  };

  static SavedDropoffPlace? fromJson(Object? json) {
    if (json is! Map) return null;
    final lat = json['lat'];
    final lng = json['lng'];
    if (lat is! num || lng is! num) return null;
    if (lat.abs() > 90 || lng.abs() > 180) return null;
    final savedAt = json['savedAt'];
    return SavedDropoffPlace(
      lat: lat.toDouble(),
      lng: lng.toDouble(),
      label: json['label'] is String ? json['label'] as String : '',
      savedAt:
          (savedAt is String ? DateTime.tryParse(savedAt) : null)?.toLocal() ??
          DateTime.fromMillisecondsSinceEpoch(0),
    );
  }
}

/// The last delivery places the customer set on the map (the owner,
/// 2026-12-12), kept ON THIS PHONE ONLY, per account: nothing is sent to
/// the server. A place is kept when an order with it was sent; the newest
/// first, at most [maxPlaces]; a place within [samePlaceMeters] of a kept
/// one replaces it. Signing out clears them (SessionStorage.clear).
abstract final class SavedDropoffPlaces {
  static const keyPrefix = 'swifora_saved_dropoffs_';
  static const maxPlaces = 5;
  static const samePlaceMeters = 30.0;
  static const maxLabelLength = 80;

  static String keyFor(String userId) => '$keyPrefix${userId.trim()}';

  /// Whether [a] and [b] are the same place (closer than 30 m).
  static bool samePlace(LatLng a, LatLng b) =>
      const Distance().as(LengthUnit.Meter, a, b) < samePlaceMeters;

  /// The account's places, newest first; empty when there are none or they
  /// cannot be read (ordering does not depend on them).
  static Future<List<SavedDropoffPlace>> load(String userId) async {
    if (userId.trim().isEmpty) return const [];
    try {
      final prefs = await SharedPreferences.getInstance();
      return _decode(prefs.getString(keyFor(userId)));
    } catch (_) {
      return const [];
    }
  }

  /// Keeps [point] (with the order's address [label]) at the top, after
  /// an order with it was sent. Never throws.
  static Future<List<SavedDropoffPlace>> remember(
    String userId,
    LatLng point, {
    String label = '',
    DateTime? now,
  }) async {
    if (userId.trim().isEmpty) return const [];
    try {
      final prefs = await SharedPreferences.getInstance();
      final kept = _decode(prefs.getString(keyFor(userId)));
      final places = [
        SavedDropoffPlace(
          lat: point.latitude,
          lng: point.longitude,
          label: shortLabel(label),
          savedAt: now ?? DateTime.now(),
        ),
        ...kept.where((place) => !samePlace(place.point, point)),
      ].take(maxPlaces).toList();
      await prefs.setString(keyFor(userId), _encode(places));
      return places;
    } catch (_) {
      return const [];
    }
  }

  /// Forgets [place]; the places left. Never throws.
  static Future<List<SavedDropoffPlace>> remove(
    String userId,
    SavedDropoffPlace place,
  ) async {
    if (userId.trim().isEmpty) return const [];
    try {
      final prefs = await SharedPreferences.getInstance();
      final places = _decode(prefs.getString(keyFor(userId)))
          .where((kept) => !(kept.lat == place.lat && kept.lng == place.lng))
          .toList();
      if (places.isEmpty) {
        await prefs.remove(keyFor(userId));
      } else {
        await prefs.setString(keyFor(userId), _encode(places));
      }
      return places;
    } catch (_) {
      return const [];
    }
  }

  /// Forgets every account's places on this phone (sign-out).
  static Future<void> clearAll([SharedPreferences? preferences]) async {
    final prefs = preferences ?? await SharedPreferences.getInstance();
    for (final key in prefs.getKeys().toList()) {
      if (key.startsWith(keyPrefix)) await prefs.remove(key);
    }
  }

  /// The address on one line, cut to [maxLabelLength] letters.
  static String shortLabel(String text) {
    final line = text.replaceAll(RegExp(r'\s+'), ' ').trim();
    final letters = line.runes.toList();
    if (letters.length <= maxLabelLength) return line;
    return '${String.fromCharCodes(letters.take(maxLabelLength)).trim()}…';
  }

  static List<SavedDropoffPlace> _decode(String? stored) {
    if (stored == null || stored.isEmpty) return const [];
    try {
      final list = jsonDecode(stored);
      if (list is! List) return const [];
      return list
          .map(SavedDropoffPlace.fromJson)
          .whereType<SavedDropoffPlace>()
          .take(maxPlaces)
          .toList();
    } catch (_) {
      return const [];
    }
  }

  static String _encode(List<SavedDropoffPlace> places) =>
      jsonEncode([for (final place in places) place.toJson()]);
}

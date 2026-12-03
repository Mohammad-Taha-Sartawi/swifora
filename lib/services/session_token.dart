import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import 'api_config.dart';
import 'jwt_token.dart';
import 'mobile_api_client.dart';
import 'session_storage.dart';

/// The signed-in session's token, renewed in the background (owner
/// decision, 2026-12): a session lasts 7 days from its token, and while the
/// app is used it asks the server for a fresh token about once a day
/// (`POST /auth/renew`), so nobody is signed out mid-delivery. Someone who
/// does not open the app for 7 days is signed out.
///
/// Screens keep the token they were opened with; [MobileApiClient] sends
/// the current one instead ([resolve]), and the live connection uses it on
/// every reconnect.
abstract final class SessionToken {
  /// How old a token may get before a fresh one is asked for.
  static const renewAfter = Duration(hours: 24);

  /// The wait before trying again after a failed attempt (offline, busy).
  static const retryAfter = Duration(minutes: 10);

  /// Marks the renewal request itself, so it does not start another.
  static const skipRenewalKey = 'swifora.skipSessionRenewal';

  static String? _current;
  static final Set<String> _earlier = {};
  static Future<void>? _renewing;
  static DateTime? _lastAttempt;

  /// Saves a fresh token for the next app start. Replaced in tests.
  @visibleForTesting
  static Future<void> Function(String token) save = (token) =>
      SessionStorage().writeToken(token);

  static String? get current => _current;

  /// The session started with [token], or moved on to it (a new token for
  /// the same session, e.g. after a forced password change).
  static void start(String token) {
    final previous = _current;
    if (previous == token) return;
    if (previous != null) _earlier.add(previous);
    _current = token;
  }

  /// Signed out: no session.
  static void clear() {
    _current = null;
    _earlier.clear();
    _lastAttempt = null;
  }

  /// The token to send for [token]: the current one when [token] is an
  /// earlier token of this session, otherwise [token] itself.
  static String resolve(String token) {
    final current = _current;
    return current != null && _earlier.contains(token) ? current : token;
  }

  /// Whether [token] is this session's token, current or earlier.
  static bool isSession(String token) =>
      token == _current || _earlier.contains(token);

  /// Asks for a fresh token when the current one is older than
  /// [renewAfter]; one request at a time, and not again right after a
  /// failure.
  static Future<void> renewIfDue({DateTime? now}) {
    final token = _current;
    if (token == null) return Future.value();
    final at = (now ?? DateTime.now()).toUtc();
    final issued = JwtToken.issuedAt(token);
    if (issued == null || at.difference(issued) < renewAfter) {
      return Future.value();
    }
    final renewing = _renewing;
    if (renewing != null) return renewing;
    final last = _lastAttempt;
    if (last != null && at.difference(last) < retryAfter) return Future.value();
    _lastAttempt = at;
    final attempt = _renew(token);
    _renewing = attempt;
    return attempt.whenComplete(() => _renewing = null);
  }

  static Future<void> _renew(String token) async {
    try {
      final dio = MobileApiClient.create(
        baseUrl: ApiConfig.apiUrl,
        headers: {'Authorization': 'Bearer $token'},
        connectTimeout: const Duration(seconds: 10),
        receiveTimeout: const Duration(seconds: 10),
      );
      final res = await dio.post(
        '/auth/renew',
        options: Options(extra: {skipRenewalKey: true}),
      );
      final data = res.data;
      final fresh = data is Map ? data['token']?.toString() : null;
      if (fresh == null || !JwtToken.isRestorable(fresh)) return;
      // Signed out (or signed in again) meanwhile: not this session's.
      if (_current != token) return;
      await save(fresh);
      if (_current != token) return;
      start(fresh);
      _lastAttempt = null;
    } catch (_) {
      // Offline or the server is busy: tried again later. A rejected
      // session is reported by the client and signs out, as for any call.
    }
  }

  @visibleForTesting
  static void resetForTest() {
    clear();
    _renewing = null;
    save = (token) => SessionStorage().writeToken(token);
  }
}

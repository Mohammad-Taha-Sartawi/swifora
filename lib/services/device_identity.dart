import 'dart:io' show Platform;
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Which phone a request comes from, sent as the `X-Device-Id` header so the
/// team can block the phones of an account it froze (the server keeps only a
/// keyed hash of it: swifora_backend/src/services/deviceIdentity.js).
///
/// - `i:` a random id made on the first run, kept in the Keychain (iOS keeps
///   it after the app is deleted) or the Android Keystore.
/// - `a:` Android's ANDROID_ID: the same for this phone and this app until a
///   factory reset, even after the app is reinstalled.
///
/// Neither is a hardware id (MAC, IMEI): phones no longer give those to apps.
///
/// On the web link (api.swifora.com/app/) it is `p:web,i:<id>`, the id kept
/// in the browser's storage: a frozen account is blocked there too (the
/// owner, 2026-12-18).
class DeviceIdentity {
  DeviceIdentity._();

  static const headerName = 'X-Device-Id';
  static const _storageKey = 'swifora_install_id';
  static const _channel = MethodChannel('swifora/device');

  static String? _header;
  static Future<String?>? _loading;

  @visibleForTesting
  static FlutterSecureStorage storage = const FlutterSecureStorage(
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
    ),
  );

  /// The header value, or null when it cannot be made (tests, a locked
  /// Keychain, a browser without storage). Requests go without it then.
  static Future<String?> header() {
    final known = _header;
    if (known != null) return Future.value(known);
    return _loading ??= _load().whenComplete(() => _loading = null);
  }

  @visibleForTesting
  static void reset() {
    _header = null;
    _loading = null;
  }

  static Future<String?> _load() async {
    try {
      if (kIsWeb) {
        return _header = 'p:web,i:${await _installId()}';
      }
      final String platform;
      if (Platform.isIOS) {
        platform = 'ios';
      } else if (Platform.isAndroid) {
        platform = 'android';
      } else {
        return null;
      }
      final parts = <String>['p:$platform', 'i:${await _installId()}'];
      if (platform == 'android') {
        final androidId = await _androidId();
        if (androidId != null) parts.add('a:$androidId');
      }
      return _header = parts.join(',');
    } catch (_) {
      return null;
    }
  }

  static Future<String> _installId() async {
    final stored = await storage.read(key: _storageKey);
    if (stored != null && _uuid.hasMatch(stored)) return stored;
    final made = newInstallId();
    await storage.write(key: _storageKey, value: made);
    return made;
  }

  static Future<String?> _androidId() async {
    try {
      final value = await _channel.invokeMethod<String>('androidId');
      final text = value?.trim().toLowerCase() ?? '';
      return RegExp(r'^[0-9a-f]{8,16}$').hasMatch(text) ? text : null;
    } catch (_) {
      return null;
    }
  }

  static final _uuid = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  );

  /// A random (version 4) UUID.
  @visibleForTesting
  static String newInstallId([Random? random]) {
    final source = random ?? Random.secure();
    final bytes = List<int>.generate(16, (_) => source.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }
}

/// Adds the X-Device-Id header to every request of a client.
class DeviceIdentityInterceptor extends Interceptor {
  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    final device = await DeviceIdentity.header();
    if (device != null) options.headers[DeviceIdentity.headerName] = device;
    handler.next(options);
  }
}

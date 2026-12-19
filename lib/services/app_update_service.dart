import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';

/// Push type of "a new version of the app is in the store".
const appUpdatePushType = 'app_update';

const _androidPackage = 'com.swifora.app';

/// A newer version is in the store (sent from the dashboard,
/// swifora_backend/src/routes/adminAppUpdate.js).
@immutable
class AppUpdateInfo {
  const AppUpdateInfo({
    required this.versionCode,
    required this.mandatory,
    required this.title,
    required this.body,
    required this.storeUrl,
  });

  final int versionCode;

  /// This version may not be used until it is updated.
  final bool mandatory;
  final String title;
  final String body;
  final String storeUrl;

  /// The server's answer, or null when there is nothing to update.
  static AppUpdateInfo? fromJson(Object? json) {
    if (json is! Map || json['update'] != true) return null;
    final versionCode = json['versionCode'];
    if (versionCode is! num) return null;
    return AppUpdateInfo(
      versionCode: versionCode.toInt(),
      mandatory: json['mandatory'] == true,
      title: (json['title'] ?? '').toString().trim(),
      body: (json['body'] ?? '').toString().trim(),
      storeUrl: (json['storeUrl'] ?? '').toString().trim(),
    );
  }
}

/// Asks the server whether a newer version of the app is in the store, and
/// opens the store page. Android only for now (no iPhone release yet).
class AppUpdateService {
  AppUpdateService({
    Future<int?> Function()? currentBuild,
    Future<Object?> Function(int build)? fetch,
    Future<bool> Function(Uri url)? launch,
    DateTime Function()? now,
    bool? platformSupported,
  }) : _supported = platformSupported,
       _currentBuild = currentBuild ?? _platformBuild,
       _fetch = fetch ?? _fetchFromServer,
       _launch = launch ?? _launchExternal,
       _now = now ?? DateTime.now;

  static final AppUpdateService instance = AppUpdateService();

  /// "Later" hides an optional update of the same version this long.
  static const snoozeFor = Duration(hours: 24);

  static const _snoozedVersionKey = 'app_update_later_version';
  static const _snoozedUntilKey = 'app_update_later_until';

  final Future<int?> Function() _currentBuild;
  final Future<Object?> Function(int build) _fetch;
  final Future<bool> Function(Uri url) _launch;
  final DateTime Function() _now;

  /// Overrides the platform check (tests).
  final bool? _supported;

  final StreamController<void> _requests = StreamController<void>.broadcast();

  /// A notice arrived (push), or was tapped: check now, and show an
  /// optional update even if it was put off with "Later".
  Stream<void> get onCheckRequested => _requests.stream;

  void requestCheck() => _requests.add(null);

  bool get _isSupported =>
      _supported ??
      (!kIsWeb &&
          (defaultTargetPlatform == TargetPlatform.android ||
              defaultTargetPlatform == TargetPlatform.iOS));

  /// iPhone since 1.0.6: its own notices, and the App Store link the server
  /// sends (none set there: no update is offered).
  static bool get _onIos =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  /// The build number of this app (Android versionCode), or null.
  Future<int?> currentBuild() async {
    if (!_isSupported) return null;
    try {
      return await _currentBuild();
    } catch (_) {
      return null;
    }
  }

  /// The update to offer, or null (none, not Android, or no answer).
  Future<AppUpdateInfo?> check() async {
    final build = await currentBuild();
    if (build == null) return null;
    try {
      return AppUpdateInfo.fromJson(await _fetch(build));
    } catch (_) {
      return null; // Asked again on the next start or return to the app.
    }
  }

  /// Whether "Later" was chosen for [versionCode] less than a day ago.
  Future<bool> isSnoozed(int versionCode) async {
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getInt(_snoozedVersionKey) != versionCode) return false;
    final until = prefs.getInt(_snoozedUntilKey) ?? 0;
    return _now().millisecondsSinceEpoch < until;
  }

  Future<void> snooze(int versionCode) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt(_snoozedVersionKey, versionCode);
    await prefs.setInt(
      _snoozedUntilKey,
      _now().add(snoozeFor).millisecondsSinceEpoch,
    );
  }

  /// Opens the app's page in the Google Play app, or in the browser when
  /// the Play app cannot open it (on an iPhone: the App Store link the
  /// server sent). False when neither could.
  Future<bool> openStore(AppUpdateInfo info) async {
    final targets = _onIos
        ? <Uri?>[
            if (info.storeUrl.isNotEmpty) Uri.tryParse(info.storeUrl),
          ].whereType<Uri>()
        : <Uri?>[
            Uri.parse('market://details?id=$_androidPackage'),
            if (info.storeUrl.isNotEmpty) Uri.tryParse(info.storeUrl),
            Uri.parse(
              'https://play.google.com/store/apps/details?id=$_androidPackage',
            ),
          ].whereType<Uri>();
    for (final url in targets) {
      try {
        if (await _launch(url)) return true;
      } catch (_) {
        // Try the next way.
      }
    }
    return false;
  }

  static Future<int?> _platformBuild() async {
    final info = await PackageInfo.fromPlatform();
    return int.tryParse(info.buildNumber);
  }

  static Future<Object?> _fetchFromServer(int build) async {
    final dio = MobileApiClient.create(
      baseUrl: ApiConfig.apiUrl,
      connectTimeout: const Duration(seconds: 10),
      receiveTimeout: const Duration(seconds: 10),
    );
    final response = await dio.get(
      '/app/update',
      queryParameters: {
        'platform': _onIos ? 'ios' : 'android',
        'build': '$build',
      },
    );
    return response.data;
  }

  static Future<bool> _launchExternal(Uri url) =>
      launchUrl(url, mode: LaunchMode.externalApplication);
}

import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import 'api_config.dart';

/// A feature the owner can turn off for a while in the dashboard («ميزات
/// التطبيق», swifora_backend/src/services/featureSwitches.js). The names are
/// the server's.
enum AppFeature { chat, pictures, ratings, favorites, deals, orderEdit }

/// Which features are off now, each with the owner's words. Everything is on
/// until the server says otherwise, and stays as it was when it cannot be
/// asked: the server refuses what is off either way.
class AppFeatures {
  AppFeatures({Future<Object?> Function()? fetch})
    : _fetch = fetch ?? _fetchFromServer;

  static final AppFeatures instance = AppFeatures();

  final Future<Object?> Function() _fetch;

  final ValueNotifier<Map<AppFeature, String>> off = ValueNotifier(const {});

  bool isOn(AppFeature feature) => !off.value.containsKey(feature);

  Timer? _next;
  Future<void>? _asking;
  bool _again = false;

  /// Asks the server again. A call made while one is running asks once more
  /// after it, so a change that came in between is not missed.
  Future<void> refresh() {
    if (_asking != null) {
      _again = true;
      return _asking!;
    }
    return _asking = _ask().whenComplete(() {
      _asking = null;
      if (_again) {
        _again = false;
        unawaited(refresh());
      }
    });
  }

  Future<void> _ask() async {
    try {
      apply(await _fetch());
    } catch (_) {
      // Offline, an older server or a strange answer: nothing changes.
    }
  }

  /// The server's answer: what is off, and when that changes by itself.
  void apply(Object? data) {
    if (data is! Map || data['off'] is! Map) return;
    final words = data['off'] as Map;
    final read = {
      for (final feature in AppFeature.values)
        if (words[feature.name] case final String text) feature: text,
    };
    if (!mapEquals(read, off.value)) off.value = read;
    _next?.cancel();
    final at = DateTime.tryParse('${data['changesAt']}');
    if (at == null) return;
    final wait = at.difference(DateTime.now()) + const Duration(seconds: 1);
    // Never sooner than a few seconds (a phone whose clock is ahead), and no
    // later than a day: the app asks again when it is opened anyway.
    _next = Timer(
      Duration(seconds: wait.inSeconds.clamp(5, 86400)),
      () => unawaited(refresh()),
    );
  }

  void stopWaiting() => _next?.cancel();

  static Future<Object?> _fetchFromServer() async {
    final dio = Dio(
      BaseOptions(
        baseUrl: ApiConfig.apiUrl,
        connectTimeout: const Duration(seconds: 10),
        receiveTimeout: const Duration(seconds: 10),
      ),
    );
    try {
      return (await dio.get<Object?>('/app/features')).data;
    } finally {
      dio.close();
    }
  }
}

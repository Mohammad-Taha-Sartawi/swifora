import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import 'api_config.dart';
import 'device_identity.dart';
import 'error_text.dart';
import 'legal_consent_service.dart';
import 'maintenance_service.dart';
import 'mobile_session_failure.dart';
import 'session_token.dart';

class MobileSessionInterceptor extends Interceptor {
  final MobileSessionFailure _sessionFailure;

  MobileSessionInterceptor({MobileSessionFailure? sessionFailure})
    : _sessionFailure = sessionFailure ?? MobileSessionFailure.instance;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    final header = options.headers['Authorization'];
    if (header is String && header.startsWith('Bearer ')) {
      final token = header.substring('Bearer '.length);
      // A screen opened before the session was renewed still holds the
      // earlier token: send the current one.
      final current = SessionToken.resolve(token);
      if (current != token) {
        options.headers['Authorization'] = 'Bearer $current';
      }
      if (SessionToken.isSession(token) &&
          options.extra[SessionToken.skipRenewalKey] != true) {
        unawaited(SessionToken.renewIfDue());
      }
    }
    handler.next(options);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    _sessionFailure.report(err);
    handler.next(err);
  }
}

class MobileApiClient {
  /// Test-only hook: when set, every client created by this factory uses this
  /// adapter instead of the real network stack. Null in production.
  @visibleForTesting
  static HttpClientAdapter? testAdapter;

  static Dio create({
    String? baseUrl,
    Map<String, dynamic>? headers,
    Duration? connectTimeout = const Duration(seconds: 30),
    Duration? receiveTimeout = const Duration(seconds: 30),
    MobileSessionFailure? sessionFailure,
  }) {
    final dio = Dio(
      BaseOptions(
        baseUrl: baseUrl ?? ApiConfig.apiUrl,
        headers: headers,
        connectTimeout: connectTimeout,
        receiveTimeout: receiveTimeout,
      ),
    );

    dio.interceptors.add(DeviceIdentityInterceptor());
    dio.interceptors.add(
      MobileSessionInterceptor(sessionFailure: sessionFailure),
    );
    // Maintenance mode: the maintenance screen covers the app.
    dio.interceptors.add(MaintenanceInterceptor());
    // New terms to accept: their window opens above the app.
    dio.interceptors.add(LegalConsentInterceptor());

    // Last: the failure the user sees, in the app's language.
    dio.interceptors.add(FriendlyErrorInterceptor());

    final adapter = testAdapter;
    if (adapter != null) {
      dio.httpClientAdapter = adapter;
    }

    return dio;
  }
}

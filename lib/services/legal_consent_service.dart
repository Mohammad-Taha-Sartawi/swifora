import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/widgets.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';

/// A new text of the terms or the privacy policy the owner asks this account
/// to accept.
@immutable
class PendingLegalText {
  const PendingLegalText({
    required this.key,
    required this.number,
    required this.content,
  });

  /// 'terms' or 'privacy', and its version.
  final String key;
  final int number;
  final String content;

  static List<PendingLegalText> listFrom(Object? data) {
    if (data is! Map || data['pending'] is! List) return const [];
    return [
      for (final item in data['pending'] as List)
        if (item case {
          'key': final String key,
          'number': final int number,
          'content': final String content,
        })
          PendingLegalText(key: key, number: number, content: content),
    ];
  }
}

/// Asks the server which texts wait for this account's «موافق», and sends it
/// (swifora_backend/src/services/legalConsent.js). Until then the server
/// refuses new orders and offers with [refusalCode]; everything else works,
/// so the window can be put off with «مش هلأ».
class LegalConsentService {
  LegalConsentService({
    Future<Object?> Function(String token)? fetch,
    Future<Object?> Function(String token, List<Map<String, Object>> accepted)?
    send,
  }) : _fetch = fetch ?? _fetchFromServer,
       _send = send ?? _sendToServer;

  static final LegalConsentService instance = LegalConsentService();

  static const refusalCode = 'LEGAL_CONSENT_NEEDED';

  /// On every request: this app can show the window. An app that does not
  /// say it is never stopped.
  static const headerName = 'X-Legal-Window';

  final Future<Object?> Function(String token) _fetch;
  final Future<Object?> Function(
    String token,
    List<Map<String, Object>> accepted,
  )
  _send;

  /// What waits for an answer; empty nearly always.
  final ValueNotifier<List<PendingLegalText>> pending = ValueNotifier(const []);

  /// Whether the window shows; put off, only the line at the top does.
  final ValueNotifier<bool> open = ValueNotifier(false);

  String? _token;
  Set<String> _seen = const {};
  int _asked = 0;

  /// The signed-in account, or null after signing out.
  void setSession(String? token) {
    if (token == _token) return;
    _token = token;
    _asked++;
    _seen = const {};
    _show(const []);
    if (token != null) unawaited(refresh());
  }

  Future<void> refresh() async {
    final token = _token;
    if (token == null) return;
    final mine = ++_asked;
    try {
      final data = await _fetch(token);
      if (mine == _asked) _show(PendingLegalText.listFrom(data));
    } catch (_) {
      // Offline, an older server or a strange answer: nothing changes.
    }
  }

  void _show(List<PendingLegalText> texts) {
    final names = {for (final text in texts) '${text.key}:${text.number}'};
    // A text he was not shown yet opens the window; one he put off does not.
    if (names.difference(_seen).isNotEmpty) open.value = true;
    if (texts.isEmpty) open.value = false;
    _seen = names;
    pending.value = texts;
  }

  /// «مش هلأ».
  void later() => open.value = false;

  void showAgain() => open.value = pending.value.isNotEmpty;

  /// «موافق» on what is on the screen. False when it was not saved.
  Future<bool> accept() async {
    final token = _token;
    if (token == null) return false;
    final texts = pending.value;
    final mine = ++_asked;
    try {
      final data = await _send(token, [
        for (final text in texts) {'key': text.key, 'number': text.number},
      ]);
      if (mine == _asked) {
        _show(PendingLegalText.listFrom(data));
      } else {
        // Something asked meanwhile, maybe before this was saved: ask again.
        await refresh();
      }
      return true;
    } on DioException {
      return false;
    }
  }

  /// A request was refused until he accepts: the window opens, whatever he
  /// answered before.
  void report(DioException error) {
    final data = error.response?.data;
    if (data is! Map || data['code'] != refusalCode) return;
    _seen = const {};
    showAgain();
    unawaited(refresh());
  }

  /// Android's back button is «مش هلأ» while the window shows. Installed once,
  /// before runApp, so it is asked before the app's navigator.
  void installBackGuard() =>
      WidgetsBinding.instance.addObserver(LegalConsentBackGuard(this));

  static Dio _client(String token) => MobileApiClient.create(
    baseUrl: ApiConfig.apiUrl,
    headers: {'Authorization': 'Bearer $token'},
    connectTimeout: const Duration(seconds: 15),
    receiveTimeout: const Duration(seconds: 15),
  );

  static Future<Object?> _fetchFromServer(String token) async =>
      (await _client(token).get<Object?>('/legal/consent')).data;

  static Future<Object?> _sendToServer(
    String token,
    List<Map<String, Object>> accepted,
  ) async => (await _client(
    token,
  ).post<Object?>('/legal/consent', data: {'accepted': accepted})).data;
}

class LegalConsentBackGuard with WidgetsBindingObserver {
  LegalConsentBackGuard(this._service);

  final LegalConsentService _service;

  @override
  Future<bool> didPopRoute() async {
    if (!_service.open.value) return false;
    _service.later();
    return true;
  }
}

/// Says on each request that this app has the window, and opens it when one
/// is refused for it.
class LegalConsentInterceptor extends Interceptor {
  LegalConsentInterceptor({LegalConsentService? service})
    : _service = service ?? LegalConsentService.instance;

  final LegalConsentService _service;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    options.headers[LegalConsentService.headerName] = '1';
    handler.next(options);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    _service.report(err);
    handler.next(err);
  }
}

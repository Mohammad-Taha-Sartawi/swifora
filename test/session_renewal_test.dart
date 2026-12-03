// While the app is used, the session is renewed in the background about
// once a day (POST /auth/renew): every request, also from screens opened
// with the earlier token, then carries the fresh one, it is saved for the
// next start, and a rejection of the fresh token still signs the screen
// that holds the earlier one out.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/mobile_session_failure.dart';
import 'package:swifora/services/session_token.dart';

/// A session token (unsigned: the app only reads it) issued [age] ago.
String _token(String tag, {required Duration age}) {
  String part(Map<String, dynamic> value) =>
      base64Url.encode(utf8.encode(jsonEncode(value))).replaceAll('=', '');
  final issued = DateTime.now().subtract(age);
  final seconds = issued.millisecondsSinceEpoch ~/ 1000;
  return [
    part({'alg': 'HS256', 'typ': 'JWT'}),
    part({
      'id': 'user-1',
      'role': 'provider',
      'tag': tag,
      'iat': seconds,
      'exp': seconds + 7 * 24 * 60 * 60,
    }),
    'signature',
  ].join('.');
}

class _Server implements HttpClientAdapter {
  final List<String> authorizations = [];
  final List<String> paths = [];
  String? renewed;
  int renewStatus = 200;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    paths.add(options.path);
    authorizations.add(options.headers['Authorization']?.toString() ?? '');
    if (options.path == '/auth/renew') {
      if (renewStatus != 200) {
        return ResponseBody.fromString(
          jsonEncode({'code': 'SERVER_ERROR'}),
          renewStatus,
          headers: {
            Headers.contentTypeHeader: [Headers.jsonContentType],
          },
        );
      }
      return ResponseBody.fromString(
        jsonEncode({'token': renewed}),
        200,
        headers: {
          Headers.contentTypeHeader: [Headers.jsonContentType],
        },
      );
    }
    if (options.path == '/rejected') {
      return ResponseBody.fromString(
        jsonEncode({'code': 'SESSION_INVALID'}),
        401,
        headers: {
          Headers.contentTypeHeader: [Headers.jsonContentType],
        },
      );
    }
    return ResponseBody.fromString(
      '{}',
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  late _Server server;
  late List<String> saved;

  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  setUp(() {
    server = _Server();
    MobileApiClient.testAdapter = server;
    SessionToken.resetForTest();
    saved = [];
    SessionToken.save = (token) async => saved.add(token);
  });
  tearDown(() {
    MobileApiClient.testAdapter = null;
    SessionToken.resetForTest();
  });

  Dio screenClient(String token) => MobileApiClient.create(
    baseUrl: 'http://swifora.test/api',
    headers: {'Authorization': 'Bearer $token'},
  );

  test('a day-old session is renewed once, saved, and used by every '
      'request', () async {
    final old = _token('old', age: const Duration(hours: 25));
    final fresh = _token('fresh', age: Duration.zero);
    server.renewed = fresh;
    SessionToken.start(old);

    // Two requests at once: one renewal.
    final screen = screenClient(old);
    await Future.wait([screen.get('/orders'), screen.get('/stats')]);
    await SessionToken.renewIfDue();

    expect(server.paths.where((p) => p == '/auth/renew'), hasLength(1));
    expect(SessionToken.current, fresh);
    expect(saved, [fresh]);

    // The screen still holds the old token; the fresh one is sent.
    server.authorizations.clear();
    await screen.get('/orders');
    expect(server.authorizations.single, 'Bearer $fresh');
  });

  test('a session renewed less than a day ago is left alone', () async {
    SessionToken.start(_token('recent', age: const Duration(hours: 3)));
    await screenClient(SessionToken.current!).get('/orders');
    await SessionToken.renewIfDue();
    expect(server.paths, ['/orders']);
    expect(saved, isEmpty);
  });

  test('a failed renewal keeps the session and is tried again later', () async {
    final old = _token('old', age: const Duration(days: 2));
    SessionToken.start(old);
    server.renewStatus = 503;

    await SessionToken.renewIfDue();
    expect(SessionToken.current, old);
    await SessionToken.renewIfDue();
    expect(
      server.paths.where((p) => p == '/auth/renew'),
      hasLength(1),
      reason: 'not again right away',
    );

    final later = DateTime.now().add(
      SessionToken.retryAfter + const Duration(minutes: 1),
    );
    server.renewStatus = 200;
    server.renewed = _token('fresh', age: Duration.zero);
    await SessionToken.renewIfDue(now: later);
    expect(SessionToken.current, server.renewed);
  });

  test(
    'signing out drops the session: no renewal, tokens not swapped',
    () async {
      final old = _token('old', age: const Duration(days: 2));
      final fresh = _token('fresh', age: Duration.zero);
      server.renewed = fresh;
      SessionToken.start(old);
      await SessionToken.renewIfDue();
      SessionToken.clear();

      expect(SessionToken.current, isNull);
      expect(SessionToken.resolve(old), old);
      server.paths.clear();
      await SessionToken.renewIfDue();
      expect(server.paths, isEmpty);
    },
  );

  test(
    'a rejection of the fresh token reaches the screen holding the old',
    () async {
      final old = _token('old', age: const Duration(days: 2));
      final fresh = _token('fresh', age: Duration.zero);
      server.renewed = fresh;
      SessionToken.start(old);
      await SessionToken.renewIfDue();

      final events = <MobileSessionFailureEvent>[];
      final sub = MobileSessionFailure.instance.onRejected.listen(events.add);
      addTearDown(sub.cancel);
      await expectLater(
        screenClient(old).get('/rejected'),
        throwsA(isA<DioException>()),
      );

      expect(events, hasLength(1));
      expect(events.single.belongsTo(old), isTrue);
    },
  );
}

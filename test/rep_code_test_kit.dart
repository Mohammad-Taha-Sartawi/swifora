// Shared by the tests of the rep's code: a server that knows one code, for
// Ramallah, and a sign-up of invented people.
import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'papers_test_kit.dart';

const goodCode = 'K7QX-M4RT-9WHD-P3VC';

/// The code of a rep of Nablus.
const nablusCode = 'NB22-NB22-NB22-NB22';

/// How the server is when it is asked about a code.
enum RepServerMood { answers, offline, tooMany, older }

class RepServer implements HttpClientAdapter {
  RepServerMood mood = RepServerMood.answers;

  /// Held until completed, to look at the field while it waits.
  Completer<void>? hold;

  /// Every question about a code.
  final asked = <Map<String, dynamic>>[];

  /// Every request, with what it carried.
  final calls = <(String, Map<String, dynamic>)>[];

  /// What other paths answer, by how they end.
  final replies = <String, (int, Object)>{};

  static const _reps = {
    'K7QXM4RT9WHDP3VC': 'رام الله والبيرة',
    'NB22NB22NB22NB22': 'نابلس',
  };

  static const governorates = [
    {
      'name': 'Ramallah',
      'native': 'رام الله والبيرة',
      'cities': [
        {'name': 'Al-Bireh', 'native': 'البيرة'},
        {'name': 'Birzeit', 'native': 'بيرزيت'},
      ],
    },
    {
      'name': 'Nablus',
      'native': 'نابلس',
      'cities': [
        {'name': 'Huwara', 'native': 'حوارة'},
        {'name': 'Beita', 'native': 'بيتا'},
      ],
    },
  ];

  (int, Object) _check(Map<String, dynamic> body) {
    if (mood == RepServerMood.tooMany) {
      return (429, {'error': 'Too many requests', 'code': 'RATE_LIMITED'});
    }
    if (mood == RepServerMood.older) return (404, {'error': 'Not found'});
    final rep = _reps['${body['code']}'.replaceAll('-', '')];
    if (rep == null) {
      return (400, {'error': 'غلط', 'code': 'REP_CODE_INVALID'});
    }
    final place = body['governorate'];
    final known = governorates.any(
      (option) => option['native'] == rep && option['name'] == place,
    );
    if (place == rep || known) {
      return (200, {'ok': true, 'code': body['code'], 'governorate': rep});
    }
    return (
      400,
      {
        'error': 'غلط',
        'code': 'REP_CODE_OTHER_GOVERNORATE',
        'governorate': rep,
      },
    );
  }

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final path = options.uri.path;
    final bytes =
        await (requestStream?.expand((part) => part).toList() ??
            Future.value(<int>[]));
    final body = bytes.isEmpty ? <String, dynamic>{} : sentBody(options, bytes);
    calls.add((path, body));
    var (status, answer) = (200, <String, dynamic>{} as Object);
    if (path.endsWith('/locations/governorates')) answer = governorates;
    for (final MapEntry(key: end, value: reply) in replies.entries) {
      if (path.endsWith(end)) (status, answer) = reply;
    }
    if (path.endsWith('/reps/check')) {
      asked.add(body);
      if (mood == RepServerMood.offline) {
        throw DioException.connectionError(
          requestOptions: options,
          reason: 'no internet',
        );
      }
      final reply = _check(body);
      final held = hold;
      if (held != null) await held.future;
      (status, answer) = reply;
    }
    return ResponseBody.fromString(
      jsonEncode(answer),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// Puts [text] on the phone's clipboard; null is an empty one.
void setClipboard(WidgetTester tester, String? text) {
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
    SystemChannels.platform,
    (call) async => call.method == 'Clipboard.getData' && text != null
        ? {'text': text}
        : null,
  );
  addTearDown(
    () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      null,
    ),
  );
}

Future<void> tapKey(WidgetTester tester, String key) async {
  final at = find.byKey(Key(key));
  await tester.ensureVisible(at);
  await tester.pumpAndSettle();
  await tester.tap(at);
  await tester.pumpAndSettle();
}

Future<void> pasteCode(WidgetTester tester, String? text) async {
  setClipboard(tester, text);
  await tapKey(tester, 'repCodePaste');
}

/// Nothing, or the state the field shows («right», «wrong»...).
Finder answerOf(String state) => find.byKey(Key('repCodeAnswer:$state'));

/// [words] in the answer under the field, not in the notice of the screen.
Finder underCode(String words) => find.descendant(
  of: find.byKey(const Key('repCode')),
  matching: find.textContaining(words),
);

String codeIn(WidgetTester tester) => tester
    .widget<TextField>(find.byKey(const Key('repCodeInput')))
    .controller!
    .text;

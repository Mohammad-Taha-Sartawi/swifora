// New terms to accept (the owner, 2026-12-24): the window above the app, «مش
// هلأ» with the line that brings it back, and a refused order that opens it.
import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/legal_consent_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/legal_consent_gate.dart';

Map<String, Object> _pending([int number = 2]) => {
  'pending': [
    {'key': 'terms', 'number': number, 'title': 'ش', 'content': 'النص الجديد'},
  ],
};
const _nothing = <String, Object>{'pending': <Object>[]};

class _Server {
  Object? answer = _pending();
  bool fail = false;
  final sent = <List<Map<String, Object>>>[];

  late final service = LegalConsentService(
    fetch: (_) async => answer,
    send: (_, accepted) async {
      if (fail) throw DioException(requestOptions: RequestOptions());
      sent.add(accepted);
      return answer = _nothing;
    },
  );
}

Widget _app(_Server server, {String? token = 't', Locale? locale}) =>
    MaterialApp(
      theme: AppTheme.light,
      locale: locale ?? const Locale('ar'),
      supportedLocales: const [Locale('ar'), Locale('en')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      builder: (_, child) => LegalConsentGate(
        token: token,
        service: server.service,
        child: child!,
      ),
      home: const Scaffold(
        body: Center(child: TextField(key: Key('typed'))),
      ),
    );

final _window = find.byKey(const Key('legalConsentWindow'));
final _line = find.byKey(const Key('legalConsentLine'));

DioException _refusal() {
  final options = RequestOptions(path: '/orders');
  return DioException(
    requestOptions: options,
    response: Response(
      requestOptions: options,
      statusCode: 409,
      data: {'code': 'LEGAL_CONSENT_NEEDED', 'error': 'غيّرنا الشروط.'},
    ),
  );
}

void main() {
  test('he accepts while the app is asking: the late answer does not bring '
      'the window back', () async {
    final server = _Server();
    final accepting = Completer<Object?>();
    final service = LegalConsentService(
      fetch: (_) async => server.answer,
      send: (_, _) => accepting.future,
    );
    service.setSession('t');
    await pumpEventQueue();
    expect(service.open.value, isTrue);
    final accepted = service.accept();
    // The app came back to the front before the answer arrived.
    await service.refresh();
    accepting.complete(server.answer = _nothing);
    expect(await accepted, isTrue);
    expect(service.open.value, isFalse);
    expect(service.pending.value, isEmpty);
  });

  testWidgets('nobody signed in, or nothing to accept: the app alone', (
    tester,
  ) async {
    final server = _Server();
    await tester.pumpWidget(_app(server, token: null));
    await tester.pumpAndSettle();
    expect(_window, findsNothing);
    server.answer = _nothing;
    await tester.pumpWidget(_app(server));
    await tester.pumpAndSettle();
    expect(_window, findsNothing);
    expect(_line, findsNothing);
  });

  for (final locale in const [Locale('ar'), Locale('en')]) {
    testWidgets('the new text with its two buttons on a small phone, $locale', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final server = _Server();
      await tester.pumpWidget(_app(server, locale: locale));
      await tester.pumpAndSettle();
      expect(find.text('النص الجديد'), findsOneWidget);
      await tester.tap(find.byKey(const Key('legalConsentAccept')));
      await tester.pumpAndSettle();
      expect(server.sent, [
        [
          {'key': 'terms', 'number': 2},
        ],
      ]);
      expect(_window, findsNothing);
      expect(_line, findsNothing);
    });
  }

  testWidgets('«مش هلأ»: the app is as it was with a line on top; a refused '
      'order, a newer text and the line open it again', (tester) async {
    final server = _Server();
    await tester.pumpWidget(_app(server, token: null));
    await tester.enterText(find.byKey(const Key('typed')), 'خبز');
    await tester.pumpWidget(_app(server));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('legalConsentLater')));
    await tester.pumpAndSettle();
    expect(_window, findsNothing);
    expect(find.text('خبز'), findsOneWidget);
    // Asked again with the same text: it stays put off.
    await server.service.refresh();
    await tester.pumpAndSettle();
    expect(_window, findsNothing);
    await tester.tap(_line);
    await tester.pumpAndSettle();
    expect(_window, findsOneWidget);

    server.service.later();
    server.service.report(_refusal());
    await tester.pumpAndSettle();
    expect(_window, findsOneWidget);

    server.service.later();
    server.answer = _pending(3);
    await server.service.refresh();
    await tester.pumpAndSettle();
    expect(_window, findsOneWidget);

    // The owner took it back.
    server.answer = _nothing;
    await server.service.refresh();
    await tester.pumpAndSettle();
    expect(_window, findsNothing);
    expect(_line, findsNothing);
  });

  testWidgets('not saved: it says so and stays; back is «مش هلأ»', (
    tester,
  ) async {
    final server = _Server()..fail = true;
    await tester.pumpWidget(_app(server));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('legalConsentAccept')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('legalConsentFailed')), findsOneWidget);
    final back = LegalConsentBackGuard(server.service);
    expect(await back.didPopRoute(), isTrue);
    await tester.pumpAndSettle();
    expect(_window, findsNothing);
    expect(await back.didPopRoute(), isFalse);
  });

  test('every request says the app has the window; an answer of an older '
      'server is nothing to accept', () async {
    final options = RequestOptions(path: '/orders');
    LegalConsentInterceptor(
      service: LegalConsentService(fetch: (_) async => null),
    ).onRequest(options, RequestInterceptorHandler());
    expect(options.headers['X-Legal-Window'], '1');
    for (final data in <Object?>[
      null,
      'no',
      {'error': 'x'},
      {
        'pending': [
          {'key': 'terms'},
        ],
      },
    ]) {
      expect(PendingLegalText.listFrom(data), isEmpty);
    }
  });
}

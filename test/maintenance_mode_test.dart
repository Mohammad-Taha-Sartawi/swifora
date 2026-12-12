// Maintenance mode (وضع الصيانة): a request refused with 503 MAINTENANCE
// covers the whole app with the maintenance screen; "حاول مرة أخرى" asks
// the server again and leaves the app as it was once maintenance is over.
// (widgets/ui/maintenance_gate.dart, services/maintenance_service.dart,
// screens/maintenance_screen.dart; the server side:
// swifora_backend/src/services/maintenance.js.)
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/maintenance_service.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/maintenance_gate.dart';

const _ownerMessage = 'صيانة مجدولة حتى الساعة 3 فجراً.';

Map<String, dynamic> _maintenanceBody([String custom = _ownerMessage]) => {
  'success': false,
  'code': 'MAINTENANCE',
  'message': custom.isEmpty
      ? 'نعمل على تحسين الخدمة، نعود خلال وقت قصير.'
      : custom,
  'customMessage': custom,
  'retryAfter': 60,
};

/// Answers every request with [status] and [body].
class _Adapter implements HttpClientAdapter {
  int status = 200;
  Object body = const <String, dynamic>{};
  int requests = 0;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests += 1;
    return ResponseBody.fromString(
      jsonEncode(body),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// The server's answers to GET /api/maintenance.
class _Server {
  Object? answer = {'maintenance': false, 'message': '', 'customMessage': ''};
  bool fail = false;
  int checks = 0;

  late final service = MaintenanceService(
    fetch: () async {
      checks += 1;
      if (fail) throw Exception('no connection');
      return answer;
    },
  );

  void turnOn([String custom = _ownerMessage]) => answer = {
    'maintenance': true,
    'message': custom,
    'customMessage': custom,
  };

  void turnOff() =>
      answer = {'maintenance': false, 'message': '', 'customMessage': ''};
}

DioException _refused(Map<String, dynamic> body, {int status = 503}) {
  final request = RequestOptions(path: '/orders');
  return DioException(
    requestOptions: request,
    response: Response(requestOptions: request, statusCode: status, data: body),
    type: DioExceptionType.badResponse,
  );
}

class _FormPage extends StatelessWidget {
  const _FormPage();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('form page')),
      body: const Padding(
        padding: EdgeInsets.all(16),
        child: TextField(key: Key('orderNote')),
      ),
    );
  }
}

Widget _app(
  _Server server, {
  Locale locale = const Locale('ar'),
  ThemeMode themeMode = ThemeMode.light,
  VoidCallback? onEnded,
}) {
  return MaterialApp(
    locale: locale,
    theme: AppTheme.light,
    darkTheme: AppTheme.dark,
    themeMode: themeMode,
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: Builder(
      builder: (context) => Scaffold(
        body: Center(
          child: TextButton(
            onPressed: () => Navigator.of(
              context,
            ).push(MaterialPageRoute<void>(builder: (_) => const _FormPage())),
            child: const Text('open form'),
          ),
        ),
      ),
    ),
    builder: (context, child) => MaintenanceGate(
      service: server.service,
      onEnded: onEnded,
      child: child!,
    ),
  );
}

final _screen = find.byKey(const Key('maintenanceScreen'));
final _retry = find.byKey(const Key('maintenanceRetryButton'));

void main() {
  group('the service', () {
    test('only a 503 with code MAINTENANCE is maintenance', () {
      final server = _Server();
      final service = server.service;
      expect(
        service.report(_refused({'code': 'DATABASE_UNAVAILABLE'})),
        isFalse,
      );
      expect(
        service.report(_refused(_maintenanceBody(), status: 500)),
        isFalse,
      );
      expect(service.report(_refused({'message': 'x'})), isFalse);
      expect(service.active, isFalse);
      expect(service.report(_refused(_maintenanceBody())), isTrue);
      expect(service.active, isTrue);
      expect(service.notice.value!.message, _ownerMessage);
    });

    test('the default message is left to the app (its own language)', () {
      final service = _Server().service;
      service.report(_refused(_maintenanceBody('')));
      expect(service.notice.value!.message, '');
    });

    test('checks made at the same time ask the server once', () async {
      final server = _Server()..turnOn();
      final results = await Future.wait([
        server.service.check(),
        server.service.check(),
        server.service.check(),
      ]);
      expect(results, [true, true, true]);
      expect(server.checks, 1);
      server.turnOff();
      expect(await server.service.check(), isFalse);
      expect(server.service.active, isFalse);
      server.fail = true;
      expect(await server.service.check(), isNull);
    });

    test('every app request goes through the maintenance check', () async {
      final adapter = _Adapter()
        ..status = 503
        ..body = _maintenanceBody();
      MobileApiClient.testAdapter = adapter;
      addTearDown(() {
        MobileApiClient.testAdapter = null;
        MaintenanceService.instance.notice.value = null;
      });
      final dio = MobileApiClient.create(baseUrl: 'http://example.test/api');
      await expectLater(dio.get('/orders'), throwsA(isA<DioException>()));
      expect(adapter.requests, 1);
      expect(MaintenanceService.instance.active, isTrue);
      expect(MaintenanceService.instance.notice.value!.message, _ownerMessage);
    });
  });

  group('the screen', () {
    testWidgets('off at start: nothing is shown, asked once', (tester) async {
      final server = _Server();
      await tester.pumpWidget(_app(server));
      await tester.pumpAndSettle();
      expect(_screen, findsNothing);
      expect(find.text('open form'), findsOneWidget);
      expect(server.checks, 1);
    });

    testWidgets('on at start: the screen shows with the owner message', (
      tester,
    ) async {
      final server = _Server()..turnOn();
      await tester.pumpWidget(_app(server));
      await tester.pumpAndSettle();
      expect(_screen, findsOneWidget);
      expect(find.text(_ownerMessage), findsOneWidget);
      expect(find.text('التطبيق قيد الصيانة'), findsOneWidget);
      expect(find.text('حاول مرة أخرى'), findsOneWidget);
      // No loop: one check at start, nothing more until the user asks.
      await tester.pump(const Duration(minutes: 5));
      expect(server.checks, 1);
    });

    testWidgets(
      'a 503 MAINTENANCE covers the app; it cannot be used under it',
      (tester) async {
        final server = _Server();
        await tester.pumpWidget(_app(server));
        await tester.pumpAndSettle();

        // A request made through the app's interceptor is refused.
        final adapter = _Adapter()
          ..status = 503
          ..body = _maintenanceBody();
        final dio = Dio()
          ..httpClientAdapter = adapter
          ..interceptors.add(MaintenanceInterceptor(service: server.service));
        await tester.runAsync(() async {
          await expectLater(dio.get('/orders'), throwsA(isA<DioException>()));
        });
        await tester.pumpAndSettle();

        expect(_screen, findsOneWidget);
        expect(find.text(_ownerMessage), findsOneWidget);
        // The app is still there underneath, but a tap does not reach it.
        expect(find.text('open form', skipOffstage: false), findsOneWidget);
        await tester.tap(find.text('open form'), warnIfMissed: false);
        await tester.pumpAndSettle();
        expect(find.text('form page'), findsNothing);
      },
    );

    testWidgets('try again while still on: the screen stays and says so', (
      tester,
    ) async {
      final server = _Server()..turnOn();
      await tester.pumpWidget(_app(server));
      await tester.pumpAndSettle();
      await tester.tap(_retry);
      await tester.pumpAndSettle();
      expect(_screen, findsOneWidget);
      expect(
        find.byKey(const Key('maintenanceResult_maintenance_still_on')),
        findsOneWidget,
      );
      expect(server.checks, 2);

      // Without an answer: the screen stays, the connection is blamed.
      server.fail = true;
      await tester.tap(_retry);
      await tester.pumpAndSettle();
      expect(_screen, findsOneWidget);
      expect(
        find.byKey(const Key('maintenanceResult_maintenance_no_connection')),
        findsOneWidget,
      );
    });

    testWidgets(
      'try again once it is over: back where the user was, typed text kept',
      (tester) async {
        final server = _Server();
        var ended = 0;
        await tester.pumpWidget(_app(server, onEnded: () => ended += 1));
        await tester.pumpAndSettle();

        // The user is writing in a form when maintenance starts.
        await tester.tap(find.text('open form'));
        await tester.pumpAndSettle();
        await tester.enterText(
          find.byKey(const Key('orderNote')),
          'الطابق الثاني',
        );
        server.service.report(_refused(_maintenanceBody()));
        await tester.pumpAndSettle();
        expect(_screen, findsOneWidget);
        expect(ended, 0);

        server.turnOff();
        await tester.tap(_retry);
        await tester.pumpAndSettle();

        expect(_screen, findsNothing);
        expect(find.text('form page'), findsOneWidget);
        expect(find.text('الطابق الثاني'), findsOneWidget);
        expect(ended, 1);
      },
    );

    testWidgets('the back button does nothing while it shows', (tester) async {
      final server = _Server();
      server.service.installBackGuard();
      addTearDown(server.service.removeBackGuard);
      await tester.pumpWidget(_app(server));
      await tester.pumpAndSettle();
      await tester.tap(find.text('open form'));
      await tester.pumpAndSettle();

      server.service.report(_refused(_maintenanceBody()));
      await tester.pumpAndSettle();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(_screen, findsOneWidget);

      server.turnOff();
      await tester.tap(_retry);
      await tester.pumpAndSettle();
      // The page under it was not popped; back works again afterwards.
      expect(find.text('form page'), findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.text('form page'), findsNothing);
      expect(find.text('open form'), findsOneWidget);
    });

    for (final themeMode in [ThemeMode.light, ThemeMode.dark]) {
      testWidgets(
        'English, ${themeMode.name}: the default message in English',
        (tester) async {
          final server = _Server()..turnOn('');
          await tester.pumpWidget(
            _app(server, locale: const Locale('en'), themeMode: themeMode),
          );
          await tester.pumpAndSettle();
          expect(find.text('Swifora is under maintenance'), findsOneWidget);
          expect(
            find.text('We are improving the service and will be back shortly.'),
            findsOneWidget,
          );
          expect(find.text('Try again'), findsOneWidget);
          expect(tester.takeException(), isNull);
        },
      );
    }

    testWidgets('a small phone with large text: nothing overflows', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 1.6;
      addTearDown(() {
        tester.view.reset();
        tester.platformDispatcher.clearTextScaleFactorTestValue();
      });
      final server = _Server()..turnOn('ص' * 300);
      await tester.pumpWidget(_app(server));
      await tester.pumpAndSettle();
      expect(_screen, findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.scrollUntilVisible(_retry, 100);
      expect(_retry, findsOneWidget);
    });
  });
}

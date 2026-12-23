// The app opened without internet while an account is signed in (the owner,
// 2026-12-23): «ما في إنترنت» instead of the sign-in form; it tries again by
// itself and goes straight into the account.
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/app/app_event.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/bloc/auth/auth_state.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/important_notice.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/theme_service.dart';

import 'ux03_screen_harness.dart';

class _Vault implements TokenVault {
  final Map<String, String> values = {};

  @override
  Future<String?> read(String key) async => values[key];
  @override
  Future<void> write(String key, String value) async => values[key] = value;
  @override
  Future<void> delete(String key) async => values.remove(key);
}

/// Answers each check of the session with [answer].
class _Gateway implements AuthGateway {
  int checks = 0;
  Future<Map<String, dynamic>> Function() answer = () async =>
      throw Exception('no internet');

  @override
  Future<Map<String, dynamic>> validateSession(String token) {
    checks++;
    return answer();
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

String _token() {
  String part(Object value) =>
      base64Url.encode(utf8.encode(jsonEncode(value))).replaceAll('=', '');
  final exp =
      DateTime.now().add(const Duration(days: 1)).millisecondsSinceEpoch ~/
      1000;
  return '${part({'alg': 'HS256'})}.'
      '${part({'id': 'u1', 'role': 'customer', 'exp': exp})}.sig';
}

const _me = {
  'user': {
    'id': 'u1',
    'fullName': 'زبون أول',
    'email': 'c@example.test',
    'phone': '0591111111',
    'role': 'customer',
    'area': 'رام الله',
    'publicId': 'CUS-1',
    'appTourSeen': true,
  },
};

void main() {
  late Ux03Harness harness;
  late _Gateway gateway;
  late _Vault vault;

  setUp(() {
    SharedPreferences.setMockInitialValues({'app_tour_seen_u1': true});
    harness = Ux03Harness();
    harness.api.reset();
    gateway = _Gateway();
    vault = _Vault()..values[SessionStorage.secureTokenKey] = _token();
    ImportantNotice.take();
  });
  tearDown(() => harness.dispose());

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  Future<AuthBloc> openApp(WidgetTester tester) async {
    final auth = AuthBloc(
      authService: gateway,
      sessionStorage: SessionStorage(vault: vault),
    );
    await tester.pumpWidget(
      MultiBlocProvider(
        providers: [
          BlocProvider(
            create: (_) => AppBloc()..add(SetLocale(const Locale('ar'))),
          ),
          BlocProvider<AuthBloc>(create: (_) => auth),
          BlocProvider(create: (_) => NotificationBloc()),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar'), Locale('en')],
          localizationsDelegates: const [
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          home: const LoginScreen(),
        ),
      ),
    );
    await settle(tester);
    return auth;
  }

  Future<void> close(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 10));
  }

  final screen = find.byKey(const Key('offlineStartScreen'));
  final cover = find.byKey(const Key('startupCover'));

  testWidgets('says so, keeps the session, and goes in by itself when the '
      'internet is back', (tester) async {
    final auth = await openApp(tester);
    expect(auth.state, isA<AuthOffline>());
    expect(screen, findsOneWidget);
    expect(find.text('ما في إنترنت'), findsOneWidget);
    expect(vault.values[SessionStorage.secureTokenKey], isNotNull);
    expect(gateway.checks, 1);

    // Tries again by itself; the screen does not blink meanwhile.
    await tester.pump(const Duration(seconds: 5));
    expect(gateway.checks, 2);
    expect(screen, findsOneWidget);
    expect(cover, findsNothing);
    await settle(tester);

    gateway.answer = () async => Map<String, dynamic>.from(_me);
    await tester.pump(const Duration(seconds: 5));
    await settle(tester);
    await tester.pump(const Duration(seconds: 1));
    expect(auth.state, isA<AuthSuccess>());
    expect(find.byType(HomeScreen), findsOneWidget);
    expect(screen, findsNothing);
    await close(tester);
  });

  testWidgets('«جرّب مرة ثانية» tries at once and says what came of it', (
    tester,
  ) async {
    await openApp(tester);
    gateway.answer = () async {
      await Future<void>.delayed(const Duration(milliseconds: 500));
      throw Exception('no internet');
    };
    await tester.tap(find.byKey(const Key('offlineRetryButton')));
    await tester.pump(const Duration(milliseconds: 100));
    expect(gateway.checks, 2);
    expect(
      tester
          .widget<ElevatedButton>(find.byKey(const Key('offlineRetryButton')))
          .enabled,
      isFalse,
    );
    await tester.pump(const Duration(milliseconds: 500));
    await settle(tester);
    expect(find.textContaining('لسا ما في إنترنت'), findsOneWidget);
    await close(tester);
  });

  testWidgets('back in the app: tried at once; one attempt at a time', (
    tester,
  ) async {
    await openApp(tester);
    gateway.answer = () => Future<Map<String, dynamic>>.delayed(
      const Duration(seconds: 12),
      () => throw Exception('no internet'),
    );
    for (final state in const [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await tester.pump(const Duration(seconds: 15));
    expect(gateway.checks, 1, reason: 'nothing in the background');
    for (final state in const [
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await tester.pump();
    expect(gateway.checks, 2);
    await tester.pump(const Duration(seconds: 10));
    expect(gateway.checks, 2, reason: 'the first one is still waiting');
    await tester.pump(const Duration(seconds: 3));
    await close(tester);
  });

  testWidgets('the session is no longer good: the sign-in form', (
    tester,
  ) async {
    final auth = await openApp(tester);
    gateway.answer = () async =>
        throw SessionRejectedException(statusCode: 401, message: 'expired');
    await tester.pump(const Duration(seconds: 5));
    await settle(tester);
    expect(auth.state, isA<AuthInitial>());
    expect(screen, findsNothing);
    expect(find.text('زبون'), findsOneWidget);
    await close(tester);
  });

  testWidgets('the server is the one failing: the same screen, still signed '
      'in, and in by itself when it is back', (tester) async {
    final dio = Dio(BaseOptions(baseUrl: 'http://127.0.0.1:1/api'));
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) => handler.reject(
          DioException(
            requestOptions: options,
            type: DioExceptionType.badResponse,
            response: Response(requestOptions: options, statusCode: 502),
          ),
        ),
      ),
    );
    final service = AuthService(dio: dio);
    gateway.answer = () => service.validateSession('t');
    final auth = await openApp(tester);
    expect(screen, findsOneWidget);
    expect(find.text('ما في إنترنت'), findsOneWidget);
    expect(vault.values[SessionStorage.secureTokenKey], isNotNull);

    gateway.answer = () async => Map<String, dynamic>.from(_me);
    await tester.pump(const Duration(seconds: 5));
    await settle(tester);
    await tester.pump(const Duration(seconds: 1));
    expect(auth.state, isA<AuthSuccess>());
    await close(tester);
  });

  testWidgets('frozen while the app was closed: the reason shows', (
    tester,
  ) async {
    final dio = Dio(BaseOptions(baseUrl: 'http://127.0.0.1:1/api'));
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) => handler.reject(
          DioException(
            requestOptions: options,
            type: DioExceptionType.badResponse,
            response: Response(
              requestOptions: options,
              statusCode: 403,
              data: {
                'code': 'ACCOUNT_INACTIVE',
                'state': 'frozen',
                'error': 'حسابك مجمّد: عليك مبلغ للمنصة',
              },
            ),
          ),
        ),
      ),
    );
    final service = AuthService(dio: dio);
    gateway.answer = () => service.validateSession('t');
    await openApp(tester);
    expect(find.text('حسابك مجمّد: عليك مبلغ للمنصة'), findsOneWidget);
    expect(screen, findsNothing);
    await tester.pump(const Duration(seconds: 6));
    await close(tester);
  });
}

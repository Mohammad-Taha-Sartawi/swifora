// A signed-in person opening the app saw the sign-in form for about half a
// second before their home screen (performance test on a Redmi A5,
// 2026-12-08). While the saved session is checked, the logo now covers the
// form; the form shows only when there is no session to restore.
import 'dart:async';
import 'dart:convert';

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
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/services/auth_service.dart';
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

/// The session check waits until the test answers it.
class _PendingGateway implements AuthGateway {
  final answer = Completer<Map<String, dynamic>>();

  @override
  Future<Map<String, dynamic>> validateSession(String token) => answer.future;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

String _restorableToken() {
  String part(Object value) =>
      base64Url.encode(utf8.encode(jsonEncode(value))).replaceAll('=', '');
  final exp =
      DateTime.now().add(const Duration(days: 1)).millisecondsSinceEpoch ~/
      1000;
  return '${part({'alg': 'HS256'})}.'
      '${part({'id': 'u1', 'role': 'customer', 'exp': exp})}.sig';
}

void main() {
  late Ux03Harness harness;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  Future<AuthBloc> openApp(
    WidgetTester tester, {
    required _PendingGateway gateway,
    String? savedToken,
  }) async {
    final vault = _Vault();
    if (savedToken != null) {
      vault.values[SessionStorage.secureTokenKey] = savedToken;
    }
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
    await tester.pump();
    return auth;
  }

  final cover = find.byKey(const Key('startupCover'));

  test('the app starts by restoring the saved session', () {
    final auth = AuthBloc(
      authService: _PendingGateway(),
      sessionStorage: SessionStorage(vault: _Vault()),
    );
    expect(auth.state, isA<AuthRestoring>());
    // Still a loading state: the sign-in button stays disabled meanwhile.
    expect(auth.state, isA<AuthLoading>());
    auth.close();
  });

  testWidgets('the logo covers the form while the session is checked', (
    tester,
  ) async {
    final gateway = _PendingGateway();
    final auth = await openApp(
      tester,
      gateway: gateway,
      savedToken: _restorableToken(),
    );

    expect(auth.state, isA<AuthRestoring>());
    expect(cover, findsOneWidget);

    // The server no longer accepts the session: the form is shown.
    gateway.answer.completeError(
      SessionRejectedException(statusCode: 401, message: 'expired'),
    );
    await tester.pump();
    await tester.pump();

    expect(auth.state, isA<AuthInitial>());
    expect(cover, findsNothing);
    expect(find.text('زبون'), findsOneWidget);

    // Let the area list request finish, then remove the app (which closes
    // the bloc).
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('without a saved session the form shows at once', (tester) async {
    final auth = await openApp(tester, gateway: _PendingGateway());
    await tester.pump();

    expect(auth.state, isA<AuthInitial>());
    expect(cover, findsNothing);

    // Let the area list request finish, then remove the app (which closes
    // the bloc).
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a network failure shows «no internet», never the form', (
    tester,
  ) async {
    final gateway = _PendingGateway();
    final auth = await openApp(
      tester,
      gateway: gateway,
      savedToken: _restorableToken(),
    );
    expect(cover, findsOneWidget);

    gateway.answer.completeError(Exception('offline'));
    await tester.pump();
    await tester.pump();

    expect(auth.state, isA<AuthOffline>());
    expect(cover, findsNothing);
    expect(find.byKey(const Key('offlineStartScreen')), findsOneWidget);

    // Let the area list request finish, then remove the app (which closes
    // the bloc).
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a slow check shows a spinner under the logo', (tester) async {
    final gateway = _PendingGateway();
    await openApp(tester, gateway: gateway, savedToken: _restorableToken());

    final spinner = find.descendant(
      of: cover,
      matching: find.byType(AnimatedOpacity),
    );
    expect(tester.widget<AnimatedOpacity>(spinner).opacity, 0);
    await tester.pump(const Duration(milliseconds: 1300));
    expect(tester.widget<AnimatedOpacity>(spinner).opacity, 1);

    gateway.answer.completeError(
      SessionRejectedException(statusCode: 401, message: 'expired'),
    );
    await tester.pump();
    await tester.pump();
    // Let the area list request finish, then remove the app (which closes
    // the bloc).
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pumpWidget(const SizedBox());
  });
}

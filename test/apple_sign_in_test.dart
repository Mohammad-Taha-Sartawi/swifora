// "Continue with Apple" on the sign-in screen: only on iPhone; sends Apple's
// token, nonce and name to /auth/apple; a new customer agrees and is
// created through /auth/apple/complete; closing Apple's sheet does nothing;
// it sits beside the Google button.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/apple_sign_in_service.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/google_sign_in_service.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/apple_sign_in_button.dart';
import 'package:swifora/widgets/ui/google_sign_in_button.dart';

class _Vault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) async {}
}

class _Gateway implements AuthGateway {
  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnimplementedError();
}

class _Server implements HttpClientAdapter {
  Map<String, dynamic> appleReply = const {};
  Map<String, dynamic> completeReply = const {};
  final List<(String, Map<String, dynamic>)> calls = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final path = options.uri.path;
    final bytes =
        await (requestStream?.expand((c) => c).toList() ??
            Future.value(<int>[]));
    final body = bytes.isEmpty
        ? <String, dynamic>{}
        : Map<String, dynamic>.from(jsonDecode(utf8.decode(bytes)) as Map);
    calls.add((path, body));
    Object reply = <String, dynamic>{};
    if (path.endsWith('/locations/governorates')) reply = const [];
    if (path.endsWith('/auth/apple')) reply = appleReply;
    if (path.endsWith('/auth/apple/complete')) reply = completeReply;
    return ResponseBody.fromString(
      jsonEncode(reply),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

Widget _app({ThemeData? theme}) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(
      create: (_) => AuthBloc(
        authService: _Gateway(),
        sessionStorage: SessionStorage(vault: _Vault()),
        checkOnStart: false,
      ),
    ),
  ],
  child: MaterialApp(
    theme: theme ?? AppTheme.light,
    locale: const Locale('en'),
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: const LoginScreen(),
  ),
);

void main() {
  late _Server server;
  var appleCalls = 0;
  setUp(() {
    ApiConfig.initForTesting('http://127.0.0.1:1');
    server = _Server();
    MobileApiClient.testAdapter = server;
    appleCalls = 0;
    AppleSignInService.availableOverride = true;
    AppleSignInService.credentialOverride = () async {
      appleCalls += 1;
      return const AppleSignInCredential(
        identityToken: 'apple-identity-token',
        rawNonce: 'raw-nonce-0123456789abcdef',
        fullName: 'Lina Haddad',
      );
    };
  });
  tearDown(() {
    MobileApiClient.testAdapter = null;
    AppleSignInService.availableOverride = null;
    AppleSignInService.credentialOverride = null;
    GoogleSignInService.availableOverride = null;
  });

  // The Apple button keeps its spinner while the agreements are open, so
  // the screen never "settles": step time forward instead.
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> tapApple(WidgetTester tester) async {
    final button = find.byKey(const Key('appleSignInButton'));
    await tester.ensureVisible(button);
    await tester.tap(button);
    await settle(tester);
  }

  testWidgets('no Apple button away from iPhone', (tester) async {
    AppleSignInService.availableOverride = null; // real check: tests not iOS
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    expect(find.byType(AppleSignInButton), findsNothing);
    expect(find.text('or'), findsNothing);
  });

  testWidgets('Apple and Google sit together under one divider', (
    tester,
  ) async {
    GoogleSignInService.availableOverride = true;
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    expect(find.text('or'), findsOneWidget);
    expect(find.text('Continue with Apple'), findsOneWidget);
    expect(find.byType(GoogleSignInButton), findsOneWidget);
    // Same height, Apple first.
    final apple = tester.getRect(find.byType(AppleSignInButton));
    final google = tester.getRect(find.byType(GoogleSignInButton));
    expect(apple.height, google.height);
    expect(apple.top, lessThan(google.top));
  });

  testWidgets('a driver under review sees that, signing in with Apple', (
    tester,
  ) async {
    server.appleReply = {
      'pending': true,
      'code': 'ACCOUNT_PENDING_APPROVAL',
      'message': 'Your account is being reviewed.',
    };
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await tester.tap(find.text('Provider'));
    await tester.pump();
    await tapApple(tester);

    final (_, body) = server.calls.firstWhere(
      (c) => c.$1.endsWith('/auth/apple'),
    );
    expect(body, {
      'identityToken': 'apple-identity-token',
      'nonce': 'raw-nonce-0123456789abcdef',
      'fullName': 'Lina Haddad',
      'role': 'provider',
    });
    expect(find.text('Your account is being reviewed.'), findsOneWidget);
  });

  testWidgets('a new customer agrees and the account is made with Apple', (
    tester,
  ) async {
    server.appleReply = {
      'needsProfile': true,
      'registrationToken': 'apple-reg-token',
      'profile': {'fullName': 'Lina Haddad', 'email': 'x@privaterelay.test'},
    };
    server.completeReply = {'pending': true, 'message': 'Account created.'};
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await tapApple(tester);
    await tester.tap(find.text('Agree'));
    await settle(tester);
    await tester.tap(find.text('Agree'));
    await settle(tester);

    final (_, sent) = server.calls.firstWhere(
      (c) => c.$1.endsWith('/auth/apple/complete'),
    );
    expect(sent['registrationToken'], 'apple-reg-token');
    expect(sent['fullName'], 'Lina Haddad');
    expect(sent['privacyPolicy'], true);
    expect(server.calls.where((c) => c.$1.contains('/auth/google')), isEmpty);
  });

  testWidgets('closing Apple\'s sheet does nothing', (tester) async {
    AppleSignInService.credentialOverride = () async => null;
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await tapApple(tester);
    expect(server.calls.where((c) => c.$1.contains('/auth/apple')), isEmpty);
    expect(
      find.text("Couldn't sign in with Apple. Please try again."),
      findsNothing,
    );
  });

  testWidgets('an Apple error says so', (tester) async {
    AppleSignInService.credentialOverride = () async =>
        throw StateError('Apple returned no identity token');
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await tapApple(tester);
    expect(
      find.text("Couldn't sign in with Apple. Please try again."),
      findsOneWidget,
    );
  });

  testWidgets('the Apple button is white on the dark theme', (tester) async {
    await tester.pumpWidget(_app(theme: AppTheme.dark));
    await tester.pumpAndSettle();
    final button = tester.widget<FilledButton>(
      find.byKey(const Key('appleSignInButton')),
    );
    expect(
      button.style!.backgroundColor!.resolve(<WidgetState>{}),
      Colors.white,
    );
    expect(appleCalls, 0);
  });
}

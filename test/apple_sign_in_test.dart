// "Continue with Apple" on the sign-in screen (iPhone): hidden until it is
// switched on; Apple's token, nonce and name go to /auth/apple; a new
// customer agrees and completes under /auth/apple/complete; closing
// Apple's sheet does nothing; the iPhone project carries what Apple and
// Google need.
import 'dart:convert';
import 'dart:io';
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
import 'package:swifora/services/google_auth_api.dart';
import 'package:swifora/services/google_sign_in_service.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/services/vehicle_papers.dart';
import 'package:swifora/widgets/ui/apple_sign_in_button.dart';
import 'package:swifora/widgets/ui/google_sign_in_button.dart';

import 'papers_test_kit.dart';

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
    final body = bytes.isEmpty ? <String, dynamic>{} : sentBody(options, bytes);
    calls.add((path, body));
    Object reply = <String, dynamic>{};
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
  setUp(() {
    ApiConfig.initForTesting('http://127.0.0.1:1');
    server = _Server();
    MobileApiClient.testAdapter = server;
    AppleSignInService.availableOverride = true;
    AppleSignInService.credentialOverride = () async => const AppleCredential(
      identityToken: 'apple-identity-token',
      rawNonce: 'raw-nonce-0123456789abcdef',
      fullName: 'Lina Haddad',
    );
  });
  tearDown(() {
    MobileApiClient.testAdapter = null;
    AppleSignInService.availableOverride = null;
    AppleSignInService.credentialOverride = null;
    GoogleSignInService.availableOverride = null;
  });

  List<Map<String, dynamic>> sent(String suffix) => [
    for (final (path, body) in server.calls)
      if (path.endsWith(suffix)) body,
  ];

  // A few frames, not pumpAndSettle: the agreements keep animating.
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

  testWidgets('no Apple button until it is switched on (and only on iPhone)', (
    tester,
  ) async {
    AppleSignInService.availableOverride = null; // real check
    expect(AppleSignInService.isAvailable, isFalse);
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    expect(find.byType(AppleSignInButton), findsNothing);
  });

  testWidgets('Apple comes first, beside Google, the same size', (
    tester,
  ) async {
    GoogleSignInService.availableOverride = true;
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    final apple = find.byType(AppleSignInButton);
    final google = find.byType(GoogleSignInButton);
    expect(apple, findsOneWidget);
    expect(google, findsOneWidget);
    expect(tester.getTopLeft(apple).dy, lessThan(tester.getTopLeft(google).dy));
    expect(tester.getSize(apple).height, tester.getSize(google).height);
    expect(find.text('Continue with Apple'), findsOneWidget);
  });

  testWidgets('black on a light screen, white on a dark one', (tester) async {
    Color background() => tester
        .widget<FilledButton>(find.byKey(const Key('appleSignInButton')))
        .style!
        .backgroundColor!
        .resolve(const {})!;
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    expect(background(), Colors.black);
    await tester.pumpWidget(_app(theme: AppTheme.dark));
    await tester.pumpAndSettle();
    expect(background(), Colors.white);
  });

  testWidgets(
    "a driver under review sees that; Apple's token, nonce and name are sent",
    (tester) async {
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

      expect(sent('/auth/apple').single, {
        'identityToken': 'apple-identity-token',
        'rawNonce': 'raw-nonce-0123456789abcdef',
        'fullName': 'Lina Haddad',
        'role': 'provider',
      });
      expect(find.text('Your account is being reviewed.'), findsOneWidget);
    },
  );

  testWidgets('a new customer agrees, then completes under /auth/apple', (
    tester,
  ) async {
    server.appleReply = {
      'needsProfile': true,
      'registrationToken': 'apple-reg-token',
      'profile': {
        'fullName': 'Lina Haddad',
        'email': 'x7@privaterelay.appleid.com',
        'role': 'customer',
      },
    };
    server.completeReply = {'pending': true, 'message': 'Done for the test.'};
    await tester.pumpWidget(_app());
    await settle(tester);
    await tapApple(tester);
    await tester.tap(find.text('Agree'));
    await settle(tester);
    await tester.tap(find.text('Agree'));
    await settle(tester);

    expect(sent('/auth/apple/complete').single, {
      'registrationToken': 'apple-reg-token',
      'fullName': 'Lina Haddad',
      'phone': '',
      'governorate': '',
      'area': '',
      'privacyPolicy': true,
    });
    expect(sent('/auth/google/complete'), isEmpty);
  });

  test(
    "a driver's papers go to /auth/apple/complete with the sign-up",
    () async {
      server.completeReply = {'pending': true};
      await GoogleAuthApi(provider: 'apple').complete(
        registrationToken: 'apple-reg-token',
        fullName: 'Lina Haddad',
        papers: VehiclePapers(
          vehicleType: 'motorcycle',
          way: PaperWay.licence,
          licenceDay: '2099-08-12',
          pictures: {'licenceFront': onePixel, 'licenceBack': onePixel},
        ),
      );
      final body = sent('/auth/apple/complete').single;
      expect(body['registrationToken'], 'apple-reg-token');
      expect(body['vehicleType'], 'motorcycle');
      expect(body['licenceDay'], '2099-08-12');
      expect(body['files'], ['licenceFront', 'licenceBack']);
    },
  );

  testWidgets("closing Apple's sheet does nothing", (tester) async {
    AppleSignInService.credentialOverride = () async => null;
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await tapApple(tester);
    expect(server.calls.where((c) => c.$1.contains('/auth/apple')), isEmpty);
  });

  testWidgets('an Apple error says so', (tester) async {
    AppleSignInService.credentialOverride = () async =>
        throw StateError('no identity token');
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();
    await tapApple(tester);
    expect(
      find.text("Couldn't sign in with Apple. Please try again."),
      findsOneWidget,
    );
    expect(server.calls.where((c) => c.$1.contains('/auth/apple')), isEmpty);
  });

  test(
    'the nonce is random and the server gets its SHA-256 inside the token',
    () {
      final a = AppleSignInService.randomNonce();
      final b = AppleSignInService.randomNonce();
      expect(a.length, 32);
      expect(a, isNot(b));
      expect(RegExp(r'^[0-9A-Za-z\-._]+$').hasMatch(a), isTrue);
      // The known SHA-256 of "abc" (the server computes it the same way).
      expect(
        AppleSignInService.sha256Hex('abc'),
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      );
    },
  );

  group('the iPhone project', () {
    String read(String path) => File(path).readAsStringSync();

    test('has the "Sign in with Apple" entitlement in every build', () {
      for (final file in [
        'ios/Runner/Release.entitlements',
        'ios/Runner/DebugProfile.entitlements',
      ]) {
        expect(
          read(file),
          contains('<key>com.apple.developer.applesignin</key>'),
          reason: file,
        );
      }
    });

    test("registers Google's reversed client ID as a URL scheme", () {
      expect(
        read('ios/Runner/Info.plist'),
        contains(r'<string>$(GOOGLE_REVERSED_CLIENT_ID)</string>'),
      );
      // A placeholder until ci_scripts/ci_post_clone.sh (Xcode Cloud) writes
      // the real one to GoogleSignIn.xcconfig, which is not in Git.
      for (final file in [
        'ios/Flutter/Debug.xcconfig',
        'ios/Flutter/Release.xcconfig',
      ]) {
        final config = read(file);
        expect(config, contains('GOOGLE_REVERSED_CLIENT_ID = '), reason: file);
        expect(
          config,
          contains('#include? "GoogleSignIn.xcconfig"'),
          reason: file,
        );
      }
      expect(
        read('ios/ci_scripts/ci_post_clone.sh'),
        contains('ios/Flutter/GoogleSignIn.xcconfig'),
      );
      expect(read('ios/.gitignore'), contains('Flutter/GoogleSignIn.xcconfig'));
    });
  });
}

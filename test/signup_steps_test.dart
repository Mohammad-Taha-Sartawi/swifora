// Creating an account in short steps (owner's pick «ب», 2026-12-22):
// a customer has two (details, sign-in), a driver three (details, plan,
// sign-in). «التالي» checks the step, «السابق» keeps what was typed, the
// phone's back goes one step back, and the account is created with every
// value of every step.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

import 'signup_steps_helper.dart';

class _Stores extends StoreService {
  @override
  Future<bool> isEnabled() async => false;
}

class _Vault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) async {}
}

class _Gateway implements AuthGateway {
  Map<String, String>? registered;

  @override
  Future<Map<String, dynamic>> login(
    String email,
    String password,
    String role,
  ) => throw UnimplementedError();

  @override
  Future<Map<String, dynamic>> register(
    String fullName,
    String email,
    String phone,
    String password,
    String role,
    String area, {
    String governorate = '',
    bool privacyPolicy = true,
    String commissionPlan = '',
  }) async {
    registered = {
      'name': fullName,
      'email': email,
      'phone': phone,
      'password': password,
      'role': role,
      'area': area,
      'governorate': governorate,
      'plan': commissionPlan,
    };
    throw const AuthRequestException('stop', code: 'STOP');
  }

  @override
  Future<Map<String, dynamic>> validateSession(String token) =>
      throw UnimplementedError();
}

Widget _app(_Gateway gateway, {ThemeMode mode = ThemeMode.light}) =>
    MultiBlocProvider(
      providers: [
        BlocProvider(create: (_) => AppBloc()),
        BlocProvider(
          create: (_) => AuthBloc(
            authService: gateway,
            sessionStorage: SessionStorage(vault: _Vault()),
            checkOnStart: false,
          ),
        ),
      ],
      child: MaterialApp(
        theme: AppTheme.light,
        darkTheme: AppTheme.dark,
        themeMode: mode,
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        home: LoginScreen(storeService: _Stores()),
      ),
    );

Future<void> _openSignUp(
  WidgetTester tester,
  _Gateway gateway, {
  bool driver = false,
  ThemeMode mode = ThemeMode.light,
}) async {
  tester.view.physicalSize = const Size(1170, 2532);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(_app(gateway, mode: mode));
  await tester.pumpAndSettle();
  if (driver) {
    await tester.tap(find.text('سائق'));
    await tester.pumpAndSettle();
  }
  final toggle = find.byKey(const Key('authModeToggle'));
  await tester.ensureVisible(toggle);
  await tester.tap(toggle);
  await tester.pumpAndSettle();
}

Future<void> _agreeAndSend(WidgetTester tester) async {
  final create = find.widgetWithText(ElevatedButton, 'إنشاء حساب');
  await tester.ensureVisible(create);
  await tester.tap(create);
  await tester.pumpAndSettle();
  for (var i = 0; i < 2; i++) {
    await tester.tap(find.text('أوافق'));
    await tester.pumpAndSettle();
  }
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));
  useSignupLocations();

  for (final mode in [ThemeMode.light, ThemeMode.dark]) {
    testWidgets('a customer has two steps (${mode.name})', (tester) async {
      await _openSignUp(tester, _Gateway(), mode: mode);
      expect(find.byKey(const Key('signupHeader')), findsOneWidget);
      expect(find.text('إنشاء حساب جديد'), findsOneWidget);
      expect(find.text('معلوماتك'), findsOneWidget);
      expect(find.text('الخطوة 1 من 2'), findsOneWidget);
      // The name keeps its limit without a «0/80» counter.
      expect(find.text('0/80'), findsNothing);
      expect(find.byKey(const Key('signupPrevious')), findsNothing);

      await fillSignupDetails(tester);
      await tapSignupNext(tester);
      expect(find.text('حساب الدخول'), findsOneWidget);
      expect(find.text('الخطوة 2 من 2'), findsOneWidget);
      // Each step starts at the top of the page.
      expect(
        find.byKey(const Key('signupProgress')).hitTestable(),
        findsOneWidget,
      );
      expect(find.byKey(const Key('emailField')), findsOneWidget);
      expect(find.byKey(const Key('confirmPasswordField')), findsOneWidget);
      expect(find.byKey(const Key('signupPrevious')), findsOneWidget);
      expect(find.byKey(const Key('signupNext')), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('«التالي» stays on a step with what is missing', (tester) async {
    await _openSignUp(tester, _Gateway());
    await tapSignupNext(tester);
    expect(find.text('الخطوة 1 من 2'), findsOneWidget);
    expect(find.byType(SnackBar), findsOneWidget);
    expect(find.byKey(const Key('emailField')), findsNothing);
    await tester.pumpAndSettle(const Duration(seconds: 11));
  });

  testWidgets('«السابق» keeps what was typed', (tester) async {
    await _openSignUp(tester, _Gateway());
    await fillSignupDetails(tester, name: 'سلمى خالد');
    await tapSignupNext(tester);
    await tester.tap(find.byKey(const Key('signupPrevious')));
    await tester.pumpAndSettle();
    expect(find.text('الخطوة 1 من 2'), findsOneWidget);
    expect(find.text('سلمى خالد'), findsOneWidget);
    expect(find.text('0599123456'), findsOneWidget);
    // Back on the second step without typing again.
    await tapSignupNext(tester);
    expect(find.text('الخطوة 2 من 2'), findsOneWidget);
  });

  testWidgets('a driver picks a plan on a step of its own', (tester) async {
    final gateway = _Gateway();
    await _openSignUp(tester, gateway, driver: true);
    expect(find.text('الخطوة 1 من 3'), findsOneWidget);
    expect(find.byKey(const Key('commissionPlanPicker')), findsNothing);

    await fillSignupDetails(tester);
    await tapSignupNext(tester);
    expect(find.text('الخطوة 2 من 3'), findsOneWidget);
    expect(find.byKey(const Key('commissionPlanPicker')), findsOneWidget);
    // The step names the plan once, above the bar.
    expect(find.text('خطة العمولة'), findsOneWidget);

    // No plan yet: «التالي» stays.
    await tapSignupNext(tester);
    expect(find.text('الخطوة 2 من 3'), findsOneWidget);
    expect(find.byKey(const Key('commissionPlanError')), findsOneWidget);
    await tester.pumpAndSettle(const Duration(seconds: 11));

    await tester.tap(
      find.byKey(const Key('commissionPlanOption:subscription')),
    );
    await tester.pumpAndSettle();
    await tapSignupNext(tester);
    expect(find.text('الخطوة 3 من 3'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('emailField')), 'd@b.co');
    await tester.enterText(
      find.byKey(const Key('passwordField')),
      'Password123!abc',
    );
    await tester.enterText(
      find.byKey(const Key('confirmPasswordField')),
      'Password123!abc',
    );
    await _agreeAndSend(tester);

    // Every step's values reach the account, as one request.
    expect(gateway.registered, {
      'name': 'Test Person',
      'email': 'd@b.co',
      'phone': '0599123456',
      'password': 'Password123!abc',
      'role': 'provider',
      'area': 'Al-Bireh',
      'governorate': gateway.registered!['governorate'],
      'plan': 'subscription',
    });
    expect(gateway.registered!['governorate'], isNotEmpty);
  });

  testWidgets('the phone back goes one step back, then to sign-in', (
    tester,
  ) async {
    await _openSignUp(tester, _Gateway());
    await fillSignupDetails(tester);
    await tapSignupNext(tester);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('الخطوة 1 من 2'), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('loginCityHeader')), findsOneWidget);
    expect(find.byKey(const Key('signupHeader')), findsNothing);
  });

  testWidgets('the back button on top returns to sign-in', (tester) async {
    await _openSignUp(tester, _Gateway());
    // The sign-up opens at its top, though its link is at the bottom.
    expect(
      find.byKey(const Key('signupBackToLogin')).hitTestable(),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const Key('signupBackToLogin')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('loginCityHeader')), findsOneWidget);
    expect(find.text('تسجيل الدخول'), findsWidgets);

    // Opening the sign-up again starts at the first step.
    final toggle = find.byKey(const Key('authModeToggle'));
    await tester.ensureVisible(toggle);
    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(find.text('الخطوة 1 من 2'), findsOneWidget);
  });

  testWidgets('a small phone has room for every step', (tester) async {
    await _openSignUp(tester, _Gateway(), driver: true);
    tester.view.physicalSize = const Size(960, 1704);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await fillSignupDetails(tester);
    await tapSignupNext(tester);
    expect(tester.takeException(), isNull);
    await tester.tap(find.byKey(const Key('commissionPlanOption:per_order')));
    await tester.pumpAndSettle();
    await tapSignupNext(tester);
    expect(find.text('الخطوة 3 من 3'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

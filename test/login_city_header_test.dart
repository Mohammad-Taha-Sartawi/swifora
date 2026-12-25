// The login screen in the owner's pick «ب1» (2026-12-22): the city and the
// road on top with the logo and the name, no welcome line, the roles and the
// fields on one card, and one support look in the day and at night.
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
import 'package:swifora/services/vehicle_papers.dart';
import 'package:swifora/widgets/brand/login_city_backdrop.dart';
import 'package:swifora/widgets/brand/swifora_brand.dart';

class _Stores extends StoreService {
  _Stores(this.enabled);
  final bool enabled;

  @override
  Future<bool> isEnabled() async => enabled;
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
  int loginCalls = 0;
  String? lastRole;

  @override
  Future<Map<String, dynamic>> login(
    String email,
    String password,
    String role,
  ) async {
    loginCalls += 1;
    lastRole = role;
    throw const AuthRequestException('stop', code: 'INVALID_CREDENTIALS');
  }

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
    String repCode = '',
    VehiclePapers? papers,
    void Function(double)? onProgress,
  }) => throw UnimplementedError();

  @override
  Future<Map<String, dynamic>> validateSession(String token) =>
      throw UnimplementedError();
}

Widget _app({
  ThemeMode mode = ThemeMode.light,
  Locale locale = const Locale('ar'),
  bool stores = true,
  _Gateway? gateway,
}) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(
      create: (_) => AuthBloc(
        authService: gateway ?? _Gateway(),
        sessionStorage: SessionStorage(vault: _Vault()),
        checkOnStart: false,
      ),
    ),
  ],
  child: MaterialApp(
    theme: AppTheme.light,
    darkTheme: AppTheme.dark,
    themeMode: mode,
    locale: locale,
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: LoginScreen(storeService: _Stores(stores)),
  ),
);

Future<void> _phone(WidgetTester tester, Size size) async {
  tester.view.physicalSize = size * 3;
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

Finder _inCard(Finder matching) => find.descendant(
  of: find.byKey(const Key('loginFormCard')),
  matching: matching,
);

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  for (final mode in [ThemeMode.light, ThemeMode.dark]) {
    testWidgets('city header, logo and name, no welcome line (${mode.name})', (
      tester,
    ) async {
      await _phone(tester, const Size(390, 844));
      await tester.pumpWidget(_app(mode: mode));
      await tester.pumpAndSettle();

      final header = find.byKey(const Key('loginCityHeader'));
      expect(header, findsOneWidget);
      for (final part in [
        find.byType(LoginCityBackdrop),
        find.byType(SwiforaMark),
        find.byType(SwiforaWordmark),
      ]) {
        expect(find.descendant(of: header, matching: part), findsOneWidget);
      }
      expect(find.text('سويفورا'), findsOneWidget);
      expect(find.text('SWIFORA'), findsOneWidget);
      expect(find.textContaining('أهلاً فيك'), findsNothing);
      // The teal ring around the navy logo only at night.
      expect(
        find.byKey(const Key('loginLogoRing')),
        mode == ThemeMode.dark ? findsOneWidget : findsNothing,
      );

      // The card rises over the city and holds the roles and the fields.
      expect(
        tester.getTopLeft(find.byKey(const Key('loginFormCard'))).dy,
        lessThan(tester.getBottomLeft(header).dy),
      );
      expect(_inCard(find.byKey(const Key('loginRoleStrip'))), findsOneWidget);
      expect(_inCard(find.byKey(const Key('emailField'))), findsOneWidget);
      expect(_inCard(find.byKey(const Key('passwordField'))), findsOneWidget);
      expect(
        _inCard(find.byKey(const Key('forgotPasswordButton'))),
        findsOneWidget,
      );
      // The account link, support and legal links stay under the card.
      expect(_inCard(find.byKey(const Key('authModeToggle'))), findsNothing);
      expect(
        tester.widget(find.byKey(const Key('loginSupportButton'))),
        isA<OutlinedButton>(),
      );
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('three roles in the strip; tapping one moves the check', (
    tester,
  ) async {
    await _phone(tester, const Size(390, 844));
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();

    final strip = find.byKey(const Key('loginRoleStrip'));
    for (final role in ['زبون', 'سائق', 'متجر']) {
      expect(
        find.descendant(of: strip, matching: find.text(role)),
        findsOneWidget,
      );
    }
    expect(find.byIcon(Icons.check_circle), findsOneWidget);
    final checkBefore = tester.getCenter(find.byIcon(Icons.check_circle));

    await tester.tap(find.text('سائق'));
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.check_circle), findsOneWidget);
    expect(
      tester.getCenter(find.byIcon(Icons.check_circle)).dx,
      isNot(checkBefore.dx),
    );
  });

  testWidgets('signing in still sends the chosen role', (tester) async {
    await _phone(tester, const Size(390, 844));
    final gateway = _Gateway();
    await tester.pumpWidget(_app(gateway: gateway));
    await tester.pumpAndSettle();

    await tester.tap(find.text('سائق'));
    await tester.enterText(find.byKey(const Key('emailField')), 'a@b.co');
    await tester.enterText(find.byKey(const Key('passwordField')), 'Secret1!');
    await tester.ensureVisible(find.text('تسجيل الدخول'));
    await tester.tap(find.text('تسجيل الدخول'));
    await tester.pumpAndSettle();
    expect(gateway.loginCalls, 1);
    expect(gateway.lastRole, 'provider');
  });

  for (final locale in [const Locale('ar'), const Locale('en')]) {
    testWidgets(
      'small phone (${locale.languageCode}): no overflow, links reachable',
      (tester) async {
        await _phone(tester, const Size(320, 568));
        await tester.pumpWidget(_app(locale: locale, mode: ThemeMode.dark));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);

        for (final key in [
          'loginSupportButton',
          'loginPrivacyPolicy',
          'loginTermsOfUse',
        ]) {
          await tester.ensureVisible(find.byKey(Key(key)));
          await tester.pumpAndSettle();
          expect(find.byKey(Key(key)).hitTestable(), findsOneWidget);
        }
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('the language switch changes the screen to English', (
    tester,
  ) async {
    await _phone(tester, const Size(390, 844));
    await tester.pumpWidget(_app());
    await tester.pumpAndSettle();

    await tester.tap(find.text('EN'));
    await tester.pumpAndSettle();
    final app = BlocProvider.of<AppBloc>(
      tester.element(find.byType(LoginScreen)),
    );
    expect(app.state.locale.languageCode, 'en');
    expect(tester.takeException(), isNull);
  });
}

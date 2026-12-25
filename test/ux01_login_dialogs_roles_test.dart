// UX-01 remediation tests: login legal/reject dialogs and role selection.
//
// UX01-003/004 (localization): dialog titles and ordinary UI strings must
// follow the app locale; the legal bodies stay Arabic-only per the verified
// product-content policy and keep explicit RTL direction. The rejection
// dialog is ordinary UI and must be fully localized and direction-aware.
//
// UX01-004 (role selection): the selected role card must present a non-color
// indicator (check icon) in addition to its Semantics.selected state.
//
// The area dropdown loads governorates from GET /api/locations/governorates.
// Tests serve that endpoint through the MobileApiClient.testAdapter seam,
// built from the backend's own Palestine data file
// (swifora_backend/src/data/palestine-locations.json), so the fixture
// is the same data the server seeds into MongoDB.

import 'dart:convert';
import 'dart:io';
import 'dart:ui' show Tristate;

import 'package:flutter/material.dart';
import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/services/vehicle_papers.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';

class _TestVault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;

  @override
  Future<void> write(String key, String value) async {}

  @override
  Future<void> delete(String key) async {}
}

class _StubGateway implements AuthGateway {
  static String? lastArea;
  static String? lastGovernorate;

  @override
  Future<Map<String, dynamic>> login(
    String email,
    String password,
    String role,
  ) {
    throw UnimplementedError();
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
  }) {
    lastArea = area;
    lastGovernorate = governorate;
    throw UnimplementedError();
  }

  @override
  Future<Map<String, dynamic>> validateSession(String token) {
    throw UnimplementedError();
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  // Serve GET /api/locations/governorates from the backend data file.
  final locationData =
      jsonDecode(
            File(
              'swifora_backend/src/data/palestine-locations.json',
            ).readAsStringSync(),
          )
          as Map<String, dynamic>;
  final governoratesPayload = [
    for (final g
        in (locationData['governorates'] as List).cast<Map<String, dynamic>>())
      {
        'name': g['name'],
        'native': g['native'],
        'cities': [
          for (final c in (g['cities'] as List).cast<Map<String, dynamic>>())
            {'name': c['name'], 'native': c['native']},
        ],
      },
  ];

  late _LocationsAdapter locationsAdapter;

  setUpAll(() {
    ApiConfig.initForTesting('http://127.0.0.1:1');
    locationsAdapter = _LocationsAdapter(governoratesPayload);
    MobileApiClient.testAdapter = locationsAdapter;
  });

  tearDownAll(() {
    MobileApiClient.testAdapter = null;
  });

  setUp(() {
    LocationCatalog.clearCache();
    locationsAdapter.failuresLeft = 0;
  });

  Future<void> waitForGovernorateOptions(WidgetTester tester) async {
    // _loadAreas fetches the catalog asynchronously; let the request settle
    // before pumping the UI.
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    final field = find.byKey(const Key('governorateDropdown'));
    for (var attempt = 0; attempt < 40; attempt++) {
      await tester.pump(const Duration(milliseconds: 50));
      if (field.evaluate().isEmpty) {
        continue;
      }
      final button = find.descendant(
        of: field,
        matching: find.byType(DropdownButton<String>),
      );
      if (button.evaluate().isEmpty) {
        continue;
      }
      final items = tester.widget<DropdownButton<String>>(button).items;
      if (items != null && items.isNotEmpty) {
        return;
      }
    }
    fail('The governorate list did not load from the location API fixture.');
  }

  Widget loginHarness({required Locale locale}) {
    return MultiBlocProvider(
      providers: [
        BlocProvider(create: (_) => AppBloc()),
        BlocProvider(
          create: (_) => AuthBloc(
            authService: _StubGateway(),
            sessionStorage: SessionStorage(vault: _TestVault()),
            checkOnStart: false,
          ),
        ),
      ],
      child: MaterialApp(
        theme: AppTheme.light,
        darkTheme: AppTheme.dark,
        locale: locale,
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        home: const LoginScreen(),
      ),
    );
  }

  /// Switches to registration mode, fills the customer form (with area) and
  /// submits, leaving the Terms of Service dialog open.
  Future<void> openTermsDialog(
    WidgetTester tester,
    bool isAr, {
    String governorate = 'Jerusalem (Quds)',
    String city = 'القدس',
  }) async {
    // Switch to the registration form.
    final signupToggle = find.textContaining(
      isAr ? 'إنشاء حساب' : 'Sign Up',
      findRichText: true,
    );
    await tester.ensureVisible(signupToggle);
    await tester.pumpAndSettle(const Duration(milliseconds: 80));
    await tester.tap(signupToggle);
    await tester.pumpAndSettle(const Duration(milliseconds: 150));
    await waitForGovernorateOptions(tester);

    // The governorate and the city side by side, on one line.
    expect(find.byKey(const Key('governorateCityRow')), findsOneWidget);
    expect(
      tester.getTopLeft(find.byKey(const Key('governorateDropdown'))).dy,
      tester.getTopLeft(find.byType(AreaPickerField)).dy,
    );

    // Registration fields: name(0), phone(1), area dropdown, email(2),
    // password(3), confirm(4) in customer mode.
    await tester.enterText(find.byType(TextFormField).at(0), 'Test Person');
    await tester.enterText(find.byType(TextFormField).at(1), '0501234567');

    // Selecting a location: opening the dropdown menu route is not possible
    // in the automated widget-test environment (the pointer route it pushes is
    // never built by the test view, independent of tap location). We invoke the
    // public onChanged callbacks to drive the same state update a real
    // selection performs, then mirror the values into the FormField states so
    // validation passes on submit.
    final governorateDropdown = tester.widget<DropdownButtonFormField<String>>(
      find.byKey(const Key('governorateDropdown')),
    );
    governorateDropdown.onChanged!(governorate);
    await tester.pumpAndSettle(const Duration(milliseconds: 100));

    final cityDropdown = tester.widget<AreaPickerField>(
      find.byType(AreaPickerField),
    );
    cityDropdown.onChanged!(city);
    await tester.pumpAndSettle(const Duration(milliseconds: 100));

    tester
        .state<FormFieldState<String>>(
          find.byKey(const Key('governorateDropdown')),
        )
        .didChange(governorate);
    tester
        .state<FormFieldState<String>>(find.byType(AreaPickerField))
        .didChange(city);
    await tester.pumpAndSettle(const Duration(milliseconds: 200));

    // The second step: the sign-in details (sign-up in steps, 2026-12-22).
    await tester.ensureVisible(find.byKey(const Key('signupNext')));
    await tester.tap(find.byKey(const Key('signupNext')));
    await tester.pumpAndSettle(const Duration(milliseconds: 150));
    await tester.enterText(
      find.byKey(const Key('emailField')),
      'ann@example.com',
    );
    await tester.enterText(
      find.byKey(const Key('passwordField')),
      'Password123!abc',
    );
    await tester.enterText(
      find.byKey(const Key('confirmPasswordField')),
      'Password123!abc',
    );
    await tester.pump(const Duration(milliseconds: 30));

    await tester.ensureVisible(find.byType(ElevatedButton));
    await tester.tap(find.byType(ElevatedButton));
    await tester.pumpAndSettle(const Duration(milliseconds: 100));
  }

  group('UX01-003/004 legal and reject dialog localization', () {
    testWidgets(
      'English: localized titles/actions, Arabic-only legal body, western UI',
      (tester) async {
        await tester.pumpWidget(loginHarness(locale: const Locale('en')));
        await tester.pump(const Duration(milliseconds: 100));

        await openTermsDialog(tester, false);
        expect(tester.takeException(), isNull);

        // Dialog title is localized; body stays Arabic-only, explicitly RTL.
        expect(find.text('Terms of Service'), findsOneWidget);
        final legalBody = tester.widget<Text>(
          find.textContaining('المادة 1: المقدمة والموافقة').first,
        );
        expect(legalBody.textDirection, TextDirection.rtl);

        // Ordinary action labels were already localized.
        expect(find.text('Decline'), findsOneWidget);
        expect(find.text('Agree'), findsOneWidget);

        // Declining opens the reject dialog: fully localized, English UI.
        await tester.tap(find.text('Decline'));
        await tester.pumpAndSettle(const Duration(milliseconds: 150));

        expect(find.text('Agreement Required'), findsOneWidget);
        final rejectBodyContext = tester.element(
          find.textContaining('Agreeing to the Terms of Service'),
        );
        expect(Directionality.of(rejectBodyContext), TextDirection.ltr);
        expect(find.text('OK'), findsOneWidget);
      },
    );

    testWidgets('Arabic: Arabic titles and actions, RTL directions preserved', (
      tester,
    ) async {
      await tester.pumpWidget(loginHarness(locale: const Locale('ar')));
      await tester.pump(const Duration(milliseconds: 100));

      await openTermsDialog(tester, true);
      expect(tester.takeException(), isNull);

      expect(find.text('شروط الخدمة'), findsOneWidget);
      final legalBody = tester.widget<Text>(
        find.textContaining('المادة 1: المقدمة والموافقة').first,
      );
      expect(legalBody.textDirection, TextDirection.rtl);

      expect(find.text('أرفض'), findsOneWidget);
      expect(find.text('أوافق'), findsOneWidget);

      // Agreeing continues to the privacy dialog (localized title). The
      // login screen also links to the policy, so look inside the dialog.
      await tester.tap(find.text('أوافق'));
      await tester.pumpAndSettle(const Duration(milliseconds: 150));
      expect(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.text('سياسة الخصوصية'),
        ),
        findsOneWidget,
      );

      // Declining the privacy policy opens the Arabic reject dialog.
      await tester.tap(find.text('أرفض'));
      await tester.pumpAndSettle(const Duration(milliseconds: 150));
      expect(find.text('الشروط مطلوبة'), findsOneWidget);
      final rejectBodyContext = tester.element(
        find.textContaining('الموافقة على شروط الخدمة'),
      );
      expect(Directionality.of(rejectBodyContext), TextDirection.rtl);
      expect(find.text('حسناً'), findsOneWidget);
    });
  });

  group('UX01-004 role selection indicator', () {
    testWidgets(
      'selected and unselected roles: check icon + selected semantics (EN)',
      (tester) async {
        await tester.pumpWidget(loginHarness(locale: const Locale('en')));
        await tester.pump(const Duration(milliseconds: 100));

        // Customer starts selected; exactly one non-color indicator exists.
        expect(find.byIcon(Icons.check_circle), findsOneWidget);

        final customer = find.bySemanticsLabel(
          RegExp(r'^Customer\. Need delivery$'),
        );
        final customerNode = tester.getSemantics(customer).getSemanticsData();
        expect(customerNode.flagsCollection.isSelected, Tristate.isTrue);

        final provider = find.bySemanticsLabel(
          RegExp(r'^Provider\. Offer delivery$'),
        );
        final providerNode = tester.getSemantics(provider).getSemanticsData();
        expect(providerNode.flagsCollection.isSelected, isNot(Tristate.isTrue));

        // Selecting the provider moves the check indicator.
        await tester.tap(find.text('Provider'));
        await tester.pump(const Duration(milliseconds: 100));

        expect(find.byIcon(Icons.check_circle), findsOneWidget);
        final providerAfter = tester.getSemantics(provider).getSemanticsData();
        expect(providerAfter.flagsCollection.isSelected, Tristate.isTrue);
        final customerAfter = tester.getSemantics(customer).getSemanticsData();
        expect(
          customerAfter.flagsCollection.isSelected,
          isNot(Tristate.isTrue),
        );
      },
    );

    testWidgets(
      'selected/unselected rendering is exception-free in Arabic RTL',
      (tester) async {
        await tester.pumpWidget(loginHarness(locale: const Locale('ar')));
        await tester.pump(const Duration(milliseconds: 100));
        expect(find.byIcon(Icons.check_circle), findsOneWidget);
        expect(tester.takeException(), isNull);

        await tester.tap(find.text('سائق'));
        await tester.pump(const Duration(milliseconds: 100));
        expect(find.byIcon(Icons.check_circle), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  });

  group('registration governorate and city selector', () {
    Future<void> openRegistration(WidgetTester tester) async {
      await tester.pumpWidget(loginHarness(locale: const Locale('en')));
      await tester.pump(const Duration(milliseconds: 100));

      final signupToggle = find.textContaining('Sign Up', findRichText: true);
      await tester.ensureVisible(signupToggle);
      await tester.pumpAndSettle(const Duration(milliseconds: 80));
      await tester.tap(signupToggle);
      await tester.pumpAndSettle(const Duration(milliseconds: 150));
      await waitForGovernorateOptions(tester);
    }

    AreaPickerField cityDropdown(WidgetTester tester) {
      return tester.widget<AreaPickerField>(find.byType(AreaPickerField));
    }

    DropdownButtonFormField<String> governorateDropdown(WidgetTester tester) {
      return tester.widget<DropdownButtonFormField<String>>(
        find.byKey(const Key('governorateDropdown')),
      );
    }

    testWidgets(
      'an unreachable server shows an error with retry, not frozen fields',
      (tester) async {
        locationsAdapter.failuresLeft = 2; // startup load + sign-up retry
        await tester.pumpWidget(loginHarness(locale: const Locale('en')));
        await tester.pump(const Duration(milliseconds: 100));

        final signupToggle = find.textContaining('Sign Up', findRichText: true);
        await tester.ensureVisible(signupToggle);
        await tester.pumpAndSettle(const Duration(milliseconds: 80));
        await tester.tap(signupToggle);
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 20)),
        );
        await tester.pumpAndSettle(const Duration(milliseconds: 100));

        expect(find.byKey(const Key('governorateLoadFailed')), findsOneWidget);
        expect(
          find.text(
            'Could not load the governorates. Check the connection '
            'to the server and try again.',
          ),
          findsOneWidget,
        );

        final retry = find.byKey(const Key('governorateRetry'));
        await tester.ensureVisible(retry);
        await tester.tap(retry);
        await waitForGovernorateOptions(tester);
        await tester.pumpAndSettle(const Duration(milliseconds: 100));

        expect(find.byKey(const Key('governorateLoadFailed')), findsNothing);
        expect(find.byKey(const Key('governorateLoading')), findsNothing);
        expect(governorateDropdown(tester).onChanged, isNotNull);
      },
    );

    testWidgets('cities are limited to the selected governorate', (
      tester,
    ) async {
      await openRegistration(tester);

      // No governorate selected yet: the city list stays disabled and empty.
      expect(cityDropdown(tester).onChanged, isNull);
      expect(cityDropdown(tester).choices, isEmpty);

      governorateDropdown(tester).onChanged!('Ramallah');
      await tester.pumpAndSettle(const Duration(milliseconds: 100));

      final values = cityDropdown(
        tester,
      ).choices.map((item) => item.value).toList();

      // 97 Ramallah places (the full UN list) + the "from Ramallah itself" option.
      expect(values, hasLength(98));
      expect(values.first, 'رام الله والبيرة');
      expect(values, containsAll(<String>['Al-Bireh', 'Bir Zeit', 'Beitunia']));
      expect(values, isNot(contains('ad-Dhahiriya'))); // Hebron
      expect(values, isNot(contains('Gaza City'))); // Gaza

      final itselfItem = cityDropdown(tester).choices.first;
      expect(itselfItem.label, 'من رام الله نفسها');
    });

    testWidgets('changing the governorate clears the previous city', (
      tester,
    ) async {
      await openRegistration(tester);

      governorateDropdown(tester).onChanged!('Ramallah');
      await tester.pumpAndSettle(const Duration(milliseconds: 100));
      tester
          .state<FormFieldState<String>>(find.byType(AreaPickerField))
          .didChange('Al-Bireh');
      await tester.pumpAndSettle(const Duration(milliseconds: 100));
      expect(
        tester
            .state<FormFieldState<String>>(find.byType(AreaPickerField))
            .value,
        'Al-Bireh',
      );

      governorateDropdown(tester).onChanged!('Hebron');
      await tester.pumpAndSettle(const Duration(milliseconds: 100));

      expect(
        tester
            .state<FormFieldState<String>>(find.byType(AreaPickerField))
            .value,
        isNull,
      );
      final values = cityDropdown(
        tester,
      ).choices.map((item) => item.value).toList();
      expect(values, contains('ad-Dhahiriya'));
      expect(values, isNot(contains('Al-Bireh')));
    });

    testWidgets('submits the selected governorate and village to the gateway', (
      tester,
    ) async {
      _StubGateway.lastArea = null;
      _StubGateway.lastGovernorate = null;

      await tester.pumpWidget(loginHarness(locale: const Locale('en')));
      await tester.pump(const Duration(milliseconds: 100));

      await openTermsDialog(
        tester,
        false,
        governorate: 'Ramallah',
        city: 'Al-Bireh',
      );

      expect(find.text('Terms of Service'), findsOneWidget);
      await tester.tap(find.text('Agree'));
      await tester.pumpAndSettle(const Duration(milliseconds: 150));
      expect(find.text('Privacy Policy'), findsOneWidget);

      await tester.tap(find.text('Agree'));
      await tester.pumpAndSettle(const Duration(milliseconds: 150));

      expect(_StubGateway.lastArea, 'Al-Bireh');
      expect(_StubGateway.lastGovernorate, 'رام الله والبيرة');
    });
  });

  group('provider registration without documents', () {
    testWidgets('provider signup contains no license upload control', (
      tester,
    ) async {
      await tester.pumpWidget(loginHarness(locale: const Locale('en')));
      await tester.pump(const Duration(milliseconds: 100));

      await tester.tap(find.text('Provider'));
      await tester.pump(const Duration(milliseconds: 100));

      final signupToggle = find.textContaining('Sign Up', findRichText: true);
      await tester.ensureVisible(signupToggle);
      await tester.tap(signupToggle);
      await tester.pumpAndSettle(const Duration(milliseconds: 150));

      expect(find.byKey(const Key('providerNoLicenseOption')), findsNothing);
      expect(
        find.byKey(const Key('driverLicenseDocumentPicker')),
        findsNothing,
      );
      // Every driver gets every kind of order: no service type to pick.
      expect(find.text('Service Type'), findsNothing);
    });
  });
}

/// Serves the location catalog endpoint; any other path returns an empty map.
class _LocationsAdapter implements HttpClientAdapter {
  _LocationsAdapter(this.governorates);

  final List<Map<String, dynamic>> governorates;

  /// Catalog requests to fail (server unreachable) before answering.
  int failuresLeft = 0;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    if (options.uri.path.endsWith('/locations/governorates') &&
        failuresLeft > 0) {
      failuresLeft -= 1;
      throw DioException.connectionError(
        requestOptions: options,
        reason: 'server unreachable',
      );
    }
    final body = options.uri.path.endsWith('/locations/governorates')
        ? governorates
        : <String, dynamic>{};
    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

// «معك كود مندوب؟» in the sign-up (the owner, 2026-12-25): drivers by email,
// Google and Apple, and stores; never customers. An answer at once, a wrong
// code can be cleared and the sign-up goes on, no internet and an older
// server hold nothing up, and the code stays through the steps.
import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/app/app_event.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/screens/google_complete_profile_screen.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/screens/store_register_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/apple_sign_in_service.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/error_text.dart';
import 'package:swifora/services/google_sign_in_service.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/papers_draft.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';

import 'papers_test_kit.dart';
import 'rep_code_test_kit.dart';
import 'signup_steps_helper.dart';

class _Vault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) async {}
}

/// The store's sign-up, kept or refused.
class _Stores extends StoreService {
  final sent = <StoreRegistration>[];
  StoreRequestException? refusal;

  @override
  Future<bool> isEnabled() async => false;

  @override
  Future<List<StoreSection>> sections() async => const [];

  @override
  Future<String> register(StoreRegistration store) async {
    sent.add(store);
    if (refusal case final refusal?) throw refusal;
    return 'وصل طلبك';
  }
}

void main() {
  late RepServer server;

  setUp(() {
    ApiConfig.initForTesting('http://127.0.0.1:1');
    SharedPreferences.setMockInitialValues({});
    ErrorText.languageCode = 'ar';
    LocationCatalog.clearCache();
    MobileApiClient.testAdapter = server = RepServer();
    server.replies['/auth/register'] = (
      200,
      {'pending': true, 'message': 'وصل طلبك'},
    );
  });
  tearDown(() {
    MobileApiClient.testAdapter = null;
    GoogleSignInService.availableOverride = null;
    GoogleSignInService.idTokenOverride = null;
    AppleSignInService.availableOverride = null;
    AppleSignInService.credentialOverride = null;
  });

  Future<void> show(
    WidgetTester tester,
    Widget home, {
    Size size = const Size(390, 844),
    double scale = 1,
    Locale locale = const Locale('ar'),
    ThemeMode mode = ThemeMode.light,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    final dio = Dio(BaseOptions(baseUrl: ApiConfig.apiUrl))
      ..httpClientAdapter = server;
    await tester.pumpWidget(
      MultiBlocProvider(
        key: UniqueKey(),
        providers: [
          BlocProvider(create: (_) => AppBloc()..add(SetLocale(locale))),
          BlocProvider(
            create: (_) => AuthBloc(
              authService: AuthService(dio: dio),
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
          home: home,
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Widget login() => LoginScreen(storeService: _Stores(), camera: FakeCamera());

  Future<void> openSignUp(
    WidgetTester tester, {
    bool driver = true,
    Size size = const Size(390, 844),
    double scale = 1,
    Locale locale = const Locale('ar'),
    ThemeMode mode = ThemeMode.light,
  }) async {
    await show(
      tester,
      login(),
      size: size,
      scale: scale,
      locale: locale,
      mode: mode,
    );
    if (driver) {
      final role = find.text(locale.languageCode == 'ar' ? 'سائق' : 'Provider');
      await tester.ensureVisible(role);
      await tester.tap(role);
      await tester.pumpAndSettle();
    }
    await tapKey(tester, 'authModeToggle');
  }

  /// As a pick from the list does (its menu does not open in these tests).
  Future<void> chooseGovernorate(
    WidgetTester tester,
    String field,
    String name,
    String city,
  ) async {
    tester
        .state<FormFieldState<String>>(find.byKey(Key(field)))
        .didChange(name);
    await tester.pumpAndSettle();
    tester
        .state<FormFieldState<String>>(find.byType(AreaPickerField))
        .didChange(city);
    await tester.pumpAndSettle();
  }

  Future<void> toTheAccount(WidgetTester tester) async {
    await tapSignupNext(tester);
    await chooseVehicle(tester, 'ebike');
    await tapSignupNext(tester);
    await takePaper(tester, 'identityFront');
    await takePaper(tester, 'identityBack');
    await tapSignupNext(tester);
    await tapKey(tester, 'commissionPlanOption:per_order');
    await tapSignupNext(tester);
    await tester.enterText(find.byKey(const Key('emailField')), 'd@b.co');
    for (final field in ['passwordField', 'confirmPasswordField']) {
      await tester.enterText(find.byKey(Key(field)), 'Password123!abc');
    }
  }

  Future<void> create(WidgetTester tester, {bool agrees = true}) async {
    final button = find.widgetWithText(ElevatedButton, 'إنشاء حساب');
    await tester.ensureVisible(button);
    await tester.pumpAndSettle();
    await tester.tap(button);
    await tester.pumpAndSettle();
    if (!agrees) return;
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.text('أوافق'));
      await tester.pumpAndSettle();
    }
  }

  List<Map<String, dynamic>> sent(String path) => [
    for (final (at, body) in server.calls)
      if (at.endsWith(path)) body,
  ];

  testWidgets('a driver pastes it, it is right, and it goes with the sign-up', (
    tester,
  ) async {
    await openSignUp(tester);
    await fillSignupDetails(tester);
    expect(find.text('ما معك كود؟ اتركها فاضية وكمّل عادي.'), findsOneWidget);
    // Both presses of a quick double press.
    setClipboard(tester, 'كودك: $goodCode');
    final paste = find.byKey(const Key('repCodePaste'));
    await tester.ensureVisible(paste);
    await tester.pumpAndSettle();
    await tester.tap(paste);
    await tester.tap(paste);
    await tester.pumpAndSettle();
    expect(codeIn(tester), goodCode);
    expect(answerOf('right'), findsOneWidget);
    expect(
      find.text('تمام، الكود صحيح لمحافظة رام الله والبيرة'),
      findsOneWidget,
    );
    expect(server.asked, hasLength(1));

    // Forward and back keep it, without asking again.
    await tapSignupNext(tester);
    await tapKey(tester, 'signupPrevious');
    expect(codeIn(tester), goodCode);
    expect(answerOf('right'), findsOneWidget);
    expect(server.asked, hasLength(1));

    await toTheAccount(tester);
    await create(tester);
    expect(sent('/auth/register').single['repCode'], 'K7QXM4RT9WHDP3VC');
    expect(find.byKey(const Key('pendingApprovalDialog')), findsOneWidget);
  });

  testWidgets('without a code the sign-up is as it was', (tester) async {
    await openSignUp(tester);
    await fillSignupDetails(tester);
    await toTheAccount(tester);
    await create(tester);
    expect(sent('/auth/register').single.containsKey('repCode'), isFalse);
    expect(server.asked, isEmpty);
  });

  testWidgets('never for a customer, not even one typed as a driver', (
    tester,
  ) async {
    await openSignUp(tester);
    await fillSignupDetails(tester);
    await pasteCode(tester, nablusCode);
    expect(answerOf('wrong'), findsOneWidget);
    await tester.ensureVisible(find.text('زبون'));
    await tester.tap(find.text('زبون'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('repCode')), findsNothing);
    await tapSignupNext(tester);
    await tester.enterText(find.byKey(const Key('emailField')), 'c@b.co');
    for (final field in ['passwordField', 'confirmPasswordField']) {
      await tester.enterText(find.byKey(Key(field)), 'Password123!abc');
    }
    await create(tester);
    expect(sent('/auth/register').single.containsKey('repCode'), isFalse);
  });

  testWidgets('a code of another governorate: said, cleared, and he goes on', (
    tester,
  ) async {
    await openSignUp(tester);
    await fillSignupDetails(tester);
    await pasteCode(tester, nablusCode);
    expect(find.text('هالكود لمحافظة نابلس. امسحه وكمّل بدونه.'), findsOne);
    await tapSignupNext(tester);
    expect(find.text('الخطوة 1 من 5'), findsOneWidget);
    expect(
      find.text('كود المندوب: هالكود لمحافظة نابلس. امسحه وكمّل بدونه.'),
      findsOneWidget,
    );
    await tester.pumpAndSettle(const Duration(seconds: 11));
    await tapKey(tester, 'repCodeAction');
    expect(codeIn(tester), '');
    expect(answerOf('wrong'), findsNothing);
    await tapSignupNext(tester);
    expect(find.text('الخطوة 2 من 5'), findsOneWidget);
  });

  testWidgets('changing the governorate asks about it again', (tester) async {
    await openSignUp(tester);
    await pasteCode(tester, nablusCode);
    // Before a governorate is chosen nothing can be said.
    expect(answerOf('needsPlace'), findsOneWidget);
    expect(server.asked, isEmpty);
    await waitForGovernorates(tester);
    await chooseGovernorate(tester, 'governorateDropdown', 'Nablus', 'Huwara');
    expect(answerOf('right'), findsOneWidget);
    await chooseGovernorate(
      tester,
      'governorateDropdown',
      'Ramallah',
      'Birzeit',
    );
    expect(answerOf('wrong'), findsOneWidget);
    await chooseGovernorate(tester, 'governorateDropdown', 'Nablus', 'Beita');
    expect(answerOf('right'), findsOneWidget);
    expect(server.asked.map((body) => body['governorate']), [
      'نابلس',
      'رام الله والبيرة',
      'نابلس',
    ]);
  });

  testWidgets('a code that is not whole, and a wrong one', (tester) async {
    await openSignUp(tester);
    await fillSignupDetails(tester);
    final input = find.byKey(const Key('repCodeInput'));
    await tester.enterText(input, 'k7qxm4rt9w');
    await tester.pumpAndSettle();
    expect(codeIn(tester), 'K7QX-M4RT-9W');
    // Nothing is said while he is still typing.
    expect(answerOf('partial'), findsNothing);
    await tapSignupNext(tester);
    expect(find.text('الخطوة 1 من 5'), findsOneWidget);
    expect(answerOf('partial'), findsOneWidget);
    await tester.pumpAndSettle(const Duration(seconds: 11));
    await tester.enterText(input, 'AAAA-BBBB-CCCC-DDDD');
    await tester.pumpAndSettle();
    expect(answerOf('wrong'), findsOneWidget);
    expect(find.textContaining('كود المندوب مش صحيح'), findsOneWidget);
    await tester.enterText(input, goodCode);
    await tester.pumpAndSettle();
    expect(answerOf('right'), findsOneWidget);
  });

  testWidgets('nothing copied: said, and what is typed stays', (tester) async {
    await openSignUp(tester);
    await tester.enterText(find.byKey(const Key('repCodeInput')), 'K7QX');
    for (final copied in [null, 'مرحبا', 'K7QX-M4RT']) {
      await pasteCode(tester, copied);
      expect(find.textContaining('ما لقينا كود منسوخ'), findsOneWidget);
      expect(codeIn(tester), 'K7QX');
      await tester.pumpAndSettle(const Duration(seconds: 11));
    }
  });

  for (final (mood, state) in [
    (RepServerMood.offline, 'unknown'),
    (RepServerMood.tooMany, 'unknown'),
    (RepServerMood.older, 'unsupported'),
  ]) {
    testWidgets('${mood.name}: the sign-up goes on', (tester) async {
      server.mood = mood;
      await openSignUp(tester);
      await fillSignupDetails(tester);
      await pasteCode(tester, goodCode);
      expect(answerOf(state), findsOneWidget);
      await toTheAccount(tester);
      await create(tester);
      expect(sent('/auth/register').single['repCode'], isNotEmpty);
      expect(find.byKey(const Key('pendingApprovalDialog')), findsOneWidget);
    });
  }

  testWidgets('the internet is back: «إعادة المحاولة»', (tester) async {
    server.mood = RepServerMood.offline;
    await openSignUp(tester);
    await fillSignupDetails(tester);
    await pasteCode(tester, goodCode);
    server.mood = RepServerMood.answers;
    await tapKey(tester, 'repCodeAction');
    expect(answerOf('right'), findsOneWidget);
  });

  testWidgets('the answer comes after he went on: back to it before sending', (
    tester,
  ) async {
    await openSignUp(tester);
    await fillSignupDetails(tester);
    final hold = server.hold = Completer();
    setClipboard(tester, nablusCode);
    final paste = find.byKey(const Key('repCodePaste'));
    await tester.ensureVisible(paste);
    await tester.tap(paste);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(answerOf('checking'), findsOneWidget);
    // He is not kept waiting.
    final next = find.byKey(const Key('signupNext'));
    await tester.ensureVisible(next);
    await tester.tap(next);
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('الخطوة 2 من 5'), findsOneWidget);
    hold.complete();
    await tester.pumpAndSettle();
    await chooseVehicle(tester, 'ebike');
    await tapSignupNext(tester);
    await takePaper(tester, 'identityFront');
    await takePaper(tester, 'identityBack');
    await tapSignupNext(tester);
    await tapKey(tester, 'commissionPlanOption:per_order');
    await tapSignupNext(tester);
    await tester.enterText(find.byKey(const Key('emailField')), 'd@b.co');
    for (final field in ['passwordField', 'confirmPasswordField']) {
      await tester.enterText(find.byKey(Key(field)), 'Password123!abc');
    }
    await create(tester, agrees: false);
    expect(sent('/auth/register'), isEmpty);
    expect(find.text('الخطوة 1 من 5'), findsOneWidget);
    expect(answerOf('wrong').hitTestable(), findsOneWidget);
    await tester.pumpAndSettle(const Duration(seconds: 11));
  });

  testWidgets('refused by the sign-up itself: back to it, then without it', (
    tester,
  ) async {
    await openSignUp(tester);
    await fillSignupDetails(tester);
    await pasteCode(tester, goodCode);
    await toTheAccount(tester);
    // The rep was stopped meanwhile.
    server.replies['/auth/register'] = (
      400,
      {
        'error': 'هالكود لمحافظة جنين. امسحه وكمّل بدونه.',
        'code': 'REP_CODE_OTHER_GOVERNORATE',
        'governorate': 'جنين',
      },
    );
    await create(tester);
    expect(find.text('الخطوة 1 من 5'), findsOneWidget);
    expect(answerOf('wrong').hitTestable(), findsOneWidget);
    expect(underCode('هالكود لمحافظة جنين'), findsOneWidget);
    await tester.pumpAndSettle(const Duration(seconds: 11));
    await tapKey(tester, 'repCodeAction');
    server.replies['/auth/register'] = (200, {'pending': true, 'message': 'x'});
    for (var i = 0; i < 4; i++) {
      await tapSignupNext(tester);
    }
    expect(find.text('d@b.co'), findsOneWidget);
    await create(tester);
    expect(sent('/auth/register').last.containsKey('repCode'), isFalse);
    expect(find.byKey(const Key('pendingApprovalDialog')), findsOneWidget);
  });

  Map<String, Object> note(Object also) => {
    'driver_papers_draft': jsonEncode({
      'scope': PapersDraft.signup,
      'at': DateTime.now().millisecondsSinceEpoch,
      'vehicleType': 'ebike',
      'way': 'identity',
      'taking': 'identityBack',
      'paths': {'identityFront': '/pictures/1.png'},
      'also': also,
    }),
  };

  testWidgets('Android closed the app behind the camera: the code is there', (
    tester,
  ) async {
    await openSignUp(tester);
    await fillSignupDetails(tester);
    await pasteCode(tester, goodCode);
    await tapSignupNext(tester);
    await chooseVehicle(tester, 'ebike');
    await tapSignupNext(tester);
    // What he left on the phone, as it is while the camera is open.
    await takePaper(tester, 'identityFront');
    final kept = jsonDecode(
      (await SharedPreferences.getInstance()).getString('driver_papers_draft')!,
    );
    expect(kept['also']['repCode'], 'K7QXM4RT9WHDP3VC');

    SharedPreferences.setMockInitialValues(note(kept['also'] as Object));
    server.asked.clear();
    await show(tester, login());
    expect(find.text('الخطوة 3 من 5'), findsOneWidget);
    await tapKey(tester, 'signupPrevious');
    await tapKey(tester, 'signupPrevious');
    await waitForGovernorates(tester);
    await tester.pumpAndSettle();
    expect(codeIn(tester), goodCode);
    expect(answerOf('right'), findsOneWidget);
  });

  testWidgets('a note of the version before has no code in it', (tester) async {
    SharedPreferences.setMockInitialValues(
      note({
        'name': 'سامر المثال',
        'phone': '0599123456',
        'governorate': 'Ramallah',
        'area': 'Al-Bireh',
        'plan': 'per_order',
      }),
    );
    await show(tester, login());
    expect(find.text('الخطوة 3 من 5'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  for (final provider in ['google', 'apple']) {
    testWidgets('with $provider: the code typed before goes with him', (
      tester,
    ) async {
      const newPerson = {
        'needsProfile': true,
        'registrationToken': 'reg-token',
        'profile': {'fullName': 'سامر المثال', 'email': 'd@example.test'},
      };
      final button = provider == 'google'
          ? 'googleSignInButton'
          : 'appleSignInButton';
      if (provider == 'google') {
        GoogleSignInService.availableOverride = true;
        GoogleSignInService.idTokenOverride = () async => 'id-token';
      } else {
        AppleSignInService.availableOverride = true;
        AppleSignInService.credentialOverride = () async =>
            const AppleCredential(
              identityToken: 'token',
              rawNonce: 'nonce',
              fullName: '',
            );
      }
      server.replies['/auth/$provider'] = (200, newPerson);
      server.replies['/auth/$provider/complete'] = (
        400,
        {
          'error': 'هالكود لمحافظة نابلس.',
          'code': 'REP_CODE_OTHER_GOVERNORATE',
          'governorate': 'نابلس',
        },
      );
      await openSignUp(tester);
      await fillSignupDetails(tester);
      await pasteCode(tester, goodCode);
      expect(answerOf('right'), findsOneWidget);
      await tapKey(tester, button);
      expect(find.byType(GoogleCompleteProfileScreen), findsOneWidget);
      final code = find.byKey(const Key('repCodeInput'));
      expect(codeIn(tester), goodCode);
      // His governorate is not chosen here yet.
      expect(answerOf('needsPlace'), findsOneWidget);
      await tester.enterText(
        find.byKey(const Key('googlePhoneField')),
        '0599123456',
      );
      await chooseGovernorate(
        tester,
        'googleGovernorateField',
        'Ramallah',
        'Al-Bireh',
      );
      expect(answerOf('right'), findsOneWidget);
      await tapKey(tester, 'commissionPlanOption:per_order');
      await tapSignupNext(tester);
      await chooseVehicle(tester, 'ebike');
      await tapSignupNext(tester);
      await takePaper(tester, 'identityFront');
      final kept = jsonDecode(
        (await SharedPreferences.getInstance()).getString(
          'driver_papers_draft',
        )!,
      );
      expect(kept['also'], {'repCode': 'K7QXM4RT9WHDP3VC'});
      await takePaper(tester, 'identityBack');

      Future<void> submit() async {
        await tapKey(tester, 'googleCompleteSubmit');
        for (var i = 0; i < 2; i++) {
          await tester.tap(find.text('أوافق'));
          await tester.pumpAndSettle();
        }
      }

      await submit();
      expect(
        sent('/auth/$provider/complete').single['repCode'],
        'K7QXM4RT9WHDP3VC',
      );
      expect(find.text('الخطوة 1 من 3'), findsOneWidget);
      expect(answerOf('wrong').hitTestable(), findsOneWidget);
      expect(underCode('هالكود لمحافظة نابلس'), findsOneWidget);
      await tester.pumpAndSettle(const Duration(seconds: 11));
      await tapKey(tester, 'repCodeAction');
      expect(tester.widget<TextField>(code).controller!.text, '');
      server.replies['/auth/$provider/complete'] = (
        200,
        {'pending': true, 'message': 'وصل طلبك'},
      );
      await tapSignupNext(tester);
      await tapSignupNext(tester);
      await submit();
      expect(
        sent('/auth/$provider/complete').last.containsKey('repCode'),
        isFalse,
      );
      expect(find.byType(GoogleCompleteProfileScreen), findsNothing);
    });
  }

  testWidgets('back from Google the code is about the form it is in', (
    tester,
  ) async {
    GoogleSignInService.availableOverride = true;
    GoogleSignInService.idTokenOverride = () async => 'id-token';
    server.replies['/auth/google'] = (
      200,
      {
        'needsProfile': true,
        'registrationToken': 'reg-token',
        'profile': {'fullName': 'سامر المثال', 'email': 'd@example.test'},
      },
    );
    await openSignUp(tester);
    await fillSignupDetails(tester);
    await pasteCode(tester, goodCode);
    await tapKey(tester, 'googleSignInButton');
    await chooseGovernorate(
      tester,
      'googleGovernorateField',
      'Nablus',
      'Huwara',
    );
    expect(answerOf('wrong'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(GoogleCompleteProfileScreen), findsNothing);
    expect(answerOf('right'), findsOneWidget);
  });

  testWidgets('after Google closed the app the code waits for him', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues(
      note({'repCode': 'K7QXM4RT9WHDP3VC'}),
    );
    await openSignUp(tester);
    expect(codeIn(tester), goodCode);
    expect(answerOf('needsPlace'), findsOneWidget);
  });

  testWidgets('a store: at its place, kept through the steps, refused, sent', (
    tester,
  ) async {
    final stores = _Stores();
    await show(
      tester,
      StoreRegisterScreen(
        service: stores,
        pickLocation: (_, _) async => const LatLng(31.9, 35.2),
        agreeToLegalDocuments: (_) async => true,
      ),
    );
    expect(find.byKey(const Key('repCode')), findsNothing);
    await tester.enterText(
      find.byKey(const Key('storeNameField')),
      'دكان مثال',
    );
    await tester.enterText(
      find.byKey(const Key('storeSectionNoteField')),
      'خضار',
    );
    await tester.enterText(
      find.byKey(const Key('storePhoneField')),
      '0599123456',
    );
    await tapSignupNext(tester);
    await chooseGovernorate(
      tester,
      'storeGovernorateField',
      'Ramallah',
      'Al-Bireh',
    );
    await tapKey(tester, 'storeLocationButton');
    await pasteCode(tester, nablusCode);
    expect(answerOf('wrong'), findsOneWidget);
    await tapSignupNext(tester);
    expect(find.text('الخطوة 2 من 4'), findsOneWidget);
    expect(find.textContaining('كود المندوب: هالكود لمحافظة'), findsOneWidget);
    await tester.pumpAndSettle(const Duration(seconds: 11));
    await pasteCode(tester, goodCode);
    expect(answerOf('right'), findsOneWidget);
    await tapSignupNext(tester);
    await tapKey(tester, 'signupPrevious');
    expect(codeIn(tester), goodCode);
    await tapSignupNext(tester);
    await tester.enterText(
      find.byKey(const Key('storeOwnerNameField')),
      'محمد المثال',
    );
    await tester.enterText(find.byKey(const Key('storeEmailField')), 's@b.co');
    for (final field in ['storePasswordField', 'storeConfirmPasswordField']) {
      await tester.enterText(find.byKey(Key(field)), 'Password123!abc');
    }
    await tapSignupNext(tester);
    await tapKey(tester, 'commissionPlanOption:per_order');
    stores.refusal = const StoreRequestException(
      'هالكود لمحافظة جنين. امسحه وكمّل بدونه.',
      code: 'REP_CODE_OTHER_GOVERNORATE',
      governorate: 'جنين',
    );
    await tapKey(tester, 'storeRegisterSubmit');
    expect(stores.sent.single.repCode, 'K7QXM4RT9WHDP3VC');
    expect(find.text('الخطوة 2 من 4'), findsOneWidget);
    expect(answerOf('wrong').hitTestable(), findsOneWidget);
    expect(underCode('هالكود لمحافظة جنين'), findsOneWidget);
    await tester.pumpAndSettle(const Duration(seconds: 11));
    await tapKey(tester, 'repCodeAction');
    stores.refusal = null;
    await tapSignupNext(tester);
    await tapSignupNext(tester);
    await tapKey(tester, 'storeRegisterSubmit');
    expect(stores.sent.last.repCode, '');
  });

  for (final locale in const [Locale('ar'), Locale('en')]) {
    for (final scale in [1.0, 1.3, 2.0]) {
      testWidgets('a small phone, $scale words, ${locale.languageCode}', (
        tester,
      ) async {
        await openSignUp(
          tester,
          size: const Size(320, 640),
          scale: scale,
          locale: locale,
          mode: scale == 1.3 ? ThemeMode.dark : ThemeMode.light,
        );
        await fillSignupDetails(tester);
        await pasteCode(tester, goodCode);
        expect(answerOf('right'), findsOneWidget);
        await pasteCode(tester, nablusCode);
        expect(answerOf('wrong'), findsOneWidget);
        expect(
          find.textContaining(locale.languageCode == 'ar' ? 'نابلس' : 'Nablus'),
          findsWidgets,
        );
        // The keyboard is up: the field and its answer can both be seen.
        tester.view.viewInsets = const FakeViewPadding(bottom: 260);
        final input = find.byKey(const Key('repCodeInput'));
        await tester.showKeyboard(input);
        await tester.pumpAndSettle();
        expect(input.hitTestable(), findsOneWidget);
        await tapKey(tester, 'repCodeAction');
        expect(codeIn(tester), '');
        expect(tester.takeException(), isNull);
      });
    }
  }
}

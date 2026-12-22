// The stores, stage 1 (docs/stores/requirements.md): a store signs in from
// the login screen (shown only while the stores are on), signs up on its
// own screen (reviewed in the dashboard), and once approved opens its own
// home screen. A store's session survives a restart like the others.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/screens/store_account_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/screens/store_location_picker_screen.dart';
import 'package:swifora/screens/store_register_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/jwt_token.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';

class _FakeStoreService extends StoreService {
  _FakeStoreService({
    this.enabled = true,
    this.registerError,
    this.profile,
    this.sectionList = const [
      StoreSection(id: 'sec1', name: 'مطاعم'),
      StoreSection(id: 'sec2', name: 'مخابز'),
    ],
  });

  final bool enabled;
  final List<StoreSection> sectionList;
  final StoreRequestException? registerError;
  final StoreProfile? profile;
  final List<StoreRegistration> sent = [];

  @override
  Future<bool> isEnabled() async => enabled;

  @override
  Future<List<StoreSection>> sections() async => sectionList;

  @override
  Future<String> register(StoreRegistration store) async {
    sent.add(store);
    if (registerError != null) throw registerError!;
    return 'تم تقديم طلب تسجيل المتجر بنجاح. حسابك قيد المراجعة من قبل الإدارة.';
  }

  @override
  Future<StoreProfile> me(String token) async {
    if (profile == null) throw const StoreRequestException('تعذر التحميل');
    return profile!;
  }
}

class _NoVault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) async {}
}

class _NoGateway implements AuthGateway {
  final List<String> loginRoles = [];

  @override
  Future<Map<String, dynamic>> login(
    String email,
    String password,
    String role,
  ) async {
    loginRoles.add(role);
    return {'pending': true, 'message': 'حسابك قيد المراجعة من قبل الإدارة.'};
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnimplementedError();
}

const _ramallah = GovernorateOption(
  name: 'Ramallah',
  nativeName: 'رام الله',
  areaValue: 'رام الله والبيرة',
  cities: ['Al-Bireh', 'Bir Zeit'],
);

Widget _app(Widget home, {AuthGateway? gateway}) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(create: (_) => NotificationBloc()),
    BlocProvider(
      create: (_) => AuthBloc(
        authService: gateway ?? _NoGateway(),
        sessionStorage: SessionStorage(vault: _NoVault()),
        checkOnStart: false,
      ),
    ),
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
    home: home,
  ),
);

String _token(String role) {
  String part(Map<String, dynamic> value) =>
      base64Url.encode(utf8.encode(jsonEncode(value))).replaceAll('=', '');
  final exp =
      DateTime.now().add(const Duration(days: 1)).millisecondsSinceEpoch ~/
      1000;
  return '${part({'alg': 'HS256'})}.${part({'id': 'u1', 'role': role, 'exp': exp})}.sig';
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  test('a store session is kept like a customer or driver session', () {
    expect(JwtToken.isRestorable(_token('store')), isTrue);
    expect(JwtToken.isRestorable(_token('customer')), isTrue);
    expect(JwtToken.isRestorable(_token('admin')), isFalse);
  });

  testWidgets(
    'nothing about stores shows on the login screen while they are off',
    (tester) async {
      await tester.pumpWidget(
        _app(LoginScreen(storeService: _FakeStoreService(enabled: false))),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeRoleCard')), findsNothing);
      expect(find.text('متجر'), findsNothing);
      expect(find.text('زبون'), findsOneWidget);
      expect(find.text('سائق'), findsOneWidget);
    },
  );

  testWidgets(
    'the store is a third card; a store signs in with the role "store" and is told it is under review',
    (tester) async {
      final gateway = _NoGateway();
      await tester.pumpWidget(
        _app(LoginScreen(storeService: _FakeStoreService()), gateway: gateway),
      );
      await tester.pumpAndSettle();

      // Side by side with the customer and the driver.
      final store = find.byKey(const Key('storeRoleCard'));
      expect(store, findsOneWidget);
      expect(
        tester.getCenter(store).dy,
        moreOrLessEquals(tester.getCenter(find.text('زبون')).dy, epsilon: 20),
      );
      await tester.tap(store);
      await tester.pumpAndSettle();
      expect(
        find.descendant(of: store, matching: find.byIcon(Icons.check_circle)),
        findsOneWidget,
      );
      expect(
        find.textContaining('سجّل متجرك', findRichText: true),
        findsOneWidget,
      );

      await tester.enterText(
        find.byKey(const Key('emailField')),
        'shop@example.com',
      );
      await tester.enterText(
        find.byKey(const Key('passwordField')),
        'Olive!Branch2026#Store',
      );
      final submit = find.text('تسجيل الدخول').last;
      await tester.ensureVisible(submit);
      await tester.tap(submit);
      await tester.pumpAndSettle();
      expect(gateway.loginRoles, ['store']);
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(find.text('حسابك قيد المراجعة من قبل الإدارة.'), findsOneWidget);
      // The answer comes as a notification: keep them on.
      expect(
        find.text(
          'رح يوصلك إشعار على جوالك أول ما نوافق على طلبك، فخلّي الإشعارات مفعّلة.',
        ),
        findsOneWidget,
      );

      await tester.tap(find.text('حسناً').last);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('زبون'));
      await tester.tap(find.text('زبون'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('إنشاء حساب', findRichText: true),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'choosing the store while creating an account opens the store sign-up',
    (tester) async {
      await tester.pumpWidget(
        _app(LoginScreen(storeService: _FakeStoreService())),
      );
      await tester.pumpAndSettle();
      final toggle = find.byKey(const Key('authModeToggle'));
      await tester.ensureVisible(toggle);
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('storeRoleCard')));
      await tester.tap(find.byKey(const Key('storeRoleCard')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreRegisterScreen), findsOneWidget);
    },
  );

  testWidgets('"سجّل متجرك" under sign-in opens the store sign-up', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(LoginScreen(storeService: _FakeStoreService())),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeRoleCard')));
    await tester.pumpAndSettle();
    final toggle = find.byKey(const Key('authModeToggle'));
    await tester.ensureVisible(toggle);
    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(find.byType(StoreRegisterScreen), findsOneWidget);
  });

  testWidgets(
    'creating an account with fields left empty says which; signing in does not need to',
    (tester) async {
      await tester.pumpWidget(
        _app(LoginScreen(storeService: _FakeStoreService())),
      );
      await tester.pumpAndSettle();
      // Signing in: two fields in view, each with its own note.
      final signIn = find.text('تسجيل الدخول').last;
      await tester.ensureVisible(signIn);
      await tester.tap(signIn);
      await tester.pump();
      expect(find.byType(SnackBar), findsNothing);
      expect(find.text('مطلوب'), findsWidgets);

      final toggle = find.byKey(const Key('authModeToggle'));
      await tester.ensureVisible(toggle);
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      // Signing up goes in steps: «التالي» names what this step misses
      // and stays on it (the email and the password come later).
      final next = find.byKey(const Key('signupNext'));
      await tester.ensureVisible(next);
      await tester.tap(next);
      await tester.pump();
      final message = tester
          .widget<Text>(
            find.descendant(
              of: find.byType(SnackBar),
              matching: find.byType(Text),
            ),
          )
          .data!;
      expect(
        message,
        startsWith(
          'راجع هذه الحقول:\n'
          '• الاسم الكامل: مطلوب\n'
          '• رقم الهاتف: مطلوب\n',
        ),
      );
      expect(message, isNot(contains('البريد الإلكتروني')));
      expect(find.byKey(const Key('registerNameField')), findsOneWidget);
      expect(find.byKey(const Key('emailField')), findsNothing);
      await tester.pumpAndSettle(const Duration(seconds: 11));
    },
  );

  group('store sign-up', () {
    Future<_FakeStoreService> openForm(
      WidgetTester tester, {
      StoreRequestException? registerError,
      bool pickLocation = true,
      List<StoreSignUpResult?>? results,
      List<StoreSection>? sections,
    }) async {
      final service = sections == null
          ? _FakeStoreService(registerError: registerError)
          : _FakeStoreService(
              registerError: registerError,
              sectionList: sections,
            );
      await tester.binding.setSurfaceSize(const Size(500, 2600));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        _app(
          Builder(
            builder: (context) => Scaffold(
              body: Center(
                child: ElevatedButton(
                  onPressed: () async {
                    final result = await Navigator.push<StoreSignUpResult>(
                      context,
                      MaterialPageRoute(
                        builder: (_) => StoreRegisterScreen(
                          service: service,
                          loadGovernorates: () async => const [_ramallah],
                          pickLocation: (_, _) async => pickLocation
                              ? const LatLng(31.9038, 35.2034)
                              : null,
                          agreeToLegalDocuments: (_) async => true,
                        ),
                      ),
                    );
                    results?.add(result);
                  },
                  child: const Text('open'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      return service;
    }

    // The sign-up goes in steps (owner's pick «ب», 2026-12-22).
    Future<void> next(WidgetTester tester) async {
      final button = find.byKey(const Key('signupNext'));
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
    }

    Future<void> fillDetails(
      WidgetTester tester, {
      String? sectionNote,
      String phone = '0599123456',
    }) async {
      await tester.enterText(
        find.byKey(const Key('storeNameField')),
        'مطعم الزيتون',
      );
      if (sectionNote == null) {
        await tester.tap(find.byKey(const Key('storeSectionField')));
        await tester.pumpAndSettle();
        await tester.tap(find.text('مطاعم').last);
        await tester.pumpAndSettle();
      } else {
        await tester.enterText(
          find.byKey(const Key('storeSectionNoteField')),
          sectionNote,
        );
      }
      await tester.enterText(
        find.byKey(const Key('storeDescriptionField')),
        'مشاوي',
      );
      await tester.enterText(find.byKey(const Key('storePhoneField')), phone);
    }

    Future<void> fillPlace(WidgetTester tester) async {
      await tester.tap(find.byKey(const Key('storeGovernorateField')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('رام الله').last);
      await tester.pumpAndSettle();
      await tester.tap(find.byType(AreaPickerField));
      await tester.pumpAndSettle();
      await tester.tap(find.text('من رام الله نفسها').last);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storeLocationButton')));
      await tester.pumpAndSettle();
    }

    Future<void> fill(WidgetTester tester, {String? sectionNote}) async {
      await fillDetails(tester, sectionNote: sectionNote);
      await next(tester);
      await fillPlace(tester);
      await next(tester);
      await tester.enterText(
        find.byKey(const Key('storeOwnerNameField')),
        'محمد أحمد',
      );
      await tester.enterText(
        find.byKey(const Key('storeEmailField')),
        'shop@gmail.com',
      );
      await tester.enterText(
        find.byKey(const Key('storePasswordField')),
        'Olive!Branch2026#Store',
      );
      await tester.enterText(
        find.byKey(const Key('storeConfirmPasswordField')),
        'Olive!Branch2026#Store',
      );
      await next(tester);
      final plan = find.byKey(const Key('commissionPlanOption:per_order'));
      await tester.ensureVisible(plan);
      await tester.tap(plan);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('storeRegisterSubmit')));
    }

    // The owner (2026-12-17): an ordinary sign-up page, never closed for
    // want of sections; the team picks the section on approval.
    testWidgets(
      'with no section at all the page works: it asks what it sells',
      (tester) async {
        final service = await openForm(tester, sections: const []);
        expect(find.byKey(const Key('storeSectionField')), findsNothing);
        expect(find.byKey(const Key('storeSectionNoteField')), findsOneWidget);
        await fill(tester, sectionNote: 'منقوشة وفطائر');
        await tester.tap(find.byKey(const Key('storeRegisterSubmit')));
        await tester.pumpAndSettle();
        expect(service.sent, hasLength(1));
        expect(service.sent.single.sectionId, '');
        expect(service.sent.single.sectionNote, 'منقوشة وفطائر');
      },
    );

    testWidgets(
      'a section picked by mistake is cleared: it writes what it sells',
      (tester) async {
        final service = await openForm(tester);
        // The list is there; until a section is picked it may say instead.
        expect(find.byKey(const Key('storeSectionNoteField')), findsOneWidget);
        await tester.tap(find.byKey(const Key('storeSectionField')));
        await tester.pumpAndSettle();
        await tester.tap(find.text('مخابز').last);
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('storeSectionNoteField')), findsNothing);
        await tester.tap(find.byKey(const Key('storeSectionClear')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('storeSectionNoteField')), findsOneWidget);
        await fill(tester, sectionNote: 'خضار وفواكه');
        await tester.tap(find.byKey(const Key('storeRegisterSubmit')));
        await tester.pumpAndSettle();
        expect(service.sent.single.sectionId, '');
        expect(service.sent.single.sectionNote, 'خضار وفواكه');
      },
    );

    testWidgets(
      'a complete form is sent with its place, and returns the email',
      (tester) async {
        final results = <StoreSignUpResult?>[];
        final service = await openForm(tester, results: results);
        await fill(tester);
        await tester.tap(find.byKey(const Key('storeRegisterSubmit')));
        await tester.pumpAndSettle();

        expect(service.sent, hasLength(1));
        final sent = service.sent.single;
        expect(sent.storeName, 'مطعم الزيتون');
        expect(sent.sectionId, 'sec1');
        expect(sent.sectionNote, '');
        expect(sent.description, 'مشاوي');
        expect(sent.phone, '0599123456');
        expect(sent.governorate, 'رام الله والبيرة');
        expect(sent.area, 'رام الله والبيرة');
        expect(sent.lat, 31.9038);
        expect(sent.lng, 35.2034);
        expect(sent.ownerName, 'محمد أحمد');
        expect(sent.email, 'shop@gmail.com');
        expect(sent.commissionPlan, 'per_order');

        expect(results, hasLength(1));
        expect(results.single!.email, 'shop@gmail.com');
        expect(find.byType(StoreRegisterScreen), findsNothing);
      },
    );

    testWidgets('without the map place the step does not go on', (
      tester,
    ) async {
      final service = await openForm(tester, pickLocation: false);
      await fillDetails(tester);
      // A store has no picture: nothing in the form asks for one.
      expect(find.byIcon(Icons.add_a_photo_outlined), findsNothing);
      await next(tester);
      await fillPlace(tester);
      await tester.tap(find.byKey(const Key('signupNext')));
      await tester.pump();
      expect(service.sent, isEmpty);
      // Under the map button, and as the message of what is missing.
      expect(find.text('موقع المتجر على الخريطة مطلوب'), findsNWidgets(2));
      expect(find.byKey(const Key('storeOwnerNameField')), findsNothing);
      expect(find.text('الخطوة 2 من 4'), findsOneWidget);
      await tester.pumpAndSettle(const Duration(seconds: 11));
    });

    testWidgets('four steps; «السابق» keeps what was written', (tester) async {
      await openForm(tester);
      expect(find.byKey(const Key('signupHeader')), findsOneWidget);
      expect(find.text('تسجيل متجر'), findsOneWidget);
      expect(find.text('بيانات المتجر'), findsOneWidget);
      expect(find.text('الخطوة 1 من 4'), findsOneWidget);
      expect(find.byKey(const Key('signupPrevious')), findsNothing);
      await fillDetails(tester);
      await next(tester);
      expect(find.text('موقع المتجر'), findsOneWidget);
      expect(find.text('الخطوة 2 من 4'), findsOneWidget);
      await tester.tap(find.byKey(const Key('signupPrevious')));
      await tester.pumpAndSettle();
      expect(find.text('مطعم الزيتون'), findsOneWidget);
      expect(find.text('0599123456'), findsOneWidget);
      await next(tester);
      await fillPlace(tester);
      await next(tester);
      expect(find.text('حساب صاحب المتجر'), findsOneWidget);
      expect(find.text('الخطوة 3 من 4'), findsOneWidget);
      // The phone's back goes one step back.
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.text('الخطوة 2 من 4'), findsOneWidget);
      expect(find.byType(StoreRegisterScreen), findsOneWidget);
    });

    testWidgets('the plan step: no plan, nothing is sent', (tester) async {
      final service = await openForm(tester);
      await fillDetails(tester);
      await next(tester);
      await fillPlace(tester);
      await next(tester);
      for (final (key, text) in [
        ('storeOwnerNameField', 'محمد أحمد'),
        ('storeEmailField', 'shop@gmail.com'),
        ('storePasswordField', 'Olive!Branch2026#Store'),
        ('storeConfirmPasswordField', 'Olive!Branch2026#Store'),
      ]) {
        await tester.enterText(find.byKey(Key(key)), text);
      }
      await next(tester);
      expect(find.text('الخطوة 4 من 4'), findsOneWidget);
      // The last step sends; the step names the plan once.
      expect(find.byKey(const Key('signupNext')), findsNothing);
      expect(find.text('خطة العمولة'), findsOneWidget);
      final submit = find.byKey(const Key('storeRegisterSubmit'));
      await tester.ensureVisible(submit);
      await tester.tap(submit);
      await tester.pump();
      expect(find.byKey(const Key('commissionPlanError')), findsOneWidget);
      expect(service.sent, isEmpty);
      await tester.pumpAndSettle(const Duration(seconds: 11));
    });

    testWidgets('the top back button leaves the sign-up', (tester) async {
      await openForm(tester);
      await tester.tap(find.byKey(const Key('signupBack')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreRegisterScreen), findsNothing);
    });

    testWidgets(
      'an incomplete form says which fields are missing, those out of view too',
      (tester) async {
        final service = await openForm(tester, pickLocation: false);
        // A phone: at the step's button its first fields are out of view.
        await tester.binding.setSurfaceSize(const Size(390, 700));
        await tester.pumpAndSettle();
        final submit = find.byKey(const Key('signupNext'));
        await tester.scrollUntilVisible(
          submit,
          300,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        await tester.tap(submit);
        await tester.pump();
        final message = tester.widget<Text>(
          find.descendant(
            of: find.byType(SnackBar),
            matching: find.byType(Text),
          ),
        );
        // Every field of this step, from the top down, with what is wrong.
        expect(
          message.data,
          'راجع هذه الحقول:\n'
          '• اسم المتجر: مطلوب\n'
          '• ماذا يبيع متجرك؟: مطلوب\n'
          '• هاتف المتجر: مطلوب',
        );
        expect(service.sent, isEmpty);
        // The screen goes to the first of them.
        await tester.pumpAndSettle();
        final first = tester.getRect(find.byKey(const Key('storeNameField')));
        expect(first.top, greaterThanOrEqualTo(0));
        expect(first.bottom, lessThanOrEqualTo(700));

        await tester.pumpAndSettle(const Duration(seconds: 11));
      },
    );

    testWidgets(
      'one field wrong: the message is that field and what is wrong',
      (tester) async {
        final service = await openForm(tester);
        await fillDetails(tester, phone: '12');
        await tester.tap(find.byKey(const Key('signupNext')));
        await tester.pump();
        final message = tester.widget<Text>(
          find.descendant(
            of: find.byType(SnackBar),
            matching: find.byType(Text),
          ),
        );
        expect(message.data, startsWith('هاتف المتجر: '));
        expect(message.data, isNot(contains('\n')));
        expect(service.sent, isEmpty);
        await tester.pumpAndSettle(const Duration(seconds: 5));
      },
    );

    testWidgets('a refusal from the server is shown and the form stays open', (
      tester,
    ) async {
      final service = await openForm(
        tester,
        registerError: const StoreRequestException(
          'هذا البريد مسجّل بحساب آخر.',
          code: 'EMAIL_IN_USE',
        ),
      );
      await fill(tester);
      await tester.tap(find.byKey(const Key('storeRegisterSubmit')));
      await tester.pumpAndSettle();
      expect(service.sent, hasLength(1));
      expect(find.text('هذا البريد مسجّل بحساب آخر.'), findsOneWidget);
      expect(find.byType(StoreRegisterScreen), findsOneWidget);
    });
  });

  test('the map accepts only a place in Palestine', () {
    expect(isStoreLocationInPalestine(const LatLng(31.9038, 35.2034)), isTrue);
    expect(isStoreLocationInPalestine(const LatLng(0, 0)), isFalse);
    expect(isStoreLocationInPalestine(const LatLng(35.2, 31.9)), isFalse);
  });

  testWidgets("an approved store's home shows its details", (tester) async {
    // A taller screen keeps every tile of the home built.
    tester.view.physicalSize = const Size(800, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final user = UserModel.fromJson({
      'id': 'u1',
      'fullName': 'محمد أحمد',
      'email': 'shop@gmail.com',
      'role': 'store',
    });
    await tester.pumpWidget(
      _app(
        StoreHomeScreen(
          live: false,
          orderService: _NoStoreOrders(),
          user: user,
          token: _token('store'),
          service: _FakeStoreService(
            profile: const StoreProfile(
              id: 's1',
              name: 'مطعم الزيتون',
              sectionName: 'مطاعم',
              description: 'مشاوي',
              phone: '0599123456',
              governorate: 'رام الله والبيرة',
              area: 'Al-Bireh',
              lat: 31.9,
              lng: 35.2,
              ownerName: 'محمد أحمد',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('مطعم الزيتون'), findsOneWidget);
    // The section, beside the place under the name.
    expect(find.textContaining('مطاعم'), findsOneWidget);
    expect(find.text('مشاوي'), findsOneWidget);
    // The details and the password are one tile away.
    await tester.tap(find.byKey(const Key('storeInfoTile')));
    await tester.pumpAndSettle();
    expect(find.byType(StoreAccountScreen), findsOneWidget);
    expect(find.text('0599123456'), findsOneWidget);
    tester.state<NavigatorState>(find.byType(Navigator)).pop();
    await tester.pumpAndSettle();
    // The account menu, in the bottom bar as customers and drivers have it.
    await tester.tap(find.text('حسابي'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('accountSettings')), findsOneWidget);
    expect(find.byKey(const Key('accountFeedback')), findsOneWidget);
    expect(find.byKey(const Key('accountLogout')), findsOneWidget);
    await tester.tap(find.text('الملف الشخصي'));
    await tester.pumpAndSettle();
    expect(find.byType(StoreAccountScreen), findsOneWidget);
    expect(find.byKey(const Key('storeChangePassword')), findsOneWidget);
    expect(find.text('محمد أحمد'), findsOneWidget);
  });

  testWidgets('the store home offers a retry when its details cannot load', (
    tester,
  ) async {
    final user = UserModel.fromJson({'id': 'u1', 'role': 'store'});
    await tester.pumpWidget(
      _app(
        StoreHomeScreen(
          live: false,
          orderService: _NoStoreOrders(),
          user: user,
          token: _token('store'),
          service: _FakeStoreService(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('تعذر التحميل'), findsOneWidget);
  });

  test(
    'the service reads the sections and the store from the server',
    () async {
      final adapter = _JsonAdapter({
        '/api/stores/sections': {
          'enabled': true,
          'sections': [
            {'id': 'a', 'name': 'مطاعم', 'imageUrl': '/uploads/stores/x.jpg'},
          ],
        },
        '/api/stores/status': {'enabled': true},
      });
      final dio = Dio(BaseOptions(baseUrl: 'http://127.0.0.1:1/api'))
        ..httpClientAdapter = adapter;
      final service = StoreService(dio: dio);
      expect(await service.isEnabled(), isTrue);
      final sections = await service.sections();
      expect(sections.single.name, 'مطاعم');
      expect(sections.single.imageUrl, '/uploads/stores/x.jpg');
    },
  );
}

class _JsonAdapter implements HttpClientAdapter {
  _JsonAdapter(this.routes);
  final Map<String, Object> routes;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final body = routes[options.uri.path];
    if (body == null) return ResponseBody.fromString('{}', 404);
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

/// No store orders yet (the store home's orders card).
class _NoStoreOrders extends StoreOrderService {
  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      const StoreOrderList();
}

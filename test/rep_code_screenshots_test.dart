// Pictures of the rep's code in the sign-up and of the locked governorate, to
// look at (gated): real fonts, Arabic, Day and Night. Writes nothing unless
// told where:
//   SWIFORA_REPS_SCREENSHOTS=<folder> flutter test test/rep_code_screenshots_test.dart
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/screens/profile_screen.dart';
import 'package:swifora/screens/store_account_screen.dart';
import 'package:swifora/screens/store_register_screen.dart';
import 'package:swifora/services/google_sign_in_service.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';

import 'papers_test_kit.dart';
import 'rep_code_test_kit.dart';
import 'signup_steps_helper.dart';
import 'ux03_screen_harness.dart';

final _folder = Platform.environment['SWIFORA_REPS_SCREENSHOTS'] ?? '';

class _Stores extends StoreService {
  @override
  Future<bool> isEnabled() async => false;
  @override
  Future<List<StoreSection>> sections() async => const [];
}

Future<void> _font(String family, List<String> paths) async {
  final loader = FontLoader(family);
  for (final path in paths) {
    final bytes = File(path).readAsBytesSync();
    loader.addFont(Future.value(ByteData.sublistView(bytes)));
  }
  await loader.load();
}

void main() {
  if (_folder.isEmpty) {
    test('no pictures unless a folder is given', () {});
    return;
  }

  late Ux03Harness harness;
  late RepServer server;
  final boundary = GlobalKey();

  setUpAll(() async {
    await _font('Almarai', [
      for (final weight in ['Regular', 'Bold', 'ExtraBold'])
        'assets/fonts/Almarai-$weight.ttf',
    ]);
    final sdk = File(Platform.resolvedExecutable).parent.path;
    final cache = sdk.substring(0, sdk.indexOf('cache') + 'cache'.length);
    await _font('MaterialIcons', [
      '$cache/artifacts/material_fonts/materialicons-regular.otf',
    ]);
  });
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    LocationCatalog.clearCache();
    harness = Ux03Harness();
    MobileApiClient.testAdapter = server = RepServer();
    server.replies['/users/phones'] = (200, {'phones': <Object>[]});
  });
  tearDown(() {
    GoogleSignInService.availableOverride = null;
    GoogleSignInService.idTokenOverride = null;
    harness.dispose();
  });

  Future<void> shot(WidgetTester tester, String name) async {
    await tester.runAsync(() async {
      for (final element in find.byType(Image).evaluate()) {
        await precacheImage((element.widget as Image).image, element);
      }
    });
    await tester.pump();
    await tester.runAsync(() async {
      final render =
          boundary.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final image = await render.toImage(pixelRatio: 2);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      File('$_folder/app-$name.png')
        ..createSync(recursive: true)
        ..writeAsBytesSync(data!.buffer.asUint8List());
    });
  }

  Future<void> show(
    WidgetTester tester,
    Widget page,
    ThemeMode mode, {
    Locale locale = const Locale('ar'),
    Size size = const Size(400, 1160),
    double scale = 1,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(
      harness.app(page, themeMode: mode, locale: locale, boundaryKey: boundary),
    );
    await tester.pumpAndSettle();
  }

  Future<void> choosePlace(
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

  Future<void> signUp(
    WidgetTester tester,
    ThemeMode mode, {
    Locale locale = const Locale('ar'),
    Size size = const Size(400, 1160),
    double scale = 1,
  }) async {
    await show(
      tester,
      LoginScreen(storeService: _Stores(), camera: FakeCamera()),
      mode,
      locale: locale,
      size: size,
      scale: scale,
    );
    final role = find.text(locale.languageCode == 'ar' ? 'سائق' : 'Provider');
    await tester.ensureVisible(role);
    await tester.tap(role);
    await tester.pumpAndSettle();
    await tapKey(tester, 'authModeToggle');
    await fillSignupDetails(tester, name: 'سامر المثال');
  }

  final driver = UserModel.fromJson(const {
    'id': 'u1',
    'fullName': 'عمر المثال',
    'email': 'omar@example.test',
    'phone': '0599123456',
    'role': 'provider',
    'governorate': 'نابلس',
    'area': 'Huwara',
    'publicId': '71004',
  });

  Widget storeAccount() => StoreAccountScreen(
    user: UserModel.fromJson(const {
      'id': 'u2',
      'email': 'store@example.test',
      'role': 'store',
      'publicId': '81004',
    }),
    token: 't',
    store: const StoreProfile(
      id: 's1',
      name: 'دكان المثال',
      sectionName: 'خضار',
      description: '',
      phone: '0599123456',
      governorate: 'Nablus',
      area: 'Huwara',
      lat: 32.2,
      lng: 35.2,
      ownerName: 'محمد المثال',
    ),
    loadChangeRequest: () async => null,
  );

  for (final mode in [ThemeMode.light, ThemeMode.dark]) {
    final name = mode == ThemeMode.light ? 'day' : 'night';

    testWidgets('a driver signs up ($name)', (tester) async {
      await signUp(tester, mode);
      await shot(tester, '1-code-empty-$name');
      await pasteCode(tester, goodCode);
      await shot(tester, '2-code-right-$name');
      await pasteCode(tester, nablusCode);
      await shot(tester, '3-code-other-governorate-$name');
      server.mood = RepServerMood.offline;
      await pasteCode(tester, goodCode);
      await shot(tester, '4-code-no-internet-$name');
    });

    testWidgets('with Google ($name)', (tester) async {
      GoogleSignInService.availableOverride = true;
      GoogleSignInService.idTokenOverride = () async => 'id-token';
      server.replies['/auth/google'] = (
        200,
        {
          'needsProfile': true,
          'registrationToken': 'r',
          'profile': {'fullName': 'سامر المثال', 'email': 'd@example.test'},
        },
      );
      await signUp(tester, mode);
      await pasteCode(tester, goodCode);
      await tapKey(tester, 'googleSignInButton');
      await choosePlace(
        tester,
        'googleGovernorateField',
        'Ramallah',
        'Al-Bireh',
      );
      await shot(tester, '5-google-$name');
    });

    testWidgets('a store signs up ($name)', (tester) async {
      await show(tester, StoreRegisterScreen(service: _Stores()), mode);
      for (final (field, text) in [
        ('storeNameField', 'دكان المثال'),
        ('storeSectionNoteField', 'خضار'),
        ('storePhoneField', '0599123456'),
      ]) {
        await tester.enterText(find.byKey(Key(field)), text);
      }
      await tapSignupNext(tester);
      await choosePlace(
        tester,
        'storeGovernorateField',
        'Ramallah',
        'Al-Bireh',
      );
      await pasteCode(tester, goodCode);
      await shot(tester, '6-store-$name');
    });

    testWidgets('the locked governorate ($name)', (tester) async {
      await show(tester, ProfileScreen(user: driver, token: 't'), mode);
      await shot(tester, '7-profile-$name');
      tester
          .state<FormFieldState<String>>(find.byType(AreaPickerField))
          .didChange('Beita');
      await tester.pumpAndSettle();
      await shot(tester, '8-profile-village-$name');
      await show(tester, storeAccount(), mode);
      await shot(tester, '9-store-account-$name');
    });
  }

  testWidgets('small, large words, English', (tester) async {
    for (final (size, scale, locale, name) in [
      (const Size(320, 1400), 1.3, const Locale('ar'), 'small-1.3-ar'),
      (const Size(320, 2100), 2.0, const Locale('ar'), 'small-2-ar'),
      (const Size(400, 1160), 1.0, const Locale('en'), 'en'),
    ]) {
      await signUp(
        tester,
        ThemeMode.light,
        size: size,
        scale: scale,
        locale: locale,
      );
      await pasteCode(tester, nablusCode);
      await shot(tester, '10-code-$name');
      await show(
        tester,
        ProfileScreen(user: driver, token: 't'),
        ThemeMode.light,
        size: size,
        scale: scale,
        locale: locale,
      );
      await shot(tester, '10-profile-$name');
    }
  });
}

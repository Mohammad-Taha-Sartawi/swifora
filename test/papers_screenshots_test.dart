// Pictures of the driver's papers screens, to look at (gated): real fonts,
// Arabic, Day and Night. Writes nothing unless told where:
//   SWIFORA_PAPERS_SCREENSHOTS=<folder> flutter test test/papers_screenshots_test.dart
// The card in them is drawn here; nobody's papers are used.
import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/screens/driver_papers_screen.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/mobile_api_client.dart';

import 'papers_test_kit.dart';
import 'signup_steps_helper.dart';
import 'ux03_screen_harness.dart';

final _folder = Platform.environment['SWIFORA_PAPERS_SCREENSHOTS'] ?? '';

Future<void> _font(String family, List<String> paths) async {
  final loader = FontLoader(family);
  for (final path in paths) {
    final bytes = File(path).readAsBytesSync();
    loader.addFont(Future.value(ByteData.sublistView(bytes)));
  }
  await loader.load();
}

/// A card that says it is a sample.
Future<Uint8List> _sampleCard() async {
  final recorder = ui.PictureRecorder();
  final canvas = Canvas(recorder)
    ..drawColor(const Color(0xFFDDE7DF), BlendMode.src);
  final ink = Paint()..color = const Color(0xFF5B7A66);
  canvas
    ..drawRect(const Rect.fromLTWH(0, 0, 856, 90), ink)
    ..drawRect(const Rect.fromLTWH(50, 140, 200, 260), ink);
  for (var line = 0; line < 5; line++) {
    canvas.drawRect(Rect.fromLTWH(300, 150 + line * 55, 480, 22), ink);
  }
  final image = await recorder.endRecording().toImage(856, 540);
  final data = await image.toByteData(format: ui.ImageByteFormat.png);
  return data!.buffer.asUint8List();
}

void main() {
  if (_folder.isEmpty) {
    test('no pictures unless a folder is given', () {});
    return;
  }

  late Ux03Harness harness;
  late FakePapersService service;
  late FakeCamera camera;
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
    harness = Ux03Harness()..api.reset();
    service = FakePapersService();
    camera = FakeCamera();
  });
  tearDown(() => harness.dispose());

  Future<void> shot(WidgetTester tester, String name) async {
    // The pictures inside are read in real time.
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
    Size size = const Size(400, 860),
    double scale = 1,
  }) async {
    camera.bytes = (await tester.runAsync(_sampleCard))!;
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpWidget(
      harness.app(page, themeMode: mode, locale: locale, boundaryKey: boundary),
    );
    await tester.pumpAndSettle();
  }

  Widget papers() =>
      DriverPapersScreen(token: 't', service: service, camera: camera);

  Future<void> tap(WidgetTester tester, String key) async {
    await tester.ensureVisible(find.byKey(Key(key)));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(Key(key)));
    await tester.pumpAndSettle();
  }

  const due = {'day': '2099-03-10', 'frozen': false};

  for (final mode in [ThemeMode.light, ThemeMode.dark]) {
    final name = mode == ThemeMode.light ? 'day' : 'night';

    testWidgets('choose, photograph, send ($name)', (tester) async {
      service.page = papersPage('missing', due: due);
      await show(tester, papers(), mode);
      await chooseVehicle(tester, 'private_car');
      await shot(tester, '1-vehicle-$name');
      await tap(tester, 'papersNext');
      await takePaper(tester, 'licenceFront');
      await tester.drag(
        find.byType(SingleChildScrollView).first,
        const Offset(0, 900),
      );
      await tester.pumpAndSettle();
      await shot(tester, '2-pictures-$name');
      await tap(tester, 'papersLicenceDay');
      await shot(tester, '2b-calendar-$name');
      await tester.tap(find.text('الإلغاء'));
      await tester.pumpAndSettle();
      await takePaper(tester, 'licenceBack');
      await chooseLicenceDay(tester);
      service.hold = Completer();
      await tester.tap(find.byKey(const Key('papersSubmit')));
      await tester.pump();
      service.progress!(0.4);
      await tester.pump();
      await shot(tester, '3-sending-$name');
      service.failure = noInternet;
      service.hold!.complete();
      await tester.pumpAndSettle();
      await shot(tester, '3b-failed-$name');
    });

    testWidgets('where it stands ($name)', (tester) async {
      service.page = papersPage('waiting', submission: sentPapers('waiting'));
      await show(tester, papers(), mode);
      await shot(tester, '4-waiting-$name');
      await tester.pumpWidget(const SizedBox());
      service.page = papersPage(
        'refused',
        submission: sentPapers('refused', reason: 'الصورة من ورا مش واضحة.'),
        due: due,
      );
      await show(tester, papers(), mode);
      await shot(tester, '5-refused-$name');
      await tester.pumpWidget(const SizedBox());
      service.page = papersPage(
        'complete',
        type: 'private_car',
        licenceDay: '2099-08-12',
      );
      await show(tester, papers(), mode);
      await shot(tester, '6-accepted-$name');
      await tester.pumpWidget(const SizedBox());
      service.page = papersPage(
        'complete',
        type: 'private_car',
        licenceDay: '2099-08-12',
        submission: sentPapers('refused', reason: 'الرخصة لسيارة ثانية.'),
      );
      await show(tester, papers(), mode);
      await shot(tester, '6b-change-refused-$name');
    });

    testWidgets('the home rows ($name)', (tester) async {
      for (final (state, day) in [
        ('missing', due),
        ('refused', null),
        ('waiting', null),
      ]) {
        harness.api.statsJson = {
          ...harness.api.statsJson,
          'papersState': state,
          'papersDue': day,
        };
        await tester.pumpWidget(const SizedBox());
        tester.view.physicalSize = const Size(400, 860);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(
          harness.app(
            ProviderHomeScreen(user: Ux03Harness.provider, token: 't'),
            themeMode: mode,
            locale: const Locale('ar'),
            boundaryKey: boundary,
          ),
        );
        for (var i = 0; i < 8; i++) {
          await tester.pump(const Duration(milliseconds: 150));
        }
        await shot(tester, '7-home-$state-$name');
      }
    });

    testWidgets('the sign-up ($name)', (tester) async {
      MobileApiClient.testAdapter = SignupLocations();
      LocationCatalog.clearCache();
      await show(tester, LoginScreen(camera: camera), mode);
      await tester.tap(find.text('سائق'));
      await tester.pumpAndSettle();
      await tap(tester, 'authModeToggle');
      await fillSignupDetails(tester, name: 'سامر المثال');
      await tapSignupNext(tester);
      await chooseVehicle(tester, 'public_car');
      await shot(tester, '8-signup-vehicle-$name');
      await tapSignupNext(tester);
      await takePaper(tester, 'licenceFront');
      await shot(tester, '9-signup-papers-$name');
    });
  }

  testWidgets('small, large words, English', (tester) async {
    service.page = papersPage('missing', due: due);
    for (final (size, scale, locale, name) in [
      (const Size(320, 640), 1.3, const Locale('ar'), 'small-1.3-ar'),
      (const Size(320, 640), 2.0, const Locale('ar'), 'small-2-ar'),
      (const Size(400, 860), 1.0, const Locale('en'), 'en'),
    ]) {
      SharedPreferences.setMockInitialValues({});
      await tester.pumpWidget(const SizedBox());
      await show(
        tester,
        papers(),
        ThemeMode.light,
        size: size,
        scale: scale,
        locale: locale,
      );
      await shot(tester, '10-vehicle-$name');
      await chooseVehicle(tester, 'public_car');
      await tap(tester, 'papersNext');
      await takePaper(tester, 'licenceFront');
      await shot(tester, '10-pictures-$name');
    }
  });
}

// «وثائقي» (the owner, 2026-12-25): the driver chooses his vehicle and sends
// its papers in one go; what he took is never lost; and he sees where it
// stands. Also the home's row, and the notices that open the page.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/models/notification_model.dart';
import 'package:swifora/models/provider_stats.dart';
import 'package:swifora/screens/driver_papers_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/services/driver_papers_service.dart';
import 'package:swifora/services/error_text.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/papers_draft.dart';

import 'papers_test_kit.dart';
import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;
  late FakePapersService service;
  late FakeCamera camera;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    harness = Ux03Harness()..api.reset();
    service = FakePapersService();
    camera = FakeCamera();
  });
  tearDown(() {
    ErrorText.languageCode = 'ar';
    return harness.dispose();
  });

  Finder key(String name) => find.byKey(Key(name));

  Future<void> open(
    WidgetTester tester, {
    Size size = const Size(400, 900),
    Locale locale = const Locale('ar'),
    ThemeMode themeMode = ThemeMode.light,
    double scale = 1,
    bool pushed = false,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    final page = DriverPapersScreen(
      token: 't',
      service: service,
      camera: camera,
      picker: (_) async => (bytes: onePixel, name: 'a.png'),
    );
    await tester.pumpWidget(
      harness.app(
        pushed
            ? Builder(
                builder: (context) => TextButton(
                  onPressed: () => Navigator.push(
                    context,
                    MaterialPageRoute<void>(builder: (_) => page),
                  ),
                  child: const Text('home'),
                ),
              )
            : page,
        themeMode: themeMode,
        locale: locale,
      ),
    );
    await tester.pumpAndSettle();
    if (pushed) {
      await tester.tap(find.text('home'));
      await tester.pumpAndSettle();
    }
  }

  Future<void> tap(WidgetTester tester, String name) async {
    await tester.ensureVisible(key(name));
    await tester.pumpAndSettle();
    await tester.tap(key(name));
    await tester.pumpAndSettle();
  }

  /// To the pictures of [type], all of them taken.
  Future<void> fill(WidgetTester tester, [String type = 'private_car']) async {
    await tap(tester, 'vehicle:$type');
    await tap(tester, 'papersNext');
    await takePaper(tester, 'licenceFront');
    await takePaper(tester, 'licenceBack');
    await chooseLicenceDay(tester);
  }

  testWidgets('each vehicle says which orders it gets', (tester) async {
    await open(tester);
    Finder line(String type, String text) => find.descendant(
      of: key('vehicle:$type'),
      matching: find.textContaining(text),
    );
    expect(line('public_car', 'كل أنواع الطلبات'), findsOneWidget);
    expect(line('private_car', 'بدون توصيل أشخاص'), findsOneWidget);
    expect(line('motorcycle', 'طلبات المنتجات بس'), findsOneWidget);
    expect(line('ebike', 'طلبات المنتجات بس'), findsOneWidget);
  });

  testWidgets('nothing chosen: said, and he stays', (tester) async {
    await open(tester);
    await tap(tester, 'papersNext');
    expect(key('vehiclePicker'), findsOneWidget);
    expect(find.text('اختار نوع مركبتك.'), findsWidgets);
    await tester.pumpAndSettle(const Duration(seconds: 11));
  });

  testWidgets('the vehicle, both sides and the day go together', (
    tester,
  ) async {
    await open(tester);
    await fill(tester);
    await tap(tester, 'papersSubmit');
    final papers = service.submitted.single;
    expect(papers.vehicleType, 'private_car');
    expect(papers.way, 'licence');
    expect(papers.licenceDay, chosenLicenceDay);
    expect(papers.pictures.keys, ['licenceFront', 'licenceBack']);
    expect(find.text('وصلت، والفريق بيراجعها'), findsOneWidget);
    expect(find.text('المركبة: خصوصي'), findsOneWidget);
    // Nothing of an ID stays on the phone.
    expect(await PapersDraft.note(PapersDraft.driver), isNull);
  });

  testWidgets('the day is taken only when he chose all of it, and it is real', (
    tester,
  ) async {
    await open(tester);
    await tap(tester, 'vehicle:private_car');
    await tap(tester, 'papersNext');
    await tap(tester, 'papersLicenceDay');
    bool ok() =>
        tester.widget<ElevatedButton>(key('licenceDayOk')).onPressed != null;
    expect(ok(), isFalse);
    // The year alone is no day.
    final year = DateTime.now().year;
    await chooseDayPart(tester, 'year', year + 2);
    expect(ok(), isFalse);
    await chooseDayPart(tester, 'day', 31);
    await chooseDayPart(tester, 'month', 2);
    expect(ok(), isFalse);
    expect(find.textContaining('مش موجود'), findsOneWidget);
    await chooseDayPart(tester, 'month', 1);
    expect(ok(), isTrue);
    expect(find.textContaining('مش موجود'), findsNothing);
    await tester.tap(key('licenceDayOk'));
    await tester.pumpAndSettle();
    expect(find.text('31/01/${year + 2}'), findsOneWidget);
    // Opened again it starts from what he chose, and «إلغاء» keeps it.
    await tap(tester, 'papersLicenceDay');
    expect(ok(), isTrue);
    await chooseDayPart(tester, 'day', 3);
    await tester.tap(find.text('إلغاء'));
    await tester.pumpAndSettle();
    expect(find.text('31/01/${year + 2}'), findsOneWidget);
  });

  testWidgets('the ID with the vehicle licence, without a day', (tester) async {
    await open(tester);
    await tap(tester, 'vehicle:public_car');
    await tap(tester, 'papersNext');
    await tap(tester, 'papersWay:identity');
    expect(key('papersLicenceDay'), findsNothing);
    for (final part in ['identityFront', 'identityBack', 'vehicleLicence']) {
      await takePaper(tester, part);
    }
    await tap(tester, 'papersSubmit');
    final papers = service.submitted.single;
    expect(papers.way, 'identity');
    expect(papers.licenceDay, isEmpty);
    expect(papers.pictures, hasLength(3));
  });

  testWidgets('an electric bike has one way: no question', (tester) async {
    await open(tester);
    await tap(tester, 'vehicle:ebike');
    await tap(tester, 'papersNext');
    expect(find.text('شو بدك تبعت؟'), findsNothing);
    expect(key('paperTile:identityFront'), findsOneWidget);
    expect(key('paperTile:vehicleLicence'), findsNothing);
  });

  testWidgets('what is missing is named and nothing is sent', (tester) async {
    await open(tester);
    await tap(tester, 'vehicle:motorcycle');
    await tap(tester, 'papersNext');
    await takePaper(tester, 'licenceFront');
    await tap(tester, 'papersSubmit');
    expect(service.submitted, isEmpty);
    expect(find.textContaining('رخصة القيادة من ورا'), findsWidgets);
    expect(find.textContaining('رخصة القيادة من قدّام'), findsNothing);
    await tester.pumpAndSettle(const Duration(seconds: 11));
  });

  testWidgets('no internet: nothing is lost, one press sends again', (
    tester,
  ) async {
    await open(tester);
    await fill(tester);
    service.failure = noInternet;
    await tap(tester, 'papersSubmit');
    expect(key('papersProblem'), findsOneWidget);
    expect(find.text('جرّب كمان مرة'), findsOneWidget);
    service.failure = null;
    await tap(tester, 'papersSubmit');
    expect(service.submitted, hasLength(2));
    expect(service.submitted.last.pictures, hasLength(2));
    expect(find.text('وصلت، والفريق بيراجعها'), findsOneWidget);
  });

  testWidgets('it moves while it sends, and a second press sends nothing', (
    tester,
  ) async {
    await open(tester);
    await fill(tester);
    service.hold = Completer();
    await tester.tap(key('papersSubmit'));
    await tester.tap(key('papersSubmit'));
    await tester.pump();
    service.progress!(0.4);
    await tester.pump();
    expect(find.text('عم تنبعت الصور… 40%'), findsOneWidget);
    await tester.tap(key('papersSubmit'), warnIfMissed: false);
    await tester.pump();
    expect(service.submitted, hasLength(1));
    service.hold!.complete();
    await tester.pumpAndSettle();
    expect(service.submitted, hasLength(1));
  });

  testWidgets('signed out while it sends: it stops, quietly', (tester) async {
    await open(tester);
    await fill(tester);
    service
      ..hold = Completer()
      ..failure = noInternet;
    await tester.tap(key('papersSubmit'));
    await tester.pump();
    await tester.pumpWidget(const SizedBox());
    expect(service.cancel!.isCancelled, isTrue);
    service.progress!(0.9);
    service.hold!.complete();
    await tester.pump();
    expect(tester.takeException(), isNull);
  });

  testWidgets('the server refuses one picture: said on that picture', (
    tester,
  ) async {
    await open(tester);
    await fill(tester);
    service.failure = refusal(415, {
      'code': 'PAPER_NOT_PICTURE',
      'part': 'licenceBack',
      'error': 'هالملف مش صورة.',
    });
    await tap(tester, 'papersSubmit');
    expect(
      find.descendant(
        of: key('paperTile:licenceBack'),
        matching: find.text('هالملف مش صورة.'),
      ),
      findsOneWidget,
    );
    // A new picture of it, and the words are gone.
    await takePaper(tester, 'licenceBack');
    expect(find.text('هالملف مش صورة.'), findsNothing);
  });

  testWidgets('the team changed it meanwhile: the new page, his pictures', (
    tester,
  ) async {
    await open(tester);
    await fill(tester);
    service
      ..failure = refusal(409, {
        'code': 'PAPERS_CHANGED',
        'error': 'تغيّر ملفك هلأ.',
      })
      ..page = papersPage(
        'missing',
        licenceParts: ['licenceFront', 'licenceBack', 'vehicleLicence'],
      );
    await tap(tester, 'papersSubmit');
    expect(find.textContaining('تغيّر ملفك هلأ.'), findsOneWidget);
    expect(key('paperTile:vehicleLicence'), findsOneWidget);
    service.failure = null;
    await takePaper(tester, 'vehicleLicence');
    await tap(tester, 'papersSubmit');
    expect(service.submitted.last.pictures, hasLength(3));
  });

  testWidgets('the camera is refused: said, with the way to settings', (
    tester,
  ) async {
    camera.failure = PlatformException(code: 'camera_access_denied');
    await open(tester);
    await tap(tester, 'vehicle:private_car');
    await tap(tester, 'papersNext');
    await takePaper(tester, 'licenceFront');
    expect(find.textContaining('إذن الكاميرا'), findsOneWidget);
    expect(find.text('الإعدادات'), findsOneWidget);
    await tester.pumpAndSettle(const Duration(seconds: 11));
  });

  testWidgets('he changed his mind at the camera: nothing happens', (
    tester,
  ) async {
    camera.cancelled = true;
    await open(tester);
    await tap(tester, 'vehicle:private_car');
    await tap(tester, 'papersNext');
    await takePaper(tester, 'licenceFront');
    expect(find.text('صوّرها من قدّام'), findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
  });

  testWidgets('back keeps the pictures; leaving asks first', (tester) async {
    await open(tester, pushed: true);
    await tap(tester, 'vehicle:private_car');
    await tap(tester, 'papersNext');
    await takePaper(tester, 'licenceFront');
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(key('vehiclePicker'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.textContaining('صورك لسا ما انبعتت'), findsOneWidget);
    await tester.tap(find.text('اطلع'));
    await tester.pumpAndSettle();
    expect(find.text('home'), findsOneWidget);
    expect(await PapersDraft.note(PapersDraft.driver), isNull);
  });

  testWidgets('waiting: replaced from the start with one press', (
    tester,
  ) async {
    service.page = papersPage('waiting', submission: sentPapers('waiting'));
    await open(tester);
    expect(find.text('مراجعة الفريق'), findsOneWidget);
    expect(find.textContaining('12/08/2099'), findsOneWidget);
    await tap(tester, 'papersShow:licenceBack');
    expect(find.byType(InteractiveViewer), findsOneWidget);
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();
    await tap(tester, 'papersReplace');
    await tap(tester, 'vehicle:ebike');
    await tap(tester, 'papersNext');
    await takePaper(tester, 'identityFront');
    await takePaper(tester, 'identityBack');
    await tap(tester, 'papersSubmit');
    expect(service.submitted.single.vehicleType, 'ebike');
    // Back from «بدّل» with nothing new leads to where it stood.
    await tap(tester, 'papersReplace');
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(key('papersReplace'), findsOneWidget);
  });

  testWidgets('refused: why, and again straight to the pictures', (
    tester,
  ) async {
    service.page = papersPage(
      'refused',
      submission: sentPapers('refused', reason: 'الصورة مش واضحة'),
      due: {'day': '2099-03-10', 'frozen': false},
    );
    await open(tester);
    expect(find.text('السبب: الصورة مش واضحة'), findsOneWidget);
    expect(find.textContaining('10/03/2099'), findsOneWidget);
    await tap(tester, 'papersAgain');
    expect(key('paperTile:licenceFront'), findsOneWidget);
    // The day may be what was refused: it is read again from the new picture.
    expect(find.text('12/08/2099'), findsNothing);
    await takePaper(tester, 'licenceFront');
    await takePaper(tester, 'licenceBack');
    await tap(tester, 'papersSubmit');
    expect(service.submitted, isEmpty);
    await chooseLicenceDay(tester);
    await tap(tester, 'papersSubmit');
    expect(service.submitted.single.vehicleType, 'private_car');
    expect(service.submitted.single.licenceDay, chosenLicenceDay);
    await tester.pumpAndSettle(const Duration(seconds: 11));
  });

  testWidgets('refused for a licence that is over: the day is asked again', (
    tester,
  ) async {
    service.page = papersPage(
      'refused',
      submission: sentPapers('refused', reason: 'خالصة', day: '2020-01-01'),
    );
    await open(tester);
    await tap(tester, 'papersAgain');
    expect(find.text('اختار اليوم'), findsOneWidget);
  });

  testWidgets('accepted: his vehicle, and a refused change beside it', (
    tester,
  ) async {
    service.page = papersPage(
      'complete',
      type: 'public_car',
      licenceDay: '2099-08-12',
    );
    await open(tester);
    expect(find.text('ملفك كامل'), findsOneWidget);
    expect(find.text('المركبة: عمومي'), findsOneWidget);
    expect(key('papersReason'), findsNothing);

    service.page = papersPage(
      'complete',
      type: 'public_car',
      submission: sentPapers('refused', reason: 'مش نفس السيارة'),
    );
    await tester.fling(find.text('ملفك كامل'), const Offset(0, 400), 1500);
    await tester.pumpAndSettle();
    expect(find.text('السبب: مش نفس السيارة'), findsOneWidget);
    expect(find.text('المركبة: عمومي'), findsOneWidget);
    // Another try starts from his file, not from what was refused.
    await tap(tester, 'papersChange');
    expect(
      find.descendant(
        of: key('vehicle:public_car'),
        matching: find.byIcon(Icons.check_circle),
      ),
      findsOneWidget,
    );
  });

  testWidgets('his licence is over: said, and that work comes back with it', (
    tester,
  ) async {
    service.page = papersPage(
      'missing',
      type: 'public_car',
      licenceDay: '2020-08-12',
      licenceOver: true,
      missing: ['driver_license'],
    );
    await open(tester);
    expect(find.textContaining('رخصتك خلصت يوم 12/08/2020'), findsOneWidget);

    // Sent: the orders are still stopped until it is accepted.
    Future<void> refresh(Map<String, dynamic> page) async {
      service.page = page;
      await tester.pumpWidget(const SizedBox());
      await open(tester);
    }

    await refresh(
      papersPage(
        'waiting',
        type: 'public_car',
        licenceDay: '2020-08-12',
        licenceOver: true,
        submission: sentPapers('waiting'),
      ),
    );
    expect(find.textContaining('كمّل شغلك عادي'), findsNothing);
    expect(find.textContaining('بترجع أول ما نقبل'), findsOneWidget);

    // His file has another way in, but the day in it still stops him.
    for (final submission in [null, sentPapers('refused', reason: 'مش هي')]) {
      await refresh(
        papersPage(
          'complete',
          type: 'public_car',
          licenceDay: '2020-08-12',
          licenceOver: true,
          submission: submission,
        ),
      );
      expect(find.textContaining('رخصتك خلصت يوم'), findsOneWidget);
      expect(find.textContaining('الطلبات بتوصلك'), findsNothing);
      expect(find.textContaining('بتضل توصلك'), findsNothing);
      expect(find.text('ابعت الرخصة الجديدة'), findsOneWidget);
    }
  });

  testWidgets('the licence ends within a month: the button sends the new one', (
    tester,
  ) async {
    String inDays(int days) => DateTime.now()
        .add(Duration(days: days))
        .toIso8601String()
        .split('T')[0];
    service.page = papersPage(
      'complete',
      type: 'public_car',
      licenceDay: inDays(20),
    );
    await open(tester);
    expect(find.textContaining('رخصتك قرّبت تخلص'), findsOneWidget);
    await tester.tap(find.text('ابعت الرخصة الجديدة'));
    await tester.pumpAndSettle();
    expect(key('papersPicker'), findsOneWidget);
    expect(find.text('اختار اليوم'), findsOneWidget);

    service.page = papersPage(
      'complete',
      type: 'public_car',
      licenceDay: inDays(60),
    );
    await tester.pumpWidget(const SizedBox());
    await open(tester);
    expect(find.textContaining('رخصتك قرّبت تخلص'), findsNothing);
    expect(find.text('غيّر المركبة أو الوثائق'), findsOneWidget);
  });

  testWidgets('it opens again after a failure', (tester) async {
    service.loadFailure = noInternet;
    await open(tester);
    expect(key('vehiclePicker'), findsNothing);
    service.loadFailure = null;
    await tester.tap(find.text('إعادة المحاولة'));
    await tester.pumpAndSettle();
    expect(key('vehiclePicker'), findsOneWidget);
  });

  testWidgets('his photo is still sent by itself', (tester) async {
    await open(tester);
    await tap(tester, 'papersOthers');
    expect(key('paper_driver_license'), findsNothing);
    await tap(tester, 'paperSend_personal_photo');
    await tester.tap(key('chatPickCamera'));
    await tester.pumpAndSettle();
    expect(service.sent, ['personal_photo']);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(key('vehiclePicker'), findsOneWidget);
  });

  testWidgets('a server from before: every paper by itself, as it was', (
    tester,
  ) async {
    service.page = {
      'papers': papersPage('missing')['papers'],
      'due': {
        'day': '2099-03-10',
        'frozen': false,
        'missing': ['driver_license', 'vehicle_license'],
      },
    };
    await open(tester);
    expect(key('vehiclePicker'), findsNothing);
    expect(
      find.textContaining('الناقص: رخصة القيادة - رخصة المركبة'),
      findsOneWidget,
    );
    await tap(tester, 'paperSend_vehicle_license');
    await tester.tap(key('chatPickCamera'));
    await tester.pumpAndSettle();
    expect(service.sent, ['vehicle_license']);
  });

  testWidgets('Android closed the app behind the camera: he goes on', (
    tester,
  ) async {
    final draft = PapersDraft(scope: PapersDraft.driver, camera: camera)
      ..chooseVehicle('motorcycle');
    await draft.take('licenceFront', ImageSource.camera);
    // The app dies while the second picture is being taken.
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      'driver_papers_draft',
      prefs
          .getString('driver_papers_draft')!
          .replaceFirst('"taking":""', '"taking":"licenceBack"'),
    );
    camera.lostShot = (bytes: onePixel, path: '/pictures/lost.png');
    await open(tester);
    expect(key('papersPicker'), findsOneWidget);
    expect(find.text('من قدّام', findRichText: true), findsNothing);
    expect(find.text('صوّرها من قدّام'), findsNothing);
    expect(find.text('صوّرها من ورا'), findsNothing);
    expect(camera.reopened, ['/pictures/1.png']);
  });

  for (final (size, scale, locale) in [
    (const Size(320, 568), 1.0, const Locale('ar')),
    (const Size(320, 568), 1.3, const Locale('ar')),
    (const Size(320, 640), 2.0, const Locale('ar')),
    (const Size(320, 640), 2.0, const Locale('en')),
    (const Size(400, 850), 1.3, const Locale('en')),
  ]) {
    testWidgets('fits ${size.width} at $scale in $locale', (tester) async {
      final long = 'سبب طويل جداً ' * 15;
      for (final page in [
        papersPage(
          'missing',
          type: 'private_car',
          missing: ['driver_license'],
          due: {'day': '2099-03-10', 'frozen': true},
        ),
        papersPage('waiting', submission: sentPapers('waiting')),
        papersPage('refused', submission: sentPapers('refused', reason: long)),
        papersPage(
          'complete',
          type: 'private_car',
          submission: sentPapers('refused', reason: long),
        ),
      ]) {
        SharedPreferences.setMockInitialValues({});
        service.page = page;
        await tester.pumpWidget(const SizedBox());
        await open(
          tester,
          size: size,
          scale: scale,
          locale: locale,
          themeMode: ThemeMode.dark,
        );
        expect(tester.takeException(), isNull);
      }
      SharedPreferences.setMockInitialValues({});
      service.page = papersPage(
        'complete',
        type: 'private_car',
        licenceDay: '2020-08-12',
        licenceOver: true,
      );
      await tester.pumpWidget(const SizedBox());
      await open(tester, size: size, scale: scale, locale: locale);
      expect(tester.takeException(), isNull);
      await tap(tester, 'papersNewLicence');
      await chooseLicenceDay(tester);
      expect(tester.takeException(), isNull);
      SharedPreferences.setMockInitialValues({});
      service
        ..page = papersPage('missing')
        ..failure = refusal(400, {'code': 'X', 'error': long});
      await tester.pumpWidget(const SizedBox());
      await open(tester, size: size, scale: scale, locale: locale);
      await tap(tester, 'vehicle:ebike');
      await tap(tester, 'papersNext');
      expect(tester.takeException(), isNull);
      await takePaper(tester, 'identityFront');
      await takePaper(tester, 'identityBack');
      await tap(tester, 'papersSubmit');
      expect(key('papersProblem'), findsOneWidget);
      expect(tester.takeException(), isNull);
      // The pictures are still in reach under the words of the failure.
      await tester.ensureVisible(key('paperTile:identityBack'));
      expect(tester.takeException(), isNull);
    });
  }

  test('an older server says nothing about papers', () {
    expect(ProviderStats.fromJson(const {}).papersDue, isNull);
    expect(ProviderStats.fromJson(const {}).papersState, isNull);
    expect(PapersDue.fromJson(const {'day': ''}), isNull);
    expect(DriverPapers.fromJson(null).papers, isEmpty);
    expect(DriverPapers.fromJson(null).choices, isEmpty);
  });

  test('a refusal is in the app language', () {
    final stopped = refusal(409, {'code': 'PAPERS_MISSING', 'error': 'x'});
    expect(ErrorText.forDio(stopped), contains('وثائقي'));
    final over = refusal(400, {'code': 'LICENCE_OVER', 'error': 'خالصة'});
    expect(ErrorText.forDio(over), 'خالصة');
    ErrorText.languageCode = 'en';
    expect(ErrorText.forDio(over), startsWith('This licence is over'));
  });

  test('its notices open the page, others do not', () {
    Widget? page(String type, String title) => NotificationRouter.pageFor(
      type: type,
      orderId: '',
      token: 't',
      title: title,
    );
    for (final title in [
      'لازم تبعت وثائقك من جديد',
      'انقبلت وثائقك',
      'باقي يومين: ناقصك وثائق',
      'رخصتك بتخلص بعد أسبوع',
    ]) {
      expect(page('account_status', title), isA<DriverPapersScreen>());
    }
    expect(page('account_status', 'تم تفعيل حسابك'), isNull);
    expect(page('promo', 'ناقصك وثائق'), isNull);
    // By its name when the server says it, whatever the owner calls it.
    for (final (notice, opens) in [
      ('papers_refused', true),
      ('licence_week', true),
      ('account_active', false),
    ]) {
      final listed = NotificationModel.fromJson({
        'type': 'account_status',
        'title': opens ? 'ابعت الصور مرة ثانية' : 'رخصتك',
        'notice': notice,
      });
      expect(
        NotificationRouter.pageFor(
          type: listed.type,
          orderId: '',
          token: 't',
          title: listed.title,
          notice: listed.notice,
        ),
        opens ? isA<DriverPapersScreen>() : isNull,
      );
    }
    expect(
      isPapersNotice({'type': 'account_status', 'notice': 'papers_refused'}),
      isTrue,
    );
  });

  group('the home', () {
    Future<void> home(WidgetTester tester, Map<String, dynamic> stats) async {
      tester.view.physicalSize = const Size(400, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      harness.api.statsJson = {...harness.api.statsJson, ...stats};
      await tester.pumpWidget(
        harness.app(
          ProviderHomeScreen(user: Ux03Harness.provider, token: 't'),
          themeMode: ThemeMode.light,
          locale: const Locale('ar'),
        ),
      );
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 150));
      }
    }

    testWidgets('no day and nothing said: nothing about papers', (
      tester,
    ) async {
      await home(tester, const {});
      expect(key('driverPapersDue'), findsNothing);
      expect(key('driverPapersState'), findsNothing);
    });

    testWidgets('accepted: nothing about papers', (tester) async {
      await home(tester, const {'papersState': 'complete'});
      expect(key('driverPapersState'), findsNothing);
    });

    testWidgets('stopped for missing papers: said, with the way', (
      tester,
    ) async {
      await home(tester, const {
        'papersDue': {'day': '2027-03-10', 'frozen': true},
        'papersState': 'missing',
      });
      expect(key('driverPapersDue'), findsOneWidget);
      expect(find.textContaining('وقفت عنك الطلبات الجديدة'), findsOneWidget);
      await tester.tap(key('driverPapersDue'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.byType(DriverPapersScreen), findsOneWidget);
    });

    for (final (state, title) in [
      ('missing', 'كمّل ملفك'),
      ('refused', 'لازم تبعت وثائقك من جديد'),
      ('waiting', 'وثائقك عند الفريق'),
    ]) {
      testWidgets('without a day, $state shows its row', (tester) async {
        await home(tester, {'papersState': state});
        expect(key('driverPapersState'), findsOneWidget);
        expect(find.text(title), findsOneWidget);
      });
    }

    for (final (state, words) in [
      ('missing', 'رخصتك خلصت يوم 12/08/2020'),
      ('waiting', 'بترجع أول ما نقبل'),
      ('refused', 'رخصتك خلصت يوم 12/08/2020'),
      ('complete', 'رخصتك خلصت يوم 12/08/2020'),
    ]) {
      testWidgets('stopped for his licence, $state: said', (tester) async {
        await home(tester, {'papersState': state, 'licenceOver': '2020-08-12'});
        expect(key('driverPapersState'), findsOneWidget);
        expect(find.textContaining(words), findsOneWidget);
        expect(find.textContaining('كمّل شغلك عادي'), findsNothing);
      });
    }

    testWidgets('Android closed the app behind the camera: the page opens', (
      tester,
    ) async {
      SharedPreferences.setMockInitialValues({
        'driver_papers_draft':
            '{"scope":"driver","at":${DateTime.now().millisecondsSinceEpoch},'
            '"vehicleType":"ebike","taking":"identityFront","paths":{}}',
      });
      await home(tester, const {});
      expect(find.byType(DriverPapersScreen), findsOneWidget);
    });

    testWidgets('waiting: the day is not asked of him', (tester) async {
      await home(tester, const {
        'papersDue': {'day': '2027-03-10', 'frozen': false},
        'papersState': 'waiting',
      });
      expect(key('driverPapersDue'), findsNothing);
      expect(key('driverPapersState'), findsOneWidget);
    });
  });
}

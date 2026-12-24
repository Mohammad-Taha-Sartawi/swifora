// «وثائقي» (owner 2026-12-24): the driver's papers with their state, sending
// one from the camera or the gallery, and the team's last day.

import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/provider_stats.dart';
import 'package:swifora/screens/driver_papers_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/services/driver_papers_service.dart';
import 'package:swifora/services/error_text.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _paper(
  String kind, {
  bool required = false,
  String state = 'missing',
  List<Map<String, dynamic>> mine = const [],
}) => {
  'kind': kind,
  'label': kind,
  'required': required,
  'state': state,
  'mine': mine,
};

final _page = {
  'papers': [
    _paper('driver_license', required: true, state: 'expired'),
    _paper(
      'identity_document',
      state: 'arrived',
      mine: [
        {
          'id': 'p1',
          'contentType': 'image/jpeg',
          'uploadedAt': '2027-03-01T10:00:00.000Z',
        },
      ],
    ),
    _paper('vehicle_license', required: true),
    // The team's own: arrived, with nothing of his to open.
    _paper('personal_photo', state: 'arrived'),
    _paper('other'),
  ],
  'due': {
    'day': '2027-03-10',
    'frozen': false,
    'missing': ['driver_license', 'vehicle_license'],
  },
};

class _FakeService extends DriverPapersService {
  Map<String, dynamic> page = _page;
  Object? failure;
  final sent = <String>[];

  @override
  Future<DriverPapers> load(String token) async => DriverPapers.fromJson(page);

  @override
  Future<DriverPapers> send(String token, String kind, Uint8List bytes) async {
    sent.add(kind);
    if (failure != null) throw failure!;
    return DriverPapers.fromJson({
      'papers': [_paper(kind, required: true, state: 'arrived')],
      'due': null,
    });
  }
}

void main() {
  late Ux03Harness harness;
  late _FakeService service;
  setUp(() {
    harness = Ux03Harness()..api.reset();
    service = _FakeService();
  });
  tearDown(() => harness.dispose());

  Finder key(String name) => find.byKey(Key(name));
  Finder inside(String kind, String text) =>
      find.descendant(of: key('paper_$kind'), matching: find.text(text));

  Future<void> open(
    WidgetTester tester, {
    Size size = const Size(400, 2000),
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      harness.app(
        DriverPapersScreen(
          token: 't',
          service: service,
          picker: (_) async => (bytes: Uint8List(3), name: 'a.jpg'),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> send(WidgetTester tester, String kind) async {
    await tester.tap(key('paperSend_$kind'));
    await tester.pumpAndSettle();
    await tester.tap(key('chatPickCamera'));
    await tester.pumpAndSettle();
  }

  testWidgets('each paper with its state, and the last day', (tester) async {
    await open(tester);
    expect(inside('driver_license', 'منتهية'), findsOneWidget);
    expect(inside('driver_license', 'مطلوبة'), findsOneWidget);
    expect(inside('identity_document', 'وصلت'), findsOneWidget);
    expect(inside('identity_document', 'بعتها يوم 01/03/2027'), findsOneWidget);
    expect(inside('identity_document', 'بدّلها بصورة جديدة'), findsOneWidget);
    expect(inside('vehicle_license', 'ناقصة'), findsOneWidget);
    expect(inside('personal_photo', 'شوفها'), findsNothing);
    expect(inside('other', 'ناقصة'), findsNothing);
    expect(find.textContaining('10/03/2027'), findsOneWidget);
    expect(
      find.textContaining('الناقص: رخصة القيادة - رخصة المركبة'),
      findsOneWidget,
    );
  });

  testWidgets('a picture is sent and the page shows what is true after', (
    tester,
  ) async {
    await open(tester);
    await send(tester, 'vehicle_license');
    expect(service.sent, ['vehicle_license']);
    expect(inside('vehicle_license', 'وصلت'), findsOneWidget);
    expect(key('papersDueNote'), findsNothing);
  });

  testWidgets('a refused picture says why and changes nothing', (tester) async {
    service.failure = Exception('الملف كبير: الحد 5 ميغابايت.');
    await open(tester);
    await send(tester, 'vehicle_license');
    expect(find.text('الملف كبير: الحد 5 ميغابايت.'), findsOneWidget);
    expect(inside('vehicle_license', 'ناقصة'), findsOneWidget);
  });

  testWidgets('it fits a small phone', (tester) async {
    await open(tester, size: const Size(320, 568));
    expect(tester.takeException(), isNull);
  });

  test('an older server says nothing about papers: no day', () {
    expect(ProviderStats.fromJson(const {}).papersDue, isNull);
    expect(PapersDue.fromJson(const {'day': ''}), isNull);
    expect(DriverPapers.fromJson(null).papers, isEmpty);
  });

  test('the refusal of an offer is said in the app language', () {
    final error = DioException(
      requestOptions: RequestOptions(),
      response: Response(
        requestOptions: RequestOptions(),
        statusCode: 409,
        data: {'code': 'PAPERS_MISSING', 'error': 'x'},
      ),
    );
    expect(ErrorText.forDio(error), contains('وثائقي'));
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

    testWidgets('no day: nothing about papers', (tester) async {
      await home(tester, const {});
      expect(key('driverPapersDue'), findsNothing);
    });

    testWidgets('stopped for missing papers: said, with the way', (
      tester,
    ) async {
      await home(tester, const {
        'papersDue': {'day': '2027-03-10', 'frozen': true},
      });
      expect(key('driverPapersDue'), findsOneWidget);
      expect(find.textContaining('وقفت عنك الطلبات الجديدة'), findsOneWidget);
    });
  });
}

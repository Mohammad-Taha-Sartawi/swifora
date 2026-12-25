// Shared by the tests of the driver's vehicle and its papers: a camera and a
// server of their own, with invented people only.
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:swifora/services/driver_papers_service.dart';
import 'package:swifora/services/papers_draft.dart';
import 'package:swifora/services/vehicle_papers.dart';

/// A real PNG of one pixel.
final onePixel = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
);

class FakeCamera extends PapersCamera {
  FakeCamera();

  Uint8List bytes = onePixel;
  Object? failure;
  bool cancelled = false;
  PaperShot? lostShot;
  final sources = <ImageSource>[];
  final reopened = <String>[];

  @override
  Future<PaperShot?> take(ImageSource source) async {
    sources.add(source);
    if (failure case final failure?) throw failure;
    return cancelled
        ? null
        : (bytes: bytes, path: '/pictures/${sources.length}.png');
  }

  @override
  Future<PaperShot?> lost() async => lostShot;

  @override
  Future<PaperShot?> reopen(String path) async {
    reopened.add(path);
    return (bytes: bytes, path: path);
  }
}

const _bothWays = [
  {
    'way': 'licence',
    'parts': ['licenceFront', 'licenceBack'],
    'licenceDay': true,
  },
  {
    'way': 'identity',
    'parts': ['identityFront', 'identityBack', 'vehicleLicence'],
    'licenceDay': false,
  },
];

/// The server's page (contract: GET /users/papers?form=1).
Map<String, dynamic> papersPage(
  String state, {
  String type = '',
  Map<String, dynamic>? submission,
  Map<String, dynamic>? due,
  List<String> missing = const ['vehicle_type'],
  String licenceDay = '',
  bool licenceOver = false,
  List<Object?> licenceParts = const ['licenceFront', 'licenceBack'],
}) => {
  'state': state,
  'vehicle': {
    'type': type,
    'label': type,
    'licenceDay': licenceDay,
    'licenceOver': licenceOver,
  },
  'missing': state == 'complete' ? <String>[] : missing,
  'submission': submission,
  'choices': [
    for (final type in ['public_car', 'private_car', 'motorcycle'])
      {
        'vehicleType': type,
        'ways': [
          {..._bothWays.first, 'parts': licenceParts},
          _bothWays.last,
        ],
      },
    {
      'vehicleType': 'ebike',
      'ways': [
        {
          'way': 'identity',
          'parts': ['identityFront', 'identityBack'],
          'licenceDay': false,
        },
      ],
    },
  ],
  'papers': [
    for (final kind in [
      'driver_license',
      'identity_document',
      'vehicle_license',
      'personal_photo',
      'other',
    ])
      {
        'kind': kind,
        'label': kind,
        'required': false,
        'state': 'missing',
        'mine': <Object>[],
      },
  ],
  'due': due,
};

Map<String, dynamic> sentPapers(
  String status, {
  String type = 'private_car',
  String reason = '',
  String day = '2099-08-12',
}) => {
  'id': 's1',
  'status': status,
  'vehicleType': type,
  'way': 'licence',
  'licenceDay': day,
  'reason': reason,
  'pictures': [
    {'id': 'a', 'part': 'licenceFront', 'contentType': 'image/png'},
    {'id': 'b', 'part': 'licenceBack', 'contentType': 'image/png'},
  ],
};

/// What a request carried: its JSON, or a form (its texts, with the sign-up's
/// JSON opened, and the names of its files under `files`).
Map<String, dynamic> sentBody(RequestOptions options, List<int> bytes) {
  final boundary = RegExp(
    r'boundary=(\S+)',
  ).firstMatch('${options.headers[Headers.contentTypeHeader]}')?.group(1);
  if (boundary == null) {
    return Map<String, dynamic>.from(jsonDecode(utf8.decode(bytes)) as Map);
  }
  final body = <String, dynamic>{'files': <String>[]};
  for (final piece in latin1.decode(bytes).split('--$boundary')) {
    final name = RegExp(
      'name="([^"]+)"(; filename=)?',
      caseSensitive: false,
    ).firstMatch(piece);
    if (name == null) continue;
    if (name.group(2) != null) {
      (body['files'] as List<String>).add(name.group(1)!);
      continue;
    }
    final text = utf8.decode(
      latin1.encode(piece.substring(piece.indexOf('\r\n\r\n') + 4).trimRight()),
    );
    if (name.group(1) == 'signup') {
      body.addAll(jsonDecode(text) as Map<String, dynamic>);
    } else {
      body[name.group(1)!] = text;
    }
  }
  return body;
}

/// A refusal of the server.
DioException refusal(int status, Map<String, Object?> body) => DioException(
  requestOptions: RequestOptions(),
  type: DioExceptionType.badResponse,
  response: Response(
    requestOptions: RequestOptions(),
    statusCode: status,
    data: body,
  ),
);

DioException get noInternet => DioException(
  requestOptions: RequestOptions(),
  type: DioExceptionType.connectionError,
);

class FakePapersService extends DriverPapersService {
  Map<String, dynamic> page = papersPage('missing');
  Object? loadFailure;
  Object? failure;

  /// Held until completed, to look at the page while it sends.
  Completer<void>? hold;
  void Function(double)? progress;
  CancelToken? cancel;
  final submitted = <VehiclePapers>[];
  final sent = <String>[];
  int loads = 0;

  @override
  Future<DriverPapers> load(String token) async {
    loads++;
    if (loadFailure case final failure?) throw failure;
    return DriverPapers.fromJson(page);
  }

  @override
  Future<DriverPapers> submit(
    String token,
    VehiclePapers papers, {
    void Function(double)? onProgress,
    CancelToken? cancel,
  }) async {
    submitted.add(papers);
    progress = onProgress;
    this.cancel = cancel;
    await hold?.future;
    if (failure case final failure?) throw failure;
    page = papersPage(
      'waiting',
      type: '${page['vehicle']['type']}',
      submission: sentPapers('waiting', type: papers.vehicleType),
    );
    return DriverPapers.fromJson(page);
  }

  @override
  Future<DriverPapers> send(String token, String kind, Uint8List bytes) async {
    sent.add(kind);
    if (failure case final failure?) throw failure;
    return DriverPapers.fromJson(page);
  }

  @override
  Future<Uint8List> picture(String token, String id) async => onePixel;
}

Future<void> chooseVehicle(WidgetTester tester, String type) async {
  final card = find.byKey(Key('vehicle:$type'));
  await tester.ensureVisible(card);
  await tester.pumpAndSettle();
  await tester.tap(card);
  await tester.pumpAndSettle();
}

/// Photographs [part] with the camera.
Future<void> takePaper(WidgetTester tester, String part) async {
  final tile = find.byKey(Key('paperTile:$part'));
  await tester.ensureVisible(tile);
  await tester.pumpAndSettle();
  await tester.tap(tile);
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('chatPickCamera')));
  await tester.pumpAndSettle();
}

/// Two years from now.
String get chosenLicenceDay => '${DateTime.now().year + 2}-08-15';

/// One of the three numbers of the licence's day: `day`, `month`, `year`.
Future<void> chooseDayPart(WidgetTester tester, String part, int value) async {
  await tester.ensureVisible(find.byKey(Key('licenceDay:$part')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(Key('licenceDay:$part')));
  await tester.pumpAndSettle();
  // The list opens at what is chosen already. Its closed field holds the same
  // items out of sight.
  final list = find.byType(Scrollable).last;
  final item = find.descendant(
    of: list,
    matching: find.byKey(Key('licenceDay:$part:$value')),
  );
  await tester.drag(list, const Offset(0, 3000));
  await tester.pumpAndSettle();
  await tester.scrollUntilVisible(item, 100, scrollable: list);
  await tester.pumpAndSettle();
  // Its row takes the press, not the item itself.
  await tester.tap(item, warnIfMissed: false);
  await tester.pumpAndSettle();
}

/// Chooses [chosenLicenceDay].
Future<void> chooseLicenceDay(WidgetTester tester) async {
  final row = find.byKey(const Key('papersLicenceDay'));
  await tester.ensureVisible(row);
  await tester.pumpAndSettle();
  await tester.tap(row);
  await tester.pumpAndSettle();
  await chooseDayPart(tester, 'day', 15);
  await chooseDayPart(tester, 'month', 8);
  await chooseDayPart(tester, 'year', DateTime.now().year + 2);
  await tester.tap(find.byKey(const Key('licenceDayOk')));
  await tester.pumpAndSettle();
}

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

/// One of the two ways to prove a vehicle: his own licence, or his ID with
/// the vehicle's licence. [parts]: the pictures it takes, by the names the
/// server reads them under.
class PaperWay {
  const PaperWay({
    required this.way,
    required this.parts,
    this.licenceDay = false,
  });

  static const licence = 'licence';
  static const identity = 'identity';

  final String way;
  final List<String> parts;

  /// The day the licence ends is sent with it.
  final bool licenceDay;

  factory PaperWay.fromJson(Map<dynamic, dynamic> json) => PaperWay(
    way: json['way']?.toString() ?? '',
    parts: [for (final part in json['parts'] as List? ?? const []) '$part'],
    licenceDay: json['licenceDay'] == true,
  );
}

/// A vehicle the driver may choose, with its ways.
class VehicleChoice {
  const VehicleChoice({required this.vehicleType, required this.ways});

  final String vehicleType;
  final List<PaperWay> ways;

  static const _bothWays = [
    PaperWay(
      way: PaperWay.licence,
      parts: ['licenceFront', 'licenceBack'],
      licenceDay: true,
    ),
    PaperWay(
      way: PaperWay.identity,
      parts: ['identityFront', 'identityBack', 'vehicleLicence'],
    ),
  ];

  /// The server's rule (its services/vehiclePapers.js), for the sign-up:
  /// there is no session yet to ask for it with.
  static const standard = [
    VehicleChoice(vehicleType: 'public_car', ways: _bothWays),
    VehicleChoice(vehicleType: 'private_car', ways: _bothWays),
    VehicleChoice(vehicleType: 'motorcycle', ways: _bothWays),
    VehicleChoice(
      vehicleType: 'ebike',
      ways: [
        PaperWay(
          way: PaperWay.identity,
          parts: ['identityFront', 'identityBack'],
        ),
      ],
    ),
  ];

  /// Those this app has words and pictures for; a later server may know more.
  static bool knows(Object? vehicleType) =>
      standard.any((choice) => choice.vehicleType == vehicleType);

  static List<VehicleChoice> listFrom(Object? json) => [
    for (final choice in (json is List ? json : const []).whereType<Map>())
      if (knows(choice['vehicleType']))
        VehicleChoice(
          vehicleType: choice['vehicleType'].toString(),
          ways: [
            for (final way
                in (choice['ways'] as List? ?? const []).whereType<Map>())
              PaperWay.fromJson(way),
          ],
        ),
  ];
}

/// Where the driver's vehicle and its papers stand, as the server says it.
enum PapersState {
  missing,
  waiting,
  refused,
  complete;

  /// Null from a server that does not say it.
  static PapersState? of(Object? value) => values.asNameMap()[value];
}

/// A picture of what he sent, while the team has not decided on it.
class SentPicture {
  const SentPicture({required this.id, required this.part});

  final String id;
  final String part;
}

/// What he sent last: it waits, or was decided on.
class PapersSubmission {
  const PapersSubmission({
    required this.status,
    this.vehicleType = '',
    this.way = '',
    this.licenceDay = '',
    this.reason = '',
    this.pictures = const [],
  });

  /// waiting, accepted or refused.
  final String status;
  final String vehicleType;
  final String way;
  final String licenceDay;

  /// Why the team refused it.
  final String reason;
  final List<SentPicture> pictures;

  bool get refused => status == 'refused';

  static PapersSubmission? fromJson(Object? json) {
    if (json is! Map) return null;
    return PapersSubmission(
      status: json['status']?.toString() ?? '',
      vehicleType: json['vehicleType']?.toString() ?? '',
      way: json['way']?.toString() ?? '',
      licenceDay: json['licenceDay']?.toString() ?? '',
      reason: json['reason']?.toString() ?? '',
      pictures: [
        for (final picture
            in (json['pictures'] as List? ?? const []).whereType<Map>())
          SentPicture(
            id: picture['id']?.toString() ?? '',
            part: picture['part']?.toString() ?? '',
          ),
      ],
    );
  }
}

/// The vehicle and its papers as they are sent: in one form, so that all of
/// it arrives or none (the owner, 2026-12-25).
class VehiclePapers {
  const VehiclePapers({
    required this.vehicleType,
    required this.way,
    this.licenceDay = '',
    required this.pictures,
  });

  final String vehicleType;
  final String way;

  /// YYYY-MM-DD, or empty for a way without it.
  final String licenceDay;

  /// The bytes of each picture, by its part.
  final Map<String, Uint8List> pictures;

  /// What a refusal of the server is about: the picture it names ([part]),
  /// or the day of the licence.
  static String problemPart(Object? code, Object? part) =>
      const {'LICENCE_OVER', 'LICENCE_DAY_REQUIRED'}.contains(code)
      ? 'licenceDay'
      : part?.toString() ?? '';

  /// A new form each time: a form that was sent cannot be sent again.
  /// [signup]: the sign-up it goes with, as the JSON of a sign-up without
  /// papers.
  FormData toForm({Map<String, dynamic>? signup}) => FormData.fromMap({
    if (signup != null) 'signup': jsonEncode(signup),
    'vehicleType': vehicleType,
    'way': way,
    if (licenceDay.isNotEmpty) 'licenceDay': licenceDay,
    for (final MapEntry(key: part, value: bytes) in pictures.entries)
      part: paperFile(bytes),
  });
}

/// Three pictures over a weak network take longer than any other request,
/// but not for ever.
const papersSendTimeout = Duration(minutes: 5);

/// [papersSendTimeout] on a request. A browser counts the sending in the wait
/// for the answer too, so there it gets the same time.
Options papersOptions({Map<String, dynamic>? headers}) => Options(
  headers: headers,
  sendTimeout: papersSendTimeout,
  receiveTimeout: kIsWeb ? papersSendTimeout : null,
);

/// [onProgress] gets how much was sent, from 0 to 1.
ProgressCallback? papersProgress(void Function(double)? onProgress) =>
    onProgress == null
    ? null
    : (sent, total) {
        if (total > 0) onProgress((sent / total).clamp(0, 1).toDouble());
      };

bool isPng(Uint8List bytes) =>
    bytes.length > 2 &&
    bytes[0] == 0x89 &&
    bytes[1] == 0x50 &&
    bytes[2] == 0x4E;

bool isJpeg(Uint8List bytes) =>
    bytes.length > 2 &&
    bytes[0] == 0xFF &&
    bytes[1] == 0xD8 &&
    bytes[2] == 0xFF;

/// The picture [bytes] as a file of a form.
MultipartFile paperFile(Uint8List bytes) {
  // Named by its content: a gallery may name a PNG «.jpg», and the server
  // refuses a file that is not what it says.
  final type = isPng(bytes) ? 'png' : 'jpeg';
  // In pieces, so that the progress moves within a picture.
  const piece = 64 * 1024;
  return MultipartFile.fromStream(
    () => Stream.fromIterable([
      for (var at = 0; at < bytes.length; at += piece)
        Uint8List.sublistView(bytes, at, math.min(at + piece, bytes.length)),
    ]),
    bytes.length,
    filename: 'paper.$type',
    contentType: DioMediaType('image', type),
  );
}

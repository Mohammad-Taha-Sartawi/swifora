import 'dart:async';
import 'dart:convert';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'vehicle_papers.dart';

/// A picture of a paper: its bytes, and where the phone keeps it for now
/// ('' in the web copy).
typedef PaperShot = ({Uint8List bytes, String path});

/// Why a picture could not be taken.
enum PaperTrouble { permission, noCamera, notPicture, failed }

class PaperTroubleException implements Exception {
  const PaperTroubleException(this.trouble);

  final PaperTrouble trouble;
}

/// The phone's camera and gallery. Tests give their own.
class PapersCamera {
  const PapersCamera();

  /// Null when the driver changed his mind.
  Future<PaperShot?> take(ImageSource source) async {
    // Large enough to read what is written on a card, small enough that
    // three of them go over a weak network.
    final file = await ImagePicker().pickImage(
      source: source,
      maxWidth: 2000,
      maxHeight: 2000,
      imageQuality: 82,
    );
    return file == null ? null : _read(file);
  }

  /// The picture taken while Android closed the app behind the camera.
  Future<PaperShot?> lost() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return null;
    final file = (await ImagePicker().retrieveLostData()).files?.firstOrNull;
    return file == null ? null : _read(file);
  }

  /// A picture taken before the app was closed, while the phone has it.
  Future<PaperShot?> reopen(String path) => _read(XFile(path));

  Future<PaperShot> _read(XFile file) async =>
      (bytes: await file.readAsBytes(), path: kIsWeb ? '' : file.path);
}

/// The most the server takes for one picture.
const maxPaperBytes = 5 * 1024 * 1024;

/// [bytes] as the server takes them: a JPG or PNG up to 5 MB. Another kind of
/// picture, or a larger one, is drawn again smaller; null when it is no
/// picture at all.
Future<Uint8List?> fitPaper(Uint8List bytes) async {
  if ((isJpeg(bytes) || isPng(bytes)) && bytes.length <= maxPaperBytes) {
    return bytes;
  }
  try {
    for (final longest in const [2000, 1400, 1000]) {
      final codec = await ui.instantiateImageCodecWithSize(
        await ui.ImmutableBuffer.fromUint8List(bytes),
        getTargetSize: (width, height) {
          final scale = longest / (width > height ? width : height);
          return scale >= 1
              ? const ui.TargetImageSize()
              : ui.TargetImageSize(
                  width: (width * scale).round(),
                  height: (height * scale).round(),
                );
        },
      );
      final image = (await codec.getNextFrame()).image;
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      codec.dispose();
      if (data != null && data.lengthInBytes <= maxPaperBytes) {
        return data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes);
      }
    }
  } catch (_) {
    // Not something this phone can open.
  }
  return null;
}

/// What the driver has chosen and photographed and not sent yet, on his page
/// and in the sign-up.
///
/// Changing the vehicle or the way keeps every picture: he may come back to
/// it. A note of it stays on the phone (the choices and where the pictures
/// are, not the pictures), because Android may close the app while the camera
/// is open: [restore] brings it back.
class PapersDraft extends ChangeNotifier {
  PapersDraft({required this.scope, this.camera = const PapersCamera()});

  /// Who the note is for: the signed-in driver, or a new one.
  static const driver = 'driver';
  static const signup = 'signup';

  final String scope;
  final PapersCamera camera;

  String _vehicleType = '';
  String _way = '';
  String _licenceDay = '';
  final Map<String, PaperShot> _shots = {};
  bool _closed = false;

  /// What the server said about one picture ([problemPart]) or the day of
  /// the licence (`licenceDay`), until it is changed.
  String problem = '';
  String problemPart = '';

  /// What else the note keeps: the sign-up's own fields.
  Map<String, Object?> Function()? also;

  String get vehicleType => _vehicleType;

  /// YYYY-MM-DD.
  String get licenceDay => _licenceDay;
  Uint8List? picture(String part) => _shots[part]?.bytes;
  bool get hasPictures => _shots.isNotEmpty;

  /// The way chosen among those of the vehicle: the first until he picks.
  PaperWay? wayIn(List<VehicleChoice> choices) {
    final ways = waysIn(choices);
    return ways.where((way) => way.way == _way).firstOrNull ?? ways.firstOrNull;
  }

  List<PaperWay> waysIn(List<VehicleChoice> choices) =>
      choices
          .where((choice) => choice.vehicleType == _vehicleType)
          .firstOrNull
          ?.ways ??
      const [];

  void chooseVehicle(String vehicleType) => _change(() {
    _vehicleType = vehicleType;
  });

  void chooseWay(String way) => _change(() => _way = way);

  void chooseLicenceDay(DateTime day) => _change(() {
    _licenceDay = day.toIso8601String().substring(0, 10);
    if (problemPart == 'licenceDay') _noProblem();
  });

  /// Starts from what he sent before, or from what his file says.
  void startFrom({String vehicleType = '', String way = '', String day = ''}) {
    if (_vehicleType.isEmpty) _vehicleType = vehicleType;
    if (_way.isEmpty) _way = way;
    if (_licenceDay.isEmpty) _licenceDay = day;
    _tell();
  }

  /// Takes the picture of [part]; false when he changed his mind. Throws
  /// [PaperTroubleException].
  Future<bool> take(String part, ImageSource source) async {
    await _keep(taking: part);
    try {
      final shot = await camera.take(source);
      if (shot == null) return false;
      return await _put(part, shot);
    } on PlatformException catch (error) {
      // A second press while the camera was opening.
      if (const {'already_active', 'multiple_request'}.contains(error.code)) {
        return false;
      }
      throw PaperTroubleException(switch (error.code) {
        'camera_access_denied' ||
        'camera_access_restricted' ||
        'photo_access_denied' ||
        'photo_access_restricted' => PaperTrouble.permission,
        'no_available_camera' => PaperTrouble.noCamera,
        _ => PaperTrouble.failed,
      });
    } on PaperTroubleException {
      rethrow;
    } catch (_) {
      throw const PaperTroubleException(PaperTrouble.failed);
    } finally {
      await _keep();
    }
  }

  Future<bool> _put(String part, PaperShot shot) async {
    final bytes = await fitPaper(shot.bytes);
    if (bytes == null) {
      throw const PaperTroubleException(PaperTrouble.notPicture);
    }
    _shots[part] = (bytes: bytes, path: shot.path);
    if (problemPart == part) _noProblem();
    _tell();
    return true;
  }

  void _noProblem() {
    problem = '';
    problemPart = '';
  }

  void setProblem(String text, {String part = ''}) {
    problem = text;
    problemPart = part;
    _tell();
  }

  /// All of it as it is sent, once nothing is missing.
  VehiclePapers papersIn(List<VehicleChoice> choices) {
    final way = wayIn(choices)!;
    return VehiclePapers(
      vehicleType: _vehicleType,
      way: way.way,
      licenceDay: way.licenceDay ? _licenceDay : '',
      pictures: {for (final part in way.parts) part: _shots[part]!.bytes},
    );
  }

  /// Sent, or left on purpose: nothing of it stays, on the phone either.
  Future<void> clear() async {
    _vehicleType = '';
    _way = '';
    _licenceDay = '';
    _shots.clear();
    _noProblem();
    _tell();
    await forget();
  }

  // ---- The note on the phone ----------------------------------------------

  static const _noteKey = 'driver_papers_draft';

  /// A note older than this is of another day's try.
  static const _noteAge = Duration(hours: 1);

  /// The note of [scope], or null. `taking`: the picture that was being taken
  /// when the app was closed.
  static Future<Map<String, dynamic>?> note(String scope) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final text = prefs.getString(_noteKey);
      if (text == null) return null;
      final note = jsonDecode(text) as Map<String, dynamic>;
      final at = DateTime.fromMillisecondsSinceEpoch(note['at'] as int);
      if (DateTime.now().difference(at) > _noteAge) {
        await prefs.remove(_noteKey);
        return null;
      }
      return note['scope'] == scope ? note : null;
    } catch (_) {
      return null;
    }
  }

  static Future<void> forget() async {
    try {
      await (await SharedPreferences.getInstance()).remove(_noteKey);
    } catch (_) {}
  }

  Future<void> _keep({String taking = ''}) async {
    if (_closed) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      if (_closed) return;
      await prefs.setString(
        _noteKey,
        jsonEncode({
          'scope': scope,
          'at': DateTime.now().millisecondsSinceEpoch,
          'vehicleType': _vehicleType,
          'way': _way,
          'licenceDay': _licenceDay,
          'taking': taking,
          'paths': {
            for (final MapEntry(key: part, value: shot) in _shots.entries)
              if (shot.path.isNotEmpty) part: shot.path,
          },
          'also': also?.call(),
        }),
      );
    } catch (_) {
      // Without the note the page still works; only a closed app loses it.
    }
  }

  /// Brings back what was there when the app was closed, with the picture
  /// that was being taken. Answers the note, or null when there is none.
  Future<Map<String, dynamic>?> restore() async {
    final kept = await note(scope);
    if (kept == null || _closed) return null;
    _vehicleType = kept['vehicleType']?.toString() ?? '';
    _way = kept['way']?.toString() ?? '';
    _licenceDay = kept['licenceDay']?.toString() ?? '';
    final paths = kept['paths'];
    if (paths is Map) {
      for (final MapEntry(key: part, value: path) in paths.entries) {
        await _bring('$part', () => camera.reopen('$path'));
      }
    }
    final taking = kept['taking']?.toString() ?? '';
    if (taking.isNotEmpty) await _bring(taking, camera.lost);
    await _keep();
    _tell();
    return kept;
  }

  Future<void> _bring(String part, Future<PaperShot?> Function() read) async {
    try {
      final shot = await read();
      if (shot != null) await _put(part, shot);
    } catch (_) {
      // The phone cleaned it up: he takes that one again.
    }
  }

  void _change(VoidCallback change) {
    change();
    _tell();
    unawaited(_keep());
  }

  void _tell() {
    if (!_closed) notifyListeners();
  }

  @override
  void dispose() {
    _closed = true;
    super.dispose();
  }
}

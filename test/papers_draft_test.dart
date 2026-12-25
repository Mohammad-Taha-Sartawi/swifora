// What a driver chose and photographed, before it is sent: kept through a
// closed app, fitted to what the server takes, and gone when it should be.
import 'dart:ui';
import 'dart:ui' as ui;

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/services/papers_draft.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/vehicle_papers.dart';

import 'papers_test_kit.dart';

class _Vault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;

  @override
  Future<void> write(String key, String value) async {}

  @override
  Future<void> delete(String key) async {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late FakeCamera camera;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    camera = FakeCamera();
  });

  PapersDraft draft([String scope = PapersDraft.driver]) =>
      PapersDraft(scope: scope, camera: camera);

  test('another vehicle or way keeps the pictures', () async {
    final papers = draft()..chooseVehicle('private_car');
    await papers.take('licenceFront', ImageSource.gallery);
    papers
      ..chooseWay(PaperWay.identity)
      ..chooseVehicle('ebike');
    expect(papers.wayIn(VehicleChoice.standard)!.parts, [
      'identityFront',
      'identityBack',
    ]);
    expect(papers.picture('licenceFront'), isNotNull);
  });

  test('the note comes back to its own page only', () async {
    final before = draft(PapersDraft.signup)
      ..also = (() => {'name': 'سامر المثال'})
      ..chooseVehicle('public_car');
    await before.take('licenceFront', ImageSource.camera);
    expect(await draft().restore(), isNull);
    final after = draft(PapersDraft.signup);
    final note = await after.restore();
    expect(note!['also'], {'name': 'سامر المثال'});
    expect(after.vehicleType, 'public_car');
    expect(after.picture('licenceFront'), isNotNull);
  });

  test('the note has where the pictures are, never the pictures', () async {
    final papers = draft()..chooseVehicle('public_car');
    await papers.take('licenceFront', ImageSource.camera);
    final text = (await SharedPreferences.getInstance()).getString(
      'driver_papers_draft',
    )!;
    expect(text, contains('/pictures/1.png'));
    expect(text.length, lessThan(400));
  });

  test('an old note is not brought back', () async {
    SharedPreferences.setMockInitialValues({
      'driver_papers_draft':
          '{"scope":"driver","at":1,"vehicleType":"ebike","taking":"x"}',
    });
    expect(await PapersDraft.note(PapersDraft.driver), isNull);
  });

  test('signing out forgets it', () async {
    draft().chooseVehicle('ebike');
    await pumpEventQueue();
    expect(await PapersDraft.note(PapersDraft.driver), isNotNull);
    await SessionStorage(vault: _Vault()).clear();
    expect(await PapersDraft.note(PapersDraft.driver), isNull);
  });

  test('a refused permission, no camera and a second press', () async {
    Future<Object?> trouble(String code) async {
      camera.failure = PlatformException(code: code);
      try {
        return await draft().take('licenceFront', ImageSource.camera);
      } on PaperTroubleException catch (error) {
        return error.trouble;
      }
    }

    expect(await trouble('camera_access_denied'), PaperTrouble.permission);
    expect(await trouble('photo_access_denied'), PaperTrouble.permission);
    expect(await trouble('no_available_camera'), PaperTrouble.noCamera);
    expect(await trouble('something'), PaperTrouble.failed);
    expect(await trouble('already_active'), isFalse);
  });

  testWidgets('a very large picture is made to fit; no picture is refused', (
    tester,
  ) async {
    await tester.runAsync(() async {
      final recorder = ui.PictureRecorder();
      Canvas(recorder).drawColor(const Color(0xFF336699), BlendMode.src);
      final image = await recorder.endRecording().toImage(3000, 1500);
      final png = (await image.toByteData(
        format: ui.ImageByteFormat.png,
      ))!.buffer.asUint8List();
      // Over the server's limit: bytes after a PNG's end are ignored.
      final large = Uint8List(maxPaperBytes + 1)..setAll(0, png);
      final fitted = (await fitPaper(large))!;
      expect(fitted.length, lessThan(maxPaperBytes));
      final codec = await ui.instantiateImageCodec(fitted);
      final frame = (await codec.getNextFrame()).image;
      expect((frame.width, frame.height), (2000, 1000));
      expect(await fitPaper(Uint8List.fromList([1, 2, 3, 4])), isNull);
    });
  });

  test('the form: the sign-up inside it, each picture under its part', () {
    final form = VehiclePapers(
      vehicleType: 'private_car',
      way: PaperWay.licence,
      licenceDay: '2099-08-12',
      pictures: {'licenceFront': onePixel, 'licenceBack': onePixel},
    ).toForm(signup: {'fullName': 'سامر المثال'});
    expect(Map.fromEntries(form.fields), {
      'signup': '{"fullName":"سامر المثال"}',
      'vehicleType': 'private_car',
      'way': 'licence',
      'licenceDay': '2099-08-12',
    });
    expect(form.files.map((file) => file.key), ['licenceFront', 'licenceBack']);
    expect('${form.files.first.value.contentType}', 'image/png');
    expect(form.files.first.value.filename, 'paper.png');
  });
}

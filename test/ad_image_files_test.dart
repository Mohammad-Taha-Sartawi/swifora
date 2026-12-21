// The home banner's pictures kept on the phone (the owner, 2026-12-21: each
// slide waited for its picture every time the app opened).
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/ad_image_files.dart';

/// Answers every picture request with a few bytes (or 404 for /missing).
class _Pictures implements HttpClientAdapter {
  final asked = <String>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    asked.add(options.uri.path);
    if (options.uri.path.contains('missing')) {
      return ResponseBody.fromBytes(const [], 404);
    }
    return ResponseBody.fromBytes(
      Uint8List.fromList(options.uri.path.codeUnits),
      200,
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  late Directory dir;
  late _Pictures net;
  late DiskAdImageFiles files;

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('ad_images_test');
    net = _Pictures();
    files = DiskAdImageFiles(
      dio: Dio()..httpClientAdapter = net,
      folder: () async => Directory('${dir.path}/ad_images'),
    );
  });

  tearDown(() async {
    if (await dir.exists()) await dir.delete(recursive: true);
  });

  const a = 'https://api.swifora.com/uploads/ads/a.jpg';
  const b = 'https://api.swifora.com/uploads/ads/b.jpg';

  test('saves each picture once and answers with its file', () async {
    expect(files.localPath(a), isNull);
    await files.keep([a, b]);
    expect(
      await File(files.localPath(a)!).readAsString(),
      '/uploads/ads/a.jpg',
    );
    expect(files.localPath(b), isNotNull);

    // The app opens again: the files are found, nothing is downloaded.
    final again = DiskAdImageFiles(
      dio: Dio()..httpClientAdapter = net,
      folder: () async => Directory('${dir.path}/ad_images'),
    );
    net.asked.clear();
    await again.keep([a, b]);
    expect(net.asked, isEmpty);
    expect(again.localPath(a), files.localPath(a));
  });

  test('pictures of ads no longer shown are removed', () async {
    await files.keep([a, b]);
    final oldB = files.localPath(b)!;
    await files.keep([a]);
    expect(files.localPath(b), isNull);
    expect(await File(oldB).exists(), isFalse);
    expect(await File(files.localPath(a)!).exists(), isTrue);
  });

  test('a picture that fails stays on the network; no half files', () async {
    const missing = 'https://api.swifora.com/uploads/ads/missing.jpg';
    await files.keep([missing, a]);
    expect(files.localPath(missing), isNull);
    expect(files.localPath(a), isNotNull);
    final left = Directory(
      '${dir.path}/ad_images',
    ).listSync().map((e) => e.path);
    expect(left.where((p) => p.endsWith('.part')), isEmpty);
  });

  test('no folder (tests, a full disk): nothing breaks', () async {
    final broken = DiskAdImageFiles(
      dio: Dio()..httpClientAdapter = net,
      folder: () async => throw const FileSystemException('no room'),
    );
    await broken.keep([a]);
    expect(broken.localPath(a), isNull);
  });

  test('the same address always gives the same file name', () {
    expect(DiskAdImageFiles.fileNameFor(a), DiskAdImageFiles.fileNameFor(a));
    expect(
      DiskAdImageFiles.fileNameFor(a),
      isNot(DiskAdImageFiles.fileNameFor(b)),
    );
  });
}

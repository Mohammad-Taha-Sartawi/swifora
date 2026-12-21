import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';

/// The home banner's pictures kept on the phone (the owner, 2026-12-21: each
/// slide waited for its picture, every time the app opened).
///
/// [keep] downloads the pictures of the ads on show and removes the ones of
/// ads no longer shown; [localPath] then answers at once with the saved file,
/// so the banner draws it without waiting for the network.
abstract class AdImageFiles {
  const AdImageFiles();

  /// The phone's own store, or nothing on the web (the browser keeps the
  /// pictures there).
  static final AdImageFiles instance = kIsWeb
      ? const NoAdImageFiles()
      : DiskAdImageFiles();

  /// The saved file for [url], or null while it is not saved.
  String? localPath(String url);

  /// Saves the pictures of [urls] that are missing and drops the others.
  /// Never throws: a picture that could not be saved is simply loaded from
  /// the network as before.
  Future<void> keep(List<String> urls);
}

class NoAdImageFiles extends AdImageFiles {
  const NoAdImageFiles();

  @override
  String? localPath(String url) => null;

  @override
  Future<void> keep(List<String> urls) async {}
}

class DiskAdImageFiles extends AdImageFiles {
  DiskAdImageFiles({Dio? dio, Future<Directory> Function()? folder})
    : _dio = dio ?? Dio(),
      _folder = folder ?? _defaultFolder;

  final Dio _dio;
  final Future<Directory> Function() _folder;
  final Map<String, String> _ready = {};
  Directory? _dir;
  Future<void>? _running;

  /// A picture larger than this is left to the network.
  static const maxBytes = 6 * 1024 * 1024;

  static Future<Directory> _defaultFolder() async {
    final base = await getApplicationSupportDirectory();
    return Directory('${base.path}${Platform.pathSeparator}ad_images');
  }

  /// The file name of [url]: the same address always gives the same file.
  static String fileNameFor(String url) =>
      '${sha1.convert(utf8.encode(url)).toString()}.img';

  @override
  String? localPath(String url) => _ready[url];

  @override
  Future<void> keep(List<String> urls) async {
    // One pass at a time: a refresh during a download waits for it.
    final previous = _running;
    if (previous != null) await previous;
    final run = _keep(urls.where((url) => url.isNotEmpty).toSet().toList());
    _running = run;
    try {
      await run;
    } finally {
      if (identical(_running, run)) _running = null;
    }
  }

  Future<void> _keep(List<String> urls) async {
    try {
      final dir = _dir ??= await _folder();
      if (!await dir.exists()) await dir.create(recursive: true);
      final wanted = {for (final url in urls) fileNameFor(url): url};

      // Pictures of ads that are gone.
      await for (final entry in dir.list()) {
        final name = entry.uri.pathSegments.last;
        if (entry is File && !wanted.containsKey(name)) {
          await _quietly(entry.delete);
        }
      }
      _ready.removeWhere((url, _) => !urls.contains(url));

      for (final MapEntry(key: name, value: url) in wanted.entries) {
        final file = File('${dir.path}${Platform.pathSeparator}$name');
        if (await file.exists() && await file.length() > 0) {
          _ready[url] = file.path;
          continue;
        }
        if (await _download(url, file)) _ready[url] = file.path;
      }
    } catch (_) {
      // No folder (tests, a full disk): the banner uses the network.
    }
  }

  Future<bool> _download(String url, File file) async {
    final part = File('${file.path}.part');
    try {
      final res = await _dio.get<List<int>>(
        url,
        options: Options(
          responseType: ResponseType.bytes,
          receiveTimeout: const Duration(seconds: 30),
        ),
      );
      final bytes = res.data;
      if (res.statusCode != 200 ||
          bytes == null ||
          bytes.isEmpty ||
          bytes.length > maxBytes) {
        return false;
      }
      await part.writeAsBytes(bytes, flush: true);
      await part.rename(file.path);
      return true;
    } catch (_) {
      await _quietly(part.delete);
      return false;
    }
  }

  static Future<void> _quietly(Future<Object?> Function() action) async {
    try {
      await action();
    } catch (_) {}
  }
}

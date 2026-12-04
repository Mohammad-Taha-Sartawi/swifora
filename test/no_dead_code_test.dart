// Cleanup 2026-12-04: the app carried code nothing used: the
// cupertino_icons package (a font bundled in every build, never drawn) and
// AppSectionHeader (a widget no screen showed). These checks keep new
// leftovers from piling up again.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

List<File> _dartFiles(String dir) => Directory(dir)
    .listSync(recursive: true)
    .whereType<File>()
    .where((f) => f.path.endsWith('.dart'))
    .toList();

String _unix(String path) => path.replaceAll('\\', '/');

void main() {
  final lib = {
    for (final f in _dartFiles('lib')) _unix(f.path): f.readAsStringSync(),
  };

  test('every package the app depends on is used by the app', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    final section = RegExp(
      r'^dependencies:\r?\n((?:[ \t].*\r?\n|\r?\n)+)',
      multiLine: true,
    ).firstMatch(pubspec)!.group(1)!;
    final names = RegExp(r'^  ([a-z0-9_]+):', multiLine: true)
        .allMatches(section)
        .map((m) => m.group(1)!)
        .where((name) => name != 'flutter')
        .toList();
    expect(names, contains('dio'), reason: 'the dependencies were read');
    final all = lib.values.join('\n');
    expect(names.where((name) => !all.contains('package:$name/')), isEmpty);
  });

  test('every file of the app is imported by another one', () {
    // Kept for the approved design and used by its tests; its future is a
    // separate decision.
    const kept = {'lib/widgets/ui/app_action_tile.dart'};
    final unused = lib.keys.where((path) {
      if (path == 'lib/main.dart' || kept.contains(path)) return false;
      final name = RegExp.escape(path.split('/').last);
      final imported = RegExp('(import|export|part) [\'"][^\'"]*\\b$name[\'"]');
      return !lib.entries.any(
        (e) => e.key != path && imported.hasMatch(e.value),
      );
    });
    expect(unused, isEmpty);
  });
}

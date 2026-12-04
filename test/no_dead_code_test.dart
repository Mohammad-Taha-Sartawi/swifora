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

  // Cleanup 2026-12-04 (2): 79 texts of screens and buttons long changed
  // were still translated, among them those of document upload (staff add
  // a driver's documents from the dashboard, not the driver from the app).
  test('every translated text is used by the app', () {
    const strings = 'lib/services/localization_service.dart';
    final keys = RegExp(
      r"^    '([a-z0-9_]+)': \{",
      multiLine: true,
    ).allMatches(lib[strings]!).map((m) => m.group(1)!).toList();
    expect(keys.length, greaterThan(500), reason: 'the texts were read');
    final code = [
      for (final e in lib.entries)
        if (e.key != strings) e.value,
    ].join('\n');
    // Keys built from a value ('status_$status' and the like).
    final prefixes = RegExp(
      r"'([a-z0-9_]+_)\$",
    ).allMatches(code).map((m) => m.group(1)!).toSet();
    final unused = keys.where(
      (key) => !code.contains("'$key'") && !prefixes.any(key.startsWith),
    );
    expect(unused, isEmpty);
  });

  // Cleanup 2026-12-04 (3): 23 design tokens (old colour aliases, gap and
  // radius shortcuts, two sizes), Responsive.height and wideBreakpoint,
  // Validators.phone and required, ApiConfig.lanIp, ProviderInitial and
  // hasBusyAction were defined and never used.
  test('every shared token and helper is used by the app', () {
    const files = [
      'lib/services/theme_service.dart',
      'lib/services/responsive.dart',
      'lib/services/validators.dart',
      'lib/services/api_config.dart',
    ];
    // Used by the tests only, to set the app up.
    const kept = {'ApiConfig.initForTesting', 'Responsive.isDesktop'};
    final all = lib.values.join('\n');
    final unused = <String>[];
    for (final file in files) {
      final source = lib[file]!;
      final classes = RegExp(
        r'^(?:abstract )?(?:final )?class (\w+)[^{]*\{',
        multiLine: true,
      ).allMatches(source);
      for (final cls in classes) {
        final end = source.indexOf('\n}', cls.end);
        final body = source.substring(cls.end, end);
        final statics = RegExp(
          r'^\s+static (?:const|final|get)?\s*[\w<>?,. ]*?\b([a-z]\w*)\s*(?:=|\(|=>|;|\{)',
          multiLine: true,
        ).allMatches(body).map((m) => m.group(1)!).toSet();
        for (final name in statics) {
          final qualified = '${cls.group(1)}.$name';
          if (kept.contains(qualified)) continue;
          final outside = RegExp('\\b${RegExp.escape(qualified)}\\b');
          final inside = RegExp('(?<![\\w.])$name\\b');
          if (!outside.hasMatch(all) && inside.allMatches(body).length <= 1) {
            unused.add(qualified);
          }
        }
      }
    }
    expect(unused, isEmpty);
  });

  test('every state of the driver screen and busy-action helper is used', () {
    final all = lib.values.join('\n');
    final states =
        RegExp(r'^class (\w+) extends ProviderState', multiLine: true)
            .allMatches(lib['lib/bloc/provider/provider_state.dart']!)
            .map((m) => m.group(1)!)
            .toList();
    expect(states, isNotEmpty, reason: 'the states were read');
    expect(
      states.where((name) => RegExp('\\b$name\\b').allMatches(all).length < 2),
      isEmpty,
    );
    final busy = lib['lib/widgets/ui/app_busy_actions.dart']!;
    final members = RegExp(
      r'^  (?:bool|Future<void>) (?:get )?(\w+)',
      multiLine: true,
    ).allMatches(busy).map((m) => m.group(1)!).toList();
    expect(members, contains('runBusyAction'), reason: 'the helper was read');
    expect(
      members.where((name) => RegExp('\\b$name\\b').allMatches(all).length < 2),
      isEmpty,
    );
  });
}

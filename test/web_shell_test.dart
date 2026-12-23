// What a browser, a search result and "add to home screen" show for the web
// app: our own words and colour, not Flutter's defaults.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('the installed web app: our name, words and colour', () {
    final manifest =
        jsonDecode(File('web/manifest.json').readAsStringSync())
            as Map<String, dynamic>;
    expect(manifest['name'], contains('سويفورا'));
    expect(manifest['short_name'], 'Swifora');
    expect(manifest['description'], startsWith('سويفورا'));
    expect(manifest['theme_color'], '#031432');
    expect(manifest['background_color'], '#031432');
    for (final icon in manifest['icons'] as List) {
      expect(File('web/${icon['src']}').existsSync(), isTrue);
    }
  });

  test('the page: title, description and colour', () {
    final page = File('web/index.html').readAsStringSync();
    expect(page, contains('<title>سويفورا | Swifora</title>'));
    expect(page, contains('<meta name="theme-color" content="#031432">'));
    expect(page, isNot(contains('A new Flutter project')));
    // Flutter needs these as they are.
    expect(page, contains(r'<base href="$FLUTTER_BASE_HREF">'));
    expect(page, contains('flutter_bootstrap.js'));
  });
}

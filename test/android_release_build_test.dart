// There is one copy of the app, for the live server (the staging copy was
// removed on 2026-12-15): its id and name are fixed, and a release builds
// the APK and the bundle Google Play takes.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String projectFile(String relativePath) => File(
  '${Directory.current.path}${Platform.pathSeparator}$relativePath',
).readAsStringSync();

void main() {
  final gradle = projectFile('android/app/build.gradle.kts');
  final manifest = projectFile('android/app/src/main/AndroidManifest.xml');
  final script = projectFile('tool/build-release.ps1');

  test('the app has one id and one name', () {
    expect(gradle, contains('applicationId = "com.swifora.app"'));
    expect(gradle, contains('manifestPlaceholders["appLabel"] = "Swifora"'));
    expect(gradle, isNot(contains('swiforaStaging')));
    expect(manifest, contains(r'android:label="${appLabel}"'));
    expect(gradle, contains('namespace = "com.swifora.app"'));
  });

  test('a release builds the APK and the bundle Google Play takes', () {
    expect(
      script,
      contains(
        r'flutter build apk --release "--dart-define-from-file=$definesPath"',
      ),
    );
    expect(
      script,
      contains(
        r'flutter build appbundle --release "--dart-define-from-file=$definesPath"',
      ),
    );
    expect(script, isNot(contains('Staging')));
  });
}

// The staging app (tool\build-release.ps1 -Staging) installs next to the
// real one under its own id and name; without the Gradle property the real
// app's id and name stay as they are.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String projectFile(String relativePath) => File(
  '${Directory.current.path}${Platform.pathSeparator}$relativePath',
).readAsStringSync();

void main() {
  final gradle = projectFile('android/app/build.gradle.kts');
  final manifest = projectFile('android/app/src/main/AndroidManifest.xml');
  final script = projectFile('tool/build-release.ps1');

  test('the real app keeps its id and name unless the staging property is set', () {
    expect(
      gradle,
      contains('project.findProperty("swiforaStaging")?.toString() == "true"'),
    );
    expect(
      gradle,
      contains(
        'if (swiforaStaging) "com.swifora.app.staging" else "com.swifora.app"',
      ),
    );
    expect(
      gradle,
      contains('if (swiforaStaging) "سويفورا تجريبي" else "Swifora"'),
    );
    expect(manifest, contains(r'android:label="${appLabel}"'));
    expect(gradle, contains('namespace = "com.swifora.app"'));
  });

  test('the staging build points at the staging server, without Firebase', () {
    expect(script, contains("[string]\$StagingServerUrl = 'https://api.swifora.com:8443'"));
    expect(script, contains("@('--android-project-arg', 'swiforaStaging=true')"));
    expect(script, contains("-notlike 'FIREBASE_*'"));
    expect(script, contains("\$stagingSettings['SWIFORA_SERVER_URL'] = \$StagingServerUrl"));
    expect(script, contains('swifora-staging.apk'));
  });

  test('a real release also builds the bundle Google Play takes', () {
    expect(
      script,
      contains(
        r'flutter build appbundle --release "--dart-define-from-file=$definesPath"',
      ),
    );
    expect(script, contains(r'if (-not $Staging) {'));
  });
}

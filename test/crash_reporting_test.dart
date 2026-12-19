// Crash reporting (Firebase Crashlytics) is best effort: only release
// builds on Android and iOS report, the web and builds without Firebase
// keep working, and the error handlers that were there before still run.
import 'dart:io';
import 'dart:ui';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/crash_reporting.dart';

class _FakeSink implements CrashSink {
  final flutterErrors = <FlutterErrorDetails>[];
  final errors = <Object>[];
  bool fail = false;

  @override
  Future<void> recordFlutterError(FlutterErrorDetails details) async {
    if (fail) throw StateError('no network');
    flutterErrors.add(details);
  }

  @override
  Future<void> recordError(Object error, StackTrace stack) async {
    if (fail) throw StateError('no network');
    errors.add(error);
  }
}

void main() {
  late FlutterExceptionHandler? savedFlutterOnError;
  late ErrorCallback? savedPlatformOnError;
  late List<FlutterErrorDetails> previousFlutterErrors;
  late _FakeSink sink;

  setUp(() {
    savedFlutterOnError = FlutterError.onError;
    savedPlatformOnError = PlatformDispatcher.instance.onError;
    previousFlutterErrors = [];
    FlutterError.onError = previousFlutterErrors.add;
    PlatformDispatcher.instance.onError = null;
    sink = _FakeSink();
  });

  tearDown(() {
    CrashReporting.debugReset();
    FlutterError.onError = savedFlutterOnError;
    PlatformDispatcher.instance.onError = savedPlatformOnError;
  });

  FlutterErrorDetails details() =>
      FlutterErrorDetails(exception: StateError('build failed'));

  test('only Android and iOS outside the web are supported', () {
    expect(
      CrashReporting.isSupportedPlatform(
        isWeb: true,
        platform: TargetPlatform.android,
      ),
      isFalse,
    );
    expect(
      CrashReporting.isSupportedPlatform(
        isWeb: false,
        platform: TargetPlatform.android,
      ),
      isTrue,
    );
    expect(
      CrashReporting.isSupportedPlatform(
        isWeb: false,
        platform: TargetPlatform.iOS,
      ),
      isTrue,
    );
    expect(
      CrashReporting.isSupportedPlatform(
        isWeb: false,
        platform: TargetPlatform.windows,
      ),
      isFalse,
    );
  });

  test('without Firebase configured, initialize does nothing and never '
      'throws', () async {
    await CrashReporting.initialize();
    expect(CrashReporting.isEnabled, isFalse);
  });

  test('while reporting is off, errors only reach the previous handlers', () {
    CrashReporting.installErrorHandlers();
    CrashReporting.debugOverride(sink: sink, enabled: false);

    FlutterError.onError!(details());
    final handled = PlatformDispatcher.instance.onError!(
      StateError('async failure'),
      StackTrace.current,
    );

    expect(previousFlutterErrors, hasLength(1));
    expect(handled, isFalse, reason: 'the default handling stays');
    expect(sink.flutterErrors, isEmpty);
    expect(sink.errors, isEmpty);
  });

  test('once on, errors are reported and still reach the previous '
      'handlers', () {
    CrashReporting.installErrorHandlers();
    CrashReporting.debugOverride(sink: sink, enabled: true);

    FlutterError.onError!(details());
    final handled = PlatformDispatcher.instance.onError!(
      StateError('async failure'),
      StackTrace.current,
    );

    expect(previousFlutterErrors, hasLength(1));
    expect(sink.flutterErrors, hasLength(1));
    expect(sink.errors.single, isA<StateError>());
    expect(handled, isTrue);
  });

  test('a report that fails does not raise an error of its own', () async {
    CrashReporting.installErrorHandlers();
    CrashReporting.debugOverride(sink: sink..fail = true, enabled: true);

    FlutterError.onError!(details());
    PlatformDispatcher.instance.onError!(StateError('x'), StackTrace.current);
    await Future<void>.delayed(Duration.zero);

    expect(previousFlutterErrors, hasLength(1));
  });

  test('main installs the handlers and starts reporting without waiting', () {
    final main = File('lib/main.dart').readAsStringSync();
    expect(main, contains('CrashReporting.installErrorHandlers();'));
    expect(main, contains('unawaited(CrashReporting.initialize());'));
  });

  test('no personal data is attached to the reports', () {
    final source = File('lib/services/crash_reporting.dart').readAsStringSync();
    expect(source, isNot(contains('setUserIdentifier')));
    expect(source, isNot(contains('setCustomKey')));
  });
}

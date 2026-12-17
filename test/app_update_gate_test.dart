// A newer version in Google Play is offered above every screen: an optional
// update as a message with "Update now" / "Later", a mandatory one as a
// cover nothing can be used behind (widgets/ui/app_update_gate.dart).
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/services/app_update_service.dart';
import 'package:swifora/services/push_notification_service.dart';
import 'package:swifora/widgets/ui/app_update_gate.dart';

Map<String, dynamic> _answer({
  int versionCode = 3013,
  bool mandatory = false,
  String title = 'تحديث جديد لتطبيق سويفورا',
  String body = 'نسخة جديدة متوفرة الآن.',
}) => {
  'update': true,
  'mandatory': mandatory,
  'versionCode': versionCode,
  'title': title,
  'body': body,
  'storeUrl': 'https://play.google.com/store/apps/details?id=com.swifora.app',
};

class _Fixture {
  _Fixture({this.launchResult = true});

  int? build = 3012;
  Object? answer = {'update': false};
  bool launchResult;
  final List<int> asked = [];
  final List<Uri> launched = [];
  DateTime now = DateTime(2026, 12, 8, 10);

  late final service = AppUpdateService(
    platformSupported: true,
    currentBuild: () async => build,
    fetch: (build) async {
      asked.add(build);
      return answer;
    },
    launch: (url) async {
      launched.add(url);
      return launchResult;
    },
    now: () => now,
  );
}

Widget _app(
  _Fixture fixture, {
  bool holdOptional = false,
  Locale locale = const Locale('ar'),
}) {
  return MaterialApp(
    locale: locale,
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: const Scaffold(body: Center(child: Text('home'))),
    builder: (context, child) => AppUpdateGate(
      service: fixture.service,
      holdOptional: holdOptional,
      child: child!,
    ),
  );
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('no newer version: nothing is shown', (tester) async {
    final fixture = _Fixture();
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();

    expect(fixture.asked, [3012]);
    expect(find.byKey(const Key('appUpdateDialog')), findsNothing);
    expect(find.byKey(const Key('appUpdateRequired')), findsNothing);
    expect(find.text('home'), findsOneWidget);
  });

  testWidgets('an optional update offers the store, and "Update now" opens '
      'the Google Play app', (tester) async {
    final fixture = _Fixture()..answer = _answer();
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('appUpdateDialog')), findsOneWidget);
    expect(find.text('تحديث جديد لتطبيق سويفورا'), findsOneWidget);
    expect(find.text('نسخة جديدة متوفرة الآن.'), findsOneWidget);
    expect(find.text('تحديث الآن'), findsOneWidget);
    expect(find.text('لاحقاً'), findsOneWidget);

    await tester.tap(find.byKey(const Key('appUpdateNowButton')));
    await tester.pumpAndSettle();
    expect(fixture.launched, [
      Uri.parse('market://details?id=com.swifora.app'),
    ]);
    // The message stays until the app is updated or put off.
    expect(find.byKey(const Key('appUpdateDialog')), findsOneWidget);
  });

  testWidgets('without the Play app, the store page opens in the browser; '
      'when nothing opens, the user is told', (tester) async {
    final fixture = _Fixture(launchResult: false)..answer = _answer();
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('appUpdateNowButton')));
    await tester.pumpAndSettle();
    expect(fixture.launched, [
      Uri.parse('market://details?id=com.swifora.app'),
      Uri.parse(
        'https://play.google.com/store/apps/details?id=com.swifora.app',
      ),
      Uri.parse(
        'https://play.google.com/store/apps/details?id=com.swifora.app',
      ),
    ]);
    expect(find.byKey(const Key('appUpdateStoreFailed')), findsOneWidget);
  });

  testWidgets('"Later" hides that version for a day', (tester) async {
    final fixture = _Fixture()..answer = _answer();
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('appUpdateLaterButton')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateDialog')), findsNothing);
    expect(find.text('home'), findsOneWidget);

    // Opening the app again the same day: not shown.
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateDialog')), findsNothing);

    // A newer version is shown at once.
    fixture.answer = _answer(versionCode: 3014);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateDialog')), findsOneWidget);
    await tester.tap(find.byKey(const Key('appUpdateLaterButton')));
    await tester.pumpAndSettle();

    // The next day, it is shown again.
    fixture.now = fixture.now.add(const Duration(hours: 25));
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateDialog')), findsOneWidget);
  });

  testWidgets('a notice by push shows it again, even after "Later"', (
    tester,
  ) async {
    final fixture = _Fixture()..answer = _answer();
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('appUpdateLaterButton')));
    await tester.pumpAndSettle();

    fixture.service.requestCheck();
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateDialog')), findsOneWidget);
  });

  testWidgets('a mandatory update covers the app, with no "Later"', (
    tester,
  ) async {
    final fixture = _Fixture()..answer = _answer(mandatory: true);
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('appUpdateRequired')), findsOneWidget);
    expect(
      find.text('هذا التحديث مطلوب لمتابعة استخدام التطبيق.'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('appUpdateLaterButton')), findsNothing);
    // The app behind cannot be reached.
    expect(find.text('home').hitTestable(), findsNothing);

    await tester.tap(find.byKey(const Key('appUpdateNowButton')));
    await tester.pumpAndSettle();
    expect(
      fixture.launched.first,
      Uri.parse('market://details?id=com.swifora.app'),
    );
    expect(find.byKey(const Key('appUpdateRequired')), findsOneWidget);
  });

  testWidgets('a withdrawn mandatory notice frees the app on the next check', (
    tester,
  ) async {
    final fixture = _Fixture()..answer = _answer(mandatory: true);
    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateRequired')), findsOneWidget);

    fixture.answer = {'update': false};
    fixture.service.requestCheck();
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateRequired')), findsNothing);
    expect(find.text('home').hitTestable(), findsOneWidget);
  });

  testWidgets('an optional update waits while the saved session is checked; '
      'a mandatory one does not', (tester) async {
    final fixture = _Fixture()..answer = _answer();
    await tester.pumpWidget(_app(fixture, holdOptional: true));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateDialog')), findsNothing);

    await tester.pumpWidget(_app(fixture));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateDialog')), findsOneWidget);

    final mandatory = _Fixture()..answer = _answer(mandatory: true);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(_app(mandatory, holdOptional: true));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateRequired')), findsOneWidget);
  });

  testWidgets('the screen behind keeps its state when the message comes', (
    tester,
  ) async {
    final fixture = _Fixture();
    await tester.pumpWidget(
      MaterialApp(
        home: const _Counter(),
        builder: (context, child) =>
            AppUpdateGate(service: fixture.service, child: child!),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('0'));
    await tester.pump();
    expect(find.text('1'), findsOneWidget);

    fixture.answer = _answer();
    fixture.service.requestCheck();
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appUpdateDialog')), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
  });

  testWidgets('English: the buttons and the default texts', (tester) async {
    final fixture = _Fixture()..answer = _answer(title: '', body: '');
    await tester.pumpWidget(_app(fixture, locale: const Locale('en')));
    await tester.pumpAndSettle();

    expect(find.text('A new update is available'), findsOneWidget);
    expect(find.text('Update now'), findsOneWidget);
    expect(find.text('Later'), findsOneWidget);
  });

  group('the update check', () {
    test('asks only on Android, and reads the answer', () async {
      final notAndroid = AppUpdateService(
        platformSupported: false,
        currentBuild: () async => 3012,
        fetch: (_) async => _answer(),
      );
      expect(await notAndroid.check(), isNull);

      final fixture = _Fixture()..answer = _answer(mandatory: true);
      final info = await fixture.service.check();
      expect(info?.versionCode, 3013);
      expect(info?.mandatory, isTrue);
    });

    test('no build number or no answer: nothing to offer', () async {
      final noBuild = _Fixture()
        ..build = null
        ..answer = _answer();
      expect(await noBuild.service.check(), isNull);
      expect(noBuild.asked, isEmpty);

      final failing = AppUpdateService(
        platformSupported: true,
        currentBuild: () async => 3012,
        fetch: (_) async => throw Exception('offline'),
      );
      expect(await failing.check(), isNull);
      expect(AppUpdateInfo.fromJson({'update': true}), isNull);
      expect(AppUpdateInfo.fromJson('nonsense'), isNull);
    });

    test('an update notice by push is not shown as an ordinary message', () {
      final push = PushNotificationService.instance;
      final shown = <ForegroundPush>[];
      final opened = <Map<String, dynamic>>[];
      final requests = <void>[];
      final subs = [
        push.onForeground.listen(shown.add),
        push.onOpened.listen(opened.add),
        AppUpdateService.instance.onCheckRequested.listen(requests.add),
      ];
      addTearDown(() async {
        for (final sub in subs) {
          await sub.cancel();
        }
      });

      push.handleForeground(
        const ForegroundPush(
          title: 'تحديث',
          body: 'نسخة جديدة',
          data: {'type': appUpdatePushType},
        ),
      );
      push.handleOpened({'type': appUpdatePushType});

      return Future<void>.delayed(Duration.zero, () {
        expect(shown, isEmpty);
        expect(opened, isEmpty);
        expect(requests, hasLength(2));
      });
    });
  });
  testWidgets('on iPhone the App Store page opens, and the texts name it', (
    tester,
  ) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    try {
      final fixture = _Fixture(launchResult: false)
        ..answer = {
          ..._answer(body: ''),
          'storeUrl': 'https://apps.apple.com/app/id6700000001',
        };
      await tester.pumpWidget(_app(fixture));
      await tester.pumpAndSettle();
      expect(AppUpdateService.platformName, 'ios');
      expect(find.textContaining('App Store'), findsOneWidget);

      await tester.tap(find.byKey(const Key('appUpdateNowButton')));
      await tester.pumpAndSettle();
      // Only the App Store page: no Google Play link on an iPhone.
      expect(fixture.launched, [
        Uri.parse('https://apps.apple.com/app/id6700000001'),
      ]);
      expect(find.textContaining('تعذر فتح App Store'), findsOneWidget);
    } finally {
      debugDefaultTargetPlatformOverride = null;
    }
  });
}

class _Counter extends StatefulWidget {
  const _Counter();

  @override
  State<_Counter> createState() => _CounterState();
}

class _CounterState extends State<_Counter> {
  int _count = 0;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: TextButton(
        onPressed: () => setState(() => _count += 1),
        child: Text('$_count'),
      ),
    ),
  );
}

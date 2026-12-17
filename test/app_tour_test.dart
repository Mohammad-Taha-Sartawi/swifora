import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/widgets/ui/app_tour.dart';
import 'package:swifora/widgets/ui/app_tour_steps.dart';

// The tour of the home screen's buttons (the owner, 2026-12-17, layout «أ»).

const _steps = [
  AppTourStep(
    target: Key('first'),
    titleAr: 'الأول',
    titleEn: 'First',
    bodyAr: 'شرح الأول',
    bodyEn: 'About the first',
  ),
  AppTourStep(
    target: Key('notOnScreen'),
    titleAr: 'مش موجود',
    titleEn: 'Missing',
    bodyAr: '-',
    bodyEn: '-',
  ),
  AppTourStep(
    target: Key('second'),
    titleAr: 'الثاني',
    titleEn: 'Second',
    bodyAr: 'شرح الثاني',
    bodyEn: 'About the second',
  ),
];

UserModel _user({bool seen = false}) => UserModel(
  id: 'u1',
  fullName: 'زبون',
  email: 'a@b.c',
  phone: '0590000000',
  role: 'customer',
  area: 'رام الله',
  publicId: 'USR-1',
  appTourSeen: seen,
);

late BuildContext _screen;

Future<void> _pump(WidgetTester tester) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: Builder(
          builder: (context) {
            _screen = context;
            return Column(
              children: [
                ElevatedButton(
                  key: const Key('first'),
                  onPressed: () {},
                  child: const Text('one'),
                ),
                const SizedBox(height: 200),
                ElevatedButton(
                  key: const Key('second'),
                  onPressed: () {},
                  child: const Text('two'),
                ),
              ],
            );
          },
        ),
      ),
    ),
  );
}

void main() {
  late List<String> saved;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    AppTour.startDelay = Duration.zero;
    saved = [];
    AppTour.debugSaveSeen = (token) async => saved.add(token);
  });

  testWidgets('lights each button in turn, leaves out what is not there', (
    tester,
  ) async {
    await _pump(tester);
    AppTour.show(_screen, steps: _steps);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('appTourBubble')), findsOneWidget);
    expect(find.text('First'), findsOneWidget);
    expect(find.text('1 of 2'), findsOneWidget);
    expect(find.byKey(const Key('appTourBack')), findsNothing);

    await tester.tap(find.byKey(const Key('appTourNext')));
    await tester.pumpAndSettle();
    expect(find.text('Second'), findsOneWidget);
    expect(find.text('2 of 2'), findsOneWidget);
    // The last step: «تمام» and no «تخطي».
    expect(find.byKey(const Key('appTourSkip')), findsNothing);
    expect(find.text('Got it'), findsOneWidget);

    await tester.tap(find.byKey(const Key('appTourBack')));
    await tester.pumpAndSettle();
    expect(find.text('First'), findsOneWidget);

    await tester.tap(find.byKey(const Key('appTourNext')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('appTourNext')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appTourBubble')), findsNothing);
  });

  testWidgets('a new account sees it once; «تخطي» counts as seen', (
    tester,
  ) async {
    await _pump(tester);
    final done = AppTour.startIfNew(
      _screen,
      user: _user(),
      token: 't1',
      steps: _steps,
    );
    await tester.pumpAndSettle();
    expect(find.text('First'), findsOneWidget);

    await tester.tap(find.byKey(const Key('appTourSkip')));
    await tester.pumpAndSettle();
    await done;
    expect(find.byKey(const Key('appTourBubble')), findsNothing);
    expect(saved, ['t1'], reason: 'kept on the account');

    // Again on this phone, even if the account was not told: not shown.
    AppTour.startIfNew(_screen, user: _user(), token: 't1', steps: _steps);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appTourBubble')), findsNothing);
  });

  testWidgets('an account that saw it on another phone does not see it', (
    tester,
  ) async {
    await _pump(tester);
    await AppTour.startIfNew(
      _screen,
      user: _user(seen: true),
      token: 't1',
      steps: _steps,
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('appTourBubble')), findsNothing);
    expect(saved, isEmpty);
  });

  test('an older server that does not say counts as seen', () {
    expect(UserModel.fromJson({'id': 'u1'}).appTourSeen, isTrue);
    expect(
      UserModel.fromJson({'id': 'u1', 'appTourSeen': false}).appTourSeen,
      isFalse,
    );
    expect(
      UserModel.fromJson(_user().toJson()).appTourSeen,
      isFalse,
      reason: 'kept through the saved session',
    );
  });

  test('every kind of account has its steps, the account menu last', () {
    for (final steps in [
      AppTourSteps.customer,
      AppTourSteps.driver,
      AppTourSteps.store,
    ]) {
      expect(steps.length, greaterThanOrEqualTo(8));
      expect(steps.last.target, const Key('nav_nav_account'));
      expect(steps.map((s) => s.target).toSet().length, steps.length);
      for (final s in steps) {
        expect(s.titleAr, isNotEmpty);
        expect(s.bodyAr, isNotEmpty);
      }
    }
  });
}

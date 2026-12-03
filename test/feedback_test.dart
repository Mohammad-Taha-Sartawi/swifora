// Suggestions and feedback: customers and drivers open it from the account
// menu, choose a type, write and send; the message reaches the server.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/feedback_screen.dart';
import 'package:swifora/widgets/brand/swifora_home_chrome.dart';

import 'ux03_screen_harness.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  Future<Ux03Harness> pumpScreen(
    WidgetTester tester, {
    Locale locale = const Locale('en'),
  }) async {
    final harness = Ux03Harness()..api.reset();
    addTearDown(harness.dispose);
    await tester.pumpWidget(
      harness.app(
        Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => const FeedbackScreen(token: 'test-token'),
                  ),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
        themeMode: ThemeMode.light,
        locale: locale,
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    return harness;
  }

  testWidgets('choose a type, write, send: it reaches the team', (
    tester,
  ) async {
    final harness = await pumpScreen(tester);
    expect(find.text('Suggestions and feedback'), findsOneWidget);

    await tester.tap(find.byKey(const Key('feedbackCategory:improvement')));
    await tester.enterText(
      find.byKey(const Key('feedbackMessageField')),
      '  Add a dark map style  ',
    );
    await tester.tap(find.byKey(const Key('feedbackSendButton')));
    await tester.pumpAndSettle();

    expect(harness.api.feedbackSent, [
      {'category': 'improvement', 'message': 'Add a dark map style'},
    ]);
    expect(
      find.text('Thank you! Your message reached the Swifora team.'),
      findsOneWidget,
    );
    expect(find.byType(FeedbackScreen), findsNothing, reason: 'closed');
  });

  testWidgets('an empty message is not sent', (tester) async {
    final harness = await pumpScreen(tester);
    await tester.enterText(find.byKey(const Key('feedbackMessageField')), 'ok');
    await tester.tap(find.byKey(const Key('feedbackSendButton')));
    await tester.pumpAndSettle();

    expect(
      find.text('Write your suggestion or remark (at least 5 characters).'),
      findsOneWidget,
    );
    expect(harness.api.feedbackSent, isEmpty);
  });

  testWidgets('a failure keeps the text for another try', (tester) async {
    final harness = await pumpScreen(tester);
    harness.api.feedbackFails = true;
    await tester.enterText(
      find.byKey(const Key('feedbackMessageField')),
      'Please add card payments',
    );
    await tester.tap(find.byKey(const Key('feedbackSendButton')));
    await tester.pumpAndSettle();

    expect(find.byType(FeedbackScreen), findsOneWidget);
    expect(find.text('Please add card payments'), findsOneWidget);
    // The server's "Server error", in plain words.
    expect(
      find.text('A server error occurred. Try again shortly.'),
      findsOneWidget,
    );

    harness.api.feedbackFails = false;
    await tester.tap(find.byKey(const Key('feedbackSendButton')));
    await tester.pumpAndSettle();
    expect(harness.api.feedbackSent, hasLength(1));
    expect(harness.api.feedbackSent.single['category'], 'suggestion');
  });

  testWidgets('in Arabic', (tester) async {
    await pumpScreen(tester, locale: const Locale('ar'));
    expect(find.text('اقتراحات وملاحظات'), findsOneWidget);
    expect(find.text('اقتراح'), findsOneWidget);
    expect(find.text('تحسين'), findsOneWidget);
    expect(find.text('ملاحظة'), findsOneWidget);
  });

  testWidgets('the account menu opens it', (tester) async {
    final harness = Ux03Harness()..api.reset();
    addTearDown(harness.dispose);
    var opened = 0;
    await tester.pumpWidget(
      harness.app(
        Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                onPressed: () => showSwiforaAccountSheet(
                  context,
                  fullName: 'Customer One',
                  onProfile: () {},
                  onLogout: () async {},
                  onFeedback: () => opened += 1,
                ),
                child: const Text('menu'),
              ),
            ),
          ),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await tester.tap(find.text('menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('accountFeedback')));
    await tester.pumpAndSettle();
    expect(opened, 1);
  });

  test('both homes give the account menu the feedback screen', () {
    // The sheet shows the entry only when a home passes onFeedback.
    for (final path in [
      'lib/screens/home_screen.dart',
      'lib/screens/provider_home_screen.dart',
    ]) {
      final source = File(path).readAsStringSync();
      expect(
        source,
        contains('onFeedback: () => Navigator.push('),
        reason: path,
      );
      expect(
        source,
        contains('FeedbackScreen(token: widget.token)'),
        reason: path,
      );
    }
  });
}

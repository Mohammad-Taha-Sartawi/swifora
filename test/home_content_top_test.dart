// On a Redmi A5 (performance test, 2026-12-08) the customer's home opened
// with an empty band above the greeting, then jumped up when the "drivers
// ready near you" card arrived: the page was centred both ways, so a page
// shorter than the screen sat mid-screen. Both homes now start at the top.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';

import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  /// A very tall screen (360 x 2000), so the home is shorter than it even
  /// with the test font (wider than real fonts).
  void tallPhone(WidgetTester tester) {
    tester.view.physicalSize = const Size(1080, 6000);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
  }

  Future<double> greetingTop(WidgetTester tester) async {
    await tester.pumpWidget(
      harness.app(
        HomeScreen(
          user: Ux03Harness.customer,
          role: 'customer',
          token: 'test-token',
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));
    final top = tester.getTopLeft(find.byKey(const Key('homeFullName'))).dy;
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 500));
    return top;
  }

  testWidgets('the greeting stays put when the drivers card arrives', (
    tester,
  ) async {
    tallPhone(tester);

    final withoutCard = await greetingTop(tester);
    harness.api.availableProviders = {'count': 3};
    final withCard = await greetingTop(tester);

    expect(withCard, withoutCard);
    // At the top of the page, not mid-screen.
    expect(withoutCard, lessThan(250));
  });

  testWidgets("the driver's home starts at the top", (tester) async {
    tallPhone(tester);

    await tester.pumpWidget(
      harness.app(
        ProviderHomeScreen(user: Ux03Harness.provider, token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));

    final page = find.byType(SingleChildScrollView).first;
    final body = tester.getRect(find.byType(Scaffold).first);
    // The scroll view begins at the top of the body, not lower down.
    expect(tester.getTopLeft(page).dy, lessThan(body.top + 120));

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 500));
  });
}

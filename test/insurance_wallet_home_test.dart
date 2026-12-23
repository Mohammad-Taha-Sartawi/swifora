// «محفظة التأمين» is plain to see for everyone (the owner, 2026-12-18): the
// last row of the customer's, the driver's and the store's home, opening the
// wallet.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/insurance_wallet_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';

import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  void tallPhone(WidgetTester tester) {
    tester.view.physicalSize = const Size(1080, 9000);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
  }

  Future<void> expectLastAndOpens(
    WidgetTester tester, {
    required bool customer,
  }) async {
    final row = find.byKey(const Key('homeInsuranceWallet'));
    expect(row, findsOneWidget);
    expect(find.text('محفظة التأمين'), findsOneWidget);
    // Nothing tappable below it on the home.
    final rowTop = tester.getTopLeft(row).dy;
    for (final element in find.byType(InkWell).evaluate()) {
      final box = element.renderObject;
      if (box is! RenderBox || !box.hasSize) continue;
      final top = box.localToGlobal(Offset.zero).dy;
      expect(top, lessThanOrEqualTo(rowTop + 1));
    }
    await tester.ensureVisible(row);
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(row);
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    final screen = tester.widget<InsuranceWalletScreen>(
      find.byType(InsuranceWalletScreen),
    );
    expect(screen.customer, customer);
  }

  testWidgets("last on the customer's home", (tester) async {
    tallPhone(tester);
    await tester.pumpWidget(
      harness.app(
        HomeScreen(
          user: Ux03Harness.customer,
          role: 'customer',
          token: 'test-token',
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('رصيدك ودينك من تأمين الطلبات'), findsOneWidget);
    await expectLastAndOpens(tester, customer: true);
  });

  testWidgets("last on the driver's earnings", (tester) async {
    tallPhone(tester);
    await tester.pumpWidget(
      harness.app(
        ProviderHomeScreen(user: Ux03Harness.provider, token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));
    await tester.tap(find.byKey(const Key('nav_nav_earnings')));
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('اللي جمعته للمنصة واللي رجعلك'), findsOneWidget);
    await expectLastAndOpens(tester, customer: false);
  });
}

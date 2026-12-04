// A push that arrives while the app is open on the sign-in screen (owner
// request 2026-12-04). A frozen account is sent to this screen; when staff
// make it active again, the push saying so arrives while the app is open,
// and the phone does not show pushes of an open app. The screen now shows
// it, as the home screens do.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/services/push_notification_service.dart';

import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  Future<void> openLogin(WidgetTester tester, {Locale? locale}) async {
    await tester.pumpWidget(
      harness.app(
        const LoginScreen(),
        themeMode: ThemeMode.light,
        locale: locale ?? const Locale('en'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
  }

  testWidgets('a push received on the sign-in screen is shown there', (
    tester,
  ) async {
    await openLogin(tester, locale: const Locale('ar'));

    PushNotificationService.instance.handleForeground(
      const ForegroundPush(
        title: 'حالة الحساب',
        body: 'تم تفعيل حسابك. يمكنك تسجيل الدخول الآن.',
        data: {'type': 'account_status'},
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(
      find.text('حالة الحساب — تم تفعيل حسابك. يمكنك تسجيل الدخول الآن.'),
      findsOneWidget,
    );
  });

  testWidgets('after the screen is closed it no longer listens', (
    tester,
  ) async {
    await openLogin(tester);
    await tester.pumpWidget(const SizedBox());
    await tester.pump();

    // No screen to show it on: nothing breaks.
    PushNotificationService.instance.handleForeground(
      const ForegroundPush(title: 'Account', body: 'Active again', data: {}),
    );
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Account — Active again'), findsNothing);
  });
}

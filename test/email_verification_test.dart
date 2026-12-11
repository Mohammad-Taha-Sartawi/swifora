// Confirming a new account's email (the owner, 2026-12-11): until the link
// in the sign-up email is opened, the account browses only. Its home shows
// a "confirm your email" card that sends the email again (once a minute)
// and goes away once the link was opened.
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/auth/auth_state.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/services/email_verification_service.dart';
import 'package:swifora/services/error_text.dart';
import 'package:swifora/widgets/email_verification_notice.dart';

import 'ux03_screen_harness.dart';

class _FakeService extends EmailVerificationService {
  _FakeService() : super(dio: Dio());

  EmailVerificationResult next = const EmailVerificationResult(sent: true);
  bool? pending = true;
  int resends = 0;
  int checks = 0;

  @override
  Future<EmailVerificationResult> resend(String token) async {
    resends += 1;
    return next;
  }

  @override
  Future<bool?> stillPending(String token) async {
    checks += 1;
    return pending;
  }
}

UserModel _user({bool pending = true}) => UserModel(
  id: 'u1',
  fullName: 'Lina',
  email: 'lina@example.com',
  phone: '0599000001',
  role: 'customer',
  area: 'Ramallah',
  publicId: 'C-1',
  emailVerificationPending: pending,
);

void main() {
  test('the account says whether its email still needs the link', () {
    final user = UserModel.fromJson({
      'id': 'u1',
      'email': 'a@example.com',
      'role': 'customer',
      'emailVerificationPending': true,
    });
    expect(user.emailVerificationPending, isTrue);
    expect(user.toJson()['emailVerificationPending'], isTrue);
    expect(
      UserModel.fromJson({'id': 'u2'}).emailVerificationPending,
      isFalse,
      reason: 'older accounts (and an older server) are never held',
    );
  });

  test('a refused action is explained in both languages', () {
    final data = {
      'error': 'أكّد بريدك الإلكتروني أولاً',
      'code': 'EMAIL_NOT_VERIFIED',
    };
    ErrorText.languageCode = 'en';
    expect(ErrorText.forResponse(403, data), contains('Confirm your email'));
    ErrorText.languageCode = 'ar';
    expect(ErrorText.forResponse(403, data), contains('أكّد بريدك'));
  });

  test('a sign-up under review says when its email still needs the link', () {
    expect(AuthPendingApproval(message: 'x').emailVerificationPending, isFalse);
    expect(
      AuthPendingApproval(
        message: 'x',
        emailVerificationPending: true,
      ).emailVerificationPending,
      isTrue,
    );
  });

  group('the home card', () {
    late _FakeService service;

    setUp(() => service = _FakeService());

    Future<void> pumpNotice(WidgetTester tester, {bool pending = true}) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      await tester.pumpWidget(
        harness.app(
          Scaffold(
            body: ListView(
              children: [
                EmailVerificationNotice(
                  user: _user(pending: pending),
                  token: 'test-token',
                  service: service,
                ),
              ],
            ),
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.pump();
    }

    testWidgets('is not shown once the email is confirmed', (tester) async {
      await pumpNotice(tester, pending: false);
      expect(find.byKey(const Key('emailVerificationNotice')), findsNothing);
    });

    testWidgets('says where the link went and that the app only browses', (
      tester,
    ) async {
      await pumpNotice(tester);
      expect(find.text('Confirm your email'), findsOneWidget);
      expect(find.textContaining('lina@example.com'), findsOneWidget);
      expect(find.textContaining('you can only browse'), findsOneWidget);
    });

    testWidgets('sends again, then waits a minute', (tester) async {
      await pumpNotice(tester);
      await tester.tap(find.byKey(const Key('emailVerificationResend')));
      await tester.pump();
      expect(service.resends, 1);
      expect(find.text('Resend in 60s'), findsOneWidget);
      await tester.tap(find.byKey(const Key('emailVerificationResend')));
      await tester.pump();
      expect(service.resends, 1, reason: 'the button waits');
      await tester.pump(const Duration(seconds: 61));
      expect(find.text('Resend the email'), findsOneWidget);
      // Let the message go away.
      await tester.pump(const Duration(seconds: 10));
    });

    testWidgets('a limit from the server is shown and waited out', (
      tester,
    ) async {
      service.next = const EmailVerificationResult(
        retryAfterSeconds: 30,
        error: 'Wait a little',
      );
      await pumpNotice(tester);
      await tester.tap(find.byKey(const Key('emailVerificationResend')));
      await tester.pump();
      expect(find.text('Wait a little'), findsOneWidget);
      expect(find.text('Resend in 30s'), findsOneWidget);
      await tester.pump(const Duration(seconds: 40));
    });

    testWidgets('goes away when the link was opened', (tester) async {
      await pumpNotice(tester);
      service.pending = false;
      await tester.tap(find.byKey(const Key('emailVerificationCheck')));
      await tester.pump();
      await tester.pump();
      expect(service.checks, 1);
      expect(find.byKey(const Key('emailVerificationNotice')), findsNothing);
      expect(find.textContaining('Your email is confirmed'), findsOneWidget);
      await tester.pump(const Duration(seconds: 10));
    });

    testWidgets('stays, and says so, while the link is not opened', (
      tester,
    ) async {
      await pumpNotice(tester);
      await tester.tap(find.byKey(const Key('emailVerificationCheck')));
      await tester.pump();
      await tester.pump();
      expect(find.byKey(const Key('emailVerificationNotice')), findsOneWidget);
      expect(find.textContaining('not confirmed yet'), findsOneWidget);
      await tester.pump(const Duration(seconds: 10));
    });
  });
}

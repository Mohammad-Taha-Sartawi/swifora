// The red window (the owner, 2026-12-16): what the user must not miss (the
// account frozen or deleted, a refused request, a stopped service) is a red
// window in the middle of the screen, not a line at the bottom, and «موافق»
// unlocks after a 5-second countdown. After signing up, the window says the
// review takes from one hour to 24 hours and where the answer comes.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/important_notice.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/important_alert.dart';

class _NoVault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;
  @override
  Future<void> write(String key, String value) async {}
  @override
  Future<void> delete(String key) async {}
}

class _StoresOff extends StoreService {
  @override
  Future<bool> isEnabled() async => false;
}

/// Answers every sign-in with [reply], or throws [refusal].
class _Gateway implements AuthGateway {
  _Gateway({this.refusal, this.reply});

  final AuthRequestException? refusal;
  final Map<String, dynamic>? reply;

  @override
  Future<Map<String, dynamic>> login(
    String email,
    String password,
    String role,
  ) async {
    if (refusal != null) throw refusal!;
    return reply!;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnimplementedError();
}

Widget _app(
  Widget home, {
  AuthGateway? gateway,
  Locale locale = const Locale('ar'),
}) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(create: (_) => NotificationBloc()),
    BlocProvider(
      create: (_) => AuthBloc(
        authService: gateway ?? _Gateway(reply: const {}),
        sessionStorage: SessionStorage(vault: _NoVault()),
        checkOnStart: false,
      ),
    ),
  ],
  child: MaterialApp(
    theme: AppTheme.light,
    locale: locale,
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: home,
  ),
);

ElevatedButton _okButton(WidgetTester tester) => tester.widget<ElevatedButton>(
  find.byKey(const Key('importantAlertOkButton')),
);

Future<void> _signIn(WidgetTester tester) async {
  await tester.enterText(find.byKey(const Key('emailField')), 'a@example.com');
  await tester.enterText(
    find.byKey(const Key('passwordField')),
    'Olive!Branch2026#Store',
  );
  final submit = find.text('تسجيل الدخول').last;
  await tester.ensureVisible(submit);
  await tester.tap(submit);
  await tester.pump();
  await tester.pump();
}

/// The countdown: the button is locked for 5 seconds, then closes it.
/// [another]: the next one waited its turn and opens at once.
Future<void> _waitAndConfirm(
  WidgetTester tester, {
  bool another = false,
}) async {
  expect(_okButton(tester).onPressed, isNull);
  expect(find.text('موافق (5)'), findsOneWidget);
  await tester.pump(const Duration(seconds: 4));
  expect(_okButton(tester).onPressed, isNull);
  expect(find.text('موافق (1)'), findsOneWidget);
  await tester.pump(const Duration(seconds: 1));
  expect(_okButton(tester).onPressed, isNotNull);
  expect(find.text('موافق'), findsOneWidget);
  await tester.tap(find.byKey(const Key('importantAlertOkButton')));
  await tester.pumpAndSettle();
  expect(
    find.byKey(const Key('importantAlert')),
    another ? findsOneWidget : findsNothing,
  );
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));
  setUp(ImportantNotice.take);

  group('the red window', () {
    testWidgets(
      'is red, cannot be closed before the countdown ends, then «موافق» closes it',
      (tester) async {
        await tester.pumpWidget(
          _app(
            Builder(
              builder: (context) => ElevatedButton(
                onPressed: () => showImportantAlert(
                  context,
                  title: 'تم تجميد حسابك',
                  message: 'السبب: مخالفة.',
                ),
                child: const Text('open'),
              ),
            ),
          ),
        );
        await tester.tap(find.text('open'));
        await tester.pump();

        expect(find.text('تم تجميد حسابك'), findsOneWidget);
        expect(find.text('السبب: مخالفة.'), findsOneWidget);
        final dialog = tester.widget<AlertDialog>(
          find.byKey(const Key('importantAlert')),
        );
        final context = tester.element(find.byKey(const Key('importantAlert')));
        final red = Theme.of(context).colorScheme.error;
        expect((dialog.shape! as RoundedRectangleBorder).side.color, red);
        final title = tester.widget<Text>(find.text('تم تجميد حسابك'));
        expect(title.style?.color, red);

        // Not by tapping outside, nor with the back button.
        await tester.tapAt(const Offset(5, 5));
        await tester.pump();
        await tester.binding.handlePopRoute();
        await tester.pump();
        expect(find.byKey(const Key('importantAlert')), findsOneWidget);

        await _waitAndConfirm(tester);
      },
    );

    testWidgets(
      'notices that matter open it on a home screen, one after another',
      (tester) async {
        final notices = StreamController<Map<String, dynamic>>.broadcast();
        addTearDown(notices.close);
        await tester.pumpWidget(_app(_Host(notices.stream)));

        // Not every notification: an order update stays as it was.
        notices.add({'type': 'order_completed', 'title': 'x', 'body': 'y'});
        await tester.pump();
        expect(find.byKey(const Key('importantAlert')), findsNothing);

        notices
          ..add({
            'type': 'account_deletion_declined',
            'title': 'طلب حذف حسابك',
            'body': 'لم تتم الموافقة على طلب حذف حسابك.',
          })
          ..add({
            'type': 'commission_frozen',
            'title': 'تم تجميد الحساب',
            'body': 'لعدم دفع العمولة.',
          });
        await tester.pump();
        await tester.pump();
        expect(find.text('لم تتم الموافقة على طلب حذف حسابك.'), findsOneWidget);
        expect(find.byKey(const Key('importantAlert')), findsOneWidget);
        await _waitAndConfirm(tester, another: true);

        // The next one waited its turn.
        expect(find.text('لم تتم الموافقة على طلب حذف حسابك.'), findsNothing);
        expect(find.text('لعدم دفع العمولة.'), findsOneWidget);
        await _waitAndConfirm(tester);
      },
    );
  });

  group('signing in', () {
    for (final (code, title) in [
      ('ACCOUNT_FROZEN', 'تم تجميد حسابك'),
      ('ACCOUNT_DELETED', 'تم حذف حسابك'),
      ('SIGNUP_REJECTED', 'لم تتم الموافقة على طلبك'),
    ]) {
      testWidgets('$code shows the server words in the red window', (
        tester,
      ) async {
        const words = 'تم تجميد حسابك. السبب: نشاط مشبوه.';
        await tester.pumpWidget(
          _app(
            LoginScreen(storeService: _StoresOff()),
            gateway: _Gateway(refusal: AuthRequestException(words, code: code)),
          ),
        );
        await tester.pumpAndSettle();
        await _signIn(tester);

        expect(find.byKey(const Key('importantAlert')), findsOneWidget);
        expect(
          find.descendant(
            of: find.byKey(const Key('importantAlert')),
            matching: find.text(title),
          ),
          findsOneWidget,
        );
        expect(find.text(words), findsOneWidget);
        // Not also a line at the bottom.
        expect(find.byType(SnackBar), findsNothing);
        await _waitAndConfirm(tester);
      });
    }

    testWidgets('a wrong password stays a line at the bottom', (tester) async {
      await tester.pumpWidget(
        _app(
          LoginScreen(storeService: _StoresOff()),
          gateway: _Gateway(
            refusal: const AuthRequestException(
              'wrong',
              code: 'INVALID_CREDENTIALS',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await _signIn(tester);
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.byKey(const Key('importantAlert')), findsNothing);
      expect(find.byType(SnackBar), findsOneWidget);
    });

    testWidgets(
      'an account under review says how long and where the answer comes',
      (tester) async {
        await tester.pumpWidget(
          _app(
            LoginScreen(storeService: _StoresOff()),
            gateway: _Gateway(
              refusal: const AuthRequestException(
                'حسابك قيد المراجعة من قبل الإدارة.',
                code: 'ACCOUNT_UNDER_REVIEW',
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await _signIn(tester);
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('pendingApprovalDialog')), findsOneWidget);
        expect(find.text('حسابك قيد المراجعة'), findsOneWidget);
        expect(find.text('حسابك قيد المراجعة من قبل الإدارة.'), findsOneWidget);
        expect(find.text('المراجعة تأخذ من ساعة إلى 24 ساعة.'), findsOneWidget);
        // Signing in, the number is not on screen: the sentence without it.
        expect(
          find.text(
            'سنخبرك بالنتيجة على الرقم الذي أدخلته، وعلى بريدك الإلكتروني إن أدخلته.',
          ),
          findsOneWidget,
        );
        await tester.tap(find.byKey(const Key('pendingApprovalOk')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('pendingApprovalDialog')), findsNothing);
      },
    );
  });

  group('the session ended by the team', () {
    testWidgets('a freeze: the sign-in screen opens with the reason, in red', (
      tester,
    ) async {
      ImportantNotice.keep(
        const ImportantNotice(
          ImportantNoticeKind.frozen,
          'تم تجميد حسابك. السبب: نشاط مشبوه.',
        ),
      );
      await tester.pumpWidget(_app(LoginScreen(storeService: _StoresOff())));
      await tester.pump();
      await tester.pump();
      expect(find.byKey(const Key('importantAlert')), findsOneWidget);
      expect(find.text('تم تجميد حسابك. السبب: نشاط مشبوه.'), findsOneWidget);
      await _waitAndConfirm(tester);
      // Once.
      expect(ImportantNotice.take(), isNull);
    });

    testWidgets('a deletion without words says it plainly', (tester) async {
      ImportantNotice.keep(const ImportantNotice(ImportantNoticeKind.deleted));
      await tester.pumpWidget(_app(LoginScreen(storeService: _StoresOff())));
      await tester.pump();
      await tester.pump();
      expect(
        find.descendant(
          of: find.byKey(const Key('importantAlert')),
          matching: find.text('تم حذف حسابك'),
        ),
        findsOneWidget,
      );
      expect(
        find.text('تم حذف هذا الحساب. يرجى إنشاء حساب جديد.'),
        findsOneWidget,
      );
      await _waitAndConfirm(tester);
    });

    test('a deletion is not replaced by a later freeze', () {
      ImportantNotice.keep(const ImportantNotice(ImportantNoticeKind.deleted));
      ImportantNotice.keep(
        const ImportantNotice(ImportantNoticeKind.frozen, 'later'),
      );
      expect(ImportantNotice.take()?.kind, ImportantNoticeKind.deleted);
      expect(ImportantNotice.take(), isNull);
    });

    test('the server says which refusal it is', () {
      Map<String, dynamic> refusal(String? state) => {
        'error': 'x',
        'code': 'ACCOUNT_INACTIVE',
        if (state != null) 'state': state,
      };
      expect(authErrorCode(refusal('frozen')), 'ACCOUNT_FROZEN');
      expect(authErrorCode(refusal('deleted')), 'ACCOUNT_DELETED');
      expect(authErrorCode(refusal('review')), 'ACCOUNT_UNDER_REVIEW');
      // An older server, or another refusal: as before.
      expect(authErrorCode(refusal(null)), 'ACCOUNT_INACTIVE');
      expect(authErrorCode(refusal('inactive')), 'ACCOUNT_INACTIVE');
      expect(authErrorCode({'code': 'SIGNUP_REJECTED'}), 'SIGNUP_REJECTED');
      expect(authErrorCode('not a map'), isNull);
      expect(ImportantNotice.kindOfState('frozen'), ImportantNoticeKind.frozen);
      expect(ImportantNotice.kindOfState('review'), isNull);
    });
  });
}

class _Host extends StatefulWidget {
  const _Host(this.notices);

  final Stream<Map<String, dynamic>> notices;

  @override
  State<_Host> createState() => _HostState();
}

class _HostState extends State<_Host> with ImportantAlertHost {
  @override
  void initState() {
    super.initState();
    listenForImportantNotices(widget.notices);
  }

  @override
  Widget build(BuildContext context) => const Scaffold(body: Text('home'));
}

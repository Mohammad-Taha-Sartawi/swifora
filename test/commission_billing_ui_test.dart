// Periodic commission collection in the driver app: the due notice and the
// freeze (banner and pop-up), and the "confirm payment" box under the sales
// number in "Pay now", where the driver enters the 8-digit code.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/provider_stats.dart';
import 'package:swifora/screens/commission_payment_screen.dart';
import 'package:swifora/services/provider_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/commission_billing_notice.dart';

Widget _app(
  Widget home, {
  Locale locale = const Locale('ar'),
  ThemeData? theme,
}) => MaterialApp(
  theme: theme ?? AppTheme.light,
  locale: locale,
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: home,
);

// 18:30 in Palestine (UTC+2 in December).
final _deadline = DateTime.utc(2026, 12, 20, 16, 30);

const _frozen = CommissionBilling(
  enabled: true,
  stage: CommissionBillingStage.frozen,
);

final _grace = CommissionBilling(
  enabled: true,
  stage: CommissionBillingStage.grace,
  graceEndsAt: _deadline,
);

/// Opens the payment screen from a button so its pop result can be read.
class _Opener extends StatefulWidget {
  final Widget screen;
  const _Opener(this.screen);

  @override
  State<_Opener> createState() => _OpenerState();
}

class _OpenerState extends State<_Opener> {
  Object? result = 'none';

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text('result:$result'),
          ElevatedButton(
            onPressed: () async {
              final value = await Navigator.push<bool>(
                context,
                MaterialPageRoute(builder: (_) => widget.screen),
              );
              setState(() => result = value);
            },
            child: const Text('open'),
          ),
        ],
      ),
    ),
  );
}

void main() {
  group('model', () {
    test('reads the collection state; older servers mean "off"', () {
      final stats = ProviderStats.fromJson({
        'dailyEarnings': 0,
        'monthlyEarnings': 0,
        'totalSuccessful': 0,
        'dailyOrderCount': 0,
        'dailyCommission': 0,
        'monthlyCommission': 0,
        'pendingOrdersCount': 0,
        'offeredOrdersCount': 0,
        'activeOrdersCount': 0,
        'commissionBilling': {
          'enabled': true,
          'stage': 'grace',
          'cycleDays': 10,
          'graceDays': 3,
          'graceEndsAt': '2026-12-20T16:30:00.000Z',
          'codeLockedUntil': null,
        },
      });
      expect(stats.commissionBilling.isInGrace, isTrue);
      expect(stats.commissionBilling.needsAttention, isTrue);
      expect(stats.commissionBilling.cycleDays, 10);
      expect(stats.commissionBilling.graceEndsAt, isNotNull);

      final frozen = CommissionBilling.fromJson({
        'enabled': true,
        'stage': 'frozen',
      });
      expect(frozen.isFrozen, isTrue);

      final old = CommissionBilling.fromJson(null);
      expect(old.stage, CommissionBillingStage.off);
      expect(old.needsAttention, isFalse);
    });
  });

  group('home banner and pop-up', () {
    testWidgets('grace: amount, 3 days and the deadline; pay opens payment', (
      tester,
    ) async {
      var paid = 0;
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: CommissionBillingBanner(
              billing: _grace,
              dueAmount: 12,
              onPay: () => paid++,
            ),
          ),
        ),
      );
      expect(find.text('عمولة المنصة مستحقة'), findsOneWidget);
      expect(
        find.textContaining(
          '(12 شيكل) خلال 3 أيام، قبل 20/12/2026 \u200E6:30 PM',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('تجميد الخدمة'), findsOneWidget);
      await tester.tap(find.byKey(const Key('commissionBillingPay')));
      expect(paid, 1);
    });

    testWidgets('frozen: says the account is frozen and to contact support', (
      tester,
    ) async {
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: CommissionBillingBanner(
              billing: _frozen,
              dueAmount: 7.5,
              onPay: () {},
            ),
          ),
        ),
      );
      expect(find.text('تم تجميد الحساب'), findsOneWidget);
      expect(find.textContaining('(7.50 شيكل)'), findsOneWidget);
      expect(find.textContaining('تواصل مع الدعم'), findsOneWidget);
      expect(find.text('تأكيد الدفع'), findsOneWidget);
    });

    testWidgets('nothing due: no banner', (tester) async {
      await tester.pumpWidget(
        _app(
          Scaffold(
            body: CommissionBillingBanner(
              billing: const CommissionBilling(
                enabled: true,
                stage: CommissionBillingStage.cycle,
              ),
              dueAmount: 5,
              onPay: () {},
            ),
          ),
        ),
      );
      expect(find.byKey(const Key('commissionBillingBanner')), findsNothing);
    });

    testWidgets('the pop-up returns true for "pay now", false for later', (
      tester,
    ) async {
      final results = <bool>[];
      await tester.pumpWidget(
        _app(
          Builder(
            builder: (context) => Scaffold(
              body: ElevatedButton(
                onPressed: () async => results.add(
                  await showCommissionBillingNotice(context, _grace, 12),
                ),
                child: const Text('show'),
              ),
            ),
          ),
          locale: const Locale('en'),
        ),
      );
      await tester.tap(find.text('show'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('commissionBillingDialog')), findsOneWidget);
      expect(find.text('Platform commission due'), findsOneWidget);
      expect(
        find.textContaining('within 3 days, before 20/12/2026 \u200E6:30 PM'),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const Key('commissionBillingDialogPay')));
      await tester.pumpAndSettle();

      await tester.tap(find.text('show'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Later'));
      await tester.pumpAndSettle();
      expect(results, [true, false]);
    });
  });

  group('payment code box', () {
    testWidgets('sits below the sales number; frozen notice on top', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1080, 4000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        _app(
          CommissionPaymentScreen(
            dueAmount: 9,
            billing: _frozen,
            confirmCode: (_) async => const PaymentCodeResult(success: true),
          ),
        ),
      );
      final notice = tester.getTopLeft(
        find.byKey(const Key('paymentBillingNotice')),
      );
      final sales = tester.getTopLeft(
        find.text(CommissionPaymentScreen.salesWhatsApp),
      );
      final box = tester.getTopLeft(find.byKey(const Key('paymentCodeCard')));
      expect(notice.dy < sales.dy, isTrue);
      expect(sales.dy < box.dy, isTrue);
      expect(find.text('رمز تأكيد الدفع'), findsOneWidget);
    });

    testWidgets('without a session the box is not shown', (tester) async {
      await tester.pumpWidget(
        _app(const CommissionPaymentScreen(dueAmount: 9)),
      );
      expect(find.byKey(const Key('paymentCodeCard')), findsNothing);
    });

    testWidgets('accepts digits only, 8 at most, and checks before sending', (
      tester,
    ) async {
      final sent = <String>[];
      await tester.pumpWidget(
        _app(
          CommissionPaymentScreen(
            dueAmount: 9,
            confirmCode: (code) async {
              sent.add(code);
              return const PaymentCodeResult(success: true);
            },
          ),
        ),
      );
      await tester.enterText(
        find.byKey(const Key('paymentCodeField')),
        '12a34',
      );
      final field = tester.widget<TextField>(
        find.byKey(const Key('paymentCodeField')),
      );
      expect(field.controller!.text, '1234');

      await tester.ensureVisible(find.byKey(const Key('paymentCodeSubmit')));
      await tester.tap(find.byKey(const Key('paymentCodeSubmit')));
      await tester.pump();
      expect(find.text('أدخل رمز التأكيد المكوّن من 8 أرقام.'), findsOneWidget);
      expect(sent, isEmpty);

      await tester.enterText(
        find.byKey(const Key('paymentCodeField')),
        '1234567890',
      );
      expect(
        tester
            .widget<TextField>(find.byKey(const Key('paymentCodeField')))
            .controller!
            .text,
        '12345678',
      );
    });

    testWidgets('a wrong code shows the reason and the attempts left', (
      tester,
    ) async {
      await tester.pumpWidget(
        _app(
          CommissionPaymentScreen(
            dueAmount: 9,
            confirmCode: (_) async => const PaymentCodeResult(
              success: false,
              errorCode: 'CODE_INVALID',
              attemptsLeft: 3,
            ),
          ),
        ),
      );
      await tester.enterText(
        find.byKey(const Key('paymentCodeField')),
        '11112222',
      );
      await tester.ensureVisible(find.byKey(const Key('paymentCodeSubmit')));
      await tester.tap(find.byKey(const Key('paymentCodeSubmit')));
      await tester.pumpAndSettle();
      expect(
        find.text('رمز التأكيد غير صحيح. المحاولات المتبقية: 3'),
        findsOneWidget,
      );
      // Still on the screen, ready for another try.
      expect(find.byKey(const Key('paymentCodeCard')), findsOneWidget);
    });

    testWidgets('expired and locked codes say what to do', (tester) async {
      var next = const PaymentCodeResult(
        success: false,
        errorCode: 'CODE_EXPIRED',
      );
      await tester.pumpWidget(
        _app(
          CommissionPaymentScreen(dueAmount: 9, confirmCode: (_) async => next),
          locale: const Locale('en'),
        ),
      );
      await tester.enterText(
        find.byKey(const Key('paymentCodeField')),
        '11112222',
      );
      await tester.ensureVisible(find.byKey(const Key('paymentCodeSubmit')));
      await tester.tap(find.byKey(const Key('paymentCodeSubmit')));
      await tester.pumpAndSettle();
      expect(find.textContaining('has expired'), findsOneWidget);

      next = const PaymentCodeResult(success: false, errorCode: 'CODE_LOCKED');
      await tester.tap(find.byKey(const Key('paymentCodeSubmit')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Try again in an hour'), findsOneWidget);
    });

    testWidgets('the right code confirms, sends once and returns to home', (
      tester,
    ) async {
      final sent = <String>[];
      await tester.pumpWidget(
        _app(
          _Opener(
            CommissionPaymentScreen(
              dueAmount: 9,
              billing: _frozen,
              confirmCode: (code) async {
                sent.add(code);
                return const PaymentCodeResult(
                  success: true,
                  amount: 9,
                  unfrozen: true,
                );
              },
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('paymentCodeField')),
        '48213975',
      );
      await tester.ensureVisible(find.byKey(const Key('paymentCodeSubmit')));
      await tester.tap(find.byKey(const Key('paymentCodeSubmit')));
      await tester.pump();
      expect(
        find.text('تم تأكيد دفع المستحقات وإعادة تفعيل حسابك'),
        findsWidgets,
      );
      await tester.pumpAndSettle();
      expect(sent, ['48213975']);
      expect(find.text('result:true'), findsOneWidget);
    });

    testWidgets('a lock reported by the server shows when the screen opens', (
      tester,
    ) async {
      await tester.pumpWidget(
        _app(
          CommissionPaymentScreen(
            dueAmount: 9,
            billing: CommissionBilling(
              enabled: true,
              stage: CommissionBillingStage.frozen,
              codeLockedUntil: DateTime.now().add(const Duration(minutes: 40)),
            ),
            confirmCode: (_) async => const PaymentCodeResult(success: true),
          ),
        ),
      );
      expect(
        find.textContaining('تم إيقاف إدخال الرمز مؤقتاً'),
        findsOneWidget,
      );
    });

    testWidgets('dark theme renders the screen with the box', (tester) async {
      await tester.pumpWidget(
        _app(
          CommissionPaymentScreen(
            dueAmount: 9,
            billing: _grace,
            confirmCode: (_) async => const PaymentCodeResult(success: true),
          ),
          theme: AppTheme.dark,
        ),
      );
      expect(find.byKey(const Key('paymentCodeCard')), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });
}

// Amounts (the owner, 2026-12-23): always with their agorot and «₪» after
// them, in both languages, never rounded. Paying the platform goes down to
// a whole shekel and the agorot stay for next time; under one shekel
// nothing is asked for.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/provider_stats.dart';
import 'package:swifora/screens/commission_payment_screen.dart';
import 'package:swifora/screens/offered_orders_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/screens/store_billing_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/commission_plan_service.dart';
import 'package:swifora/services/money.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/store_weight.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/commission_billing_notice.dart';
import 'package:swifora/widgets/commission_plan_picker.dart';

import 'ux03_screen_harness.dart';

Widget _app(Widget home, {Locale locale = const Locale('ar')}) => MaterialApp(
  theme: AppTheme.light,
  locale: locale,
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: home,
);

CommissionBilling _billing(String stage) => CommissionBilling.fromJson({
  'enabled': true,
  'stage': stage,
  'graceEndsAt': '2026-12-28T10:00:00.000Z',
});

class _Stores extends StoreService {
  _Stores(this.account);

  final StoreBilling account;

  @override
  Future<StoreBilling> billing(String token) async => account;
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  test('an amount always has two decimals and ₪', () {
    expect(moneyText(12.5), '12.50 ₪');
    expect(moneyText(12), '12.00 ₪');
    expect(moneyText(0), '0.00 ₪');
    expect(moneyText(1240), '1240.00 ₪');
    expect(moneyText(0.1 + 0.2), '0.30 ₪');
    expect(moneyText(48.839999999999996), '48.84 ₪');
    expect(moneyText(-5.25), '-5.25 ₪');
    // Never "-0.00".
    expect(moneyText(-0.001), '0.00 ₪');
    expect(storeByAmountText(20, true), 'بـ20.00 ₪');
    expect(storeByAmountText(20, false), '20.00 ₪');
    // As the server sent it: a number, or one written as text.
    expect(moneyOf(12), 12);
    expect(moneyOf('12.5'), 12.5);
    expect(moneyOf(null), 0);
    // A percent, or a number to type over, stays short.
    expect(plainNumber(16), '16');
    expect(plainNumber(7.5), '7.5');
    expect(plainNumber(7.25), '7.25');
    expect(plainNumber(10), '10');
  });

  test('paying goes down to a whole shekel; a newer server says it', () {
    expect(payableNow(48.84), 48);
    expect(payableNow(48), 48);
    expect(payableNow(47.99999999999999), 48);
    expect(payableNow(0.99), 0);
    expect(payableNow(0), 0);
    expect(payableNow(-3.5), 0);
    expect(payableNow(48.84, 40), 40);

    expect(_billing('grace').asksToPay(1), isTrue);
    expect(_billing('grace').asksToPay(0.99), isFalse);
    expect(_billing('cycle').asksToPay(50), isFalse);
    // Closed until it is paid: the reason stays on screen.
    expect(_billing('frozen').asksToPay(0.5), isTrue);

    StoreBilling store(num owed, {num? payable}) => StoreBilling.fromJson({
      'stage': 'grace',
      'owed': owed,
      'payable': ?payable,
    });
    expect(store(0.6).due, isFalse);
    expect(store(12.6).due, isTrue);
    expect(store(12.6).payableNow, 12);
    expect(store(12.6, payable: 10).payableNow, 10);

    // A rest under one shekel does not stop a change of plan.
    expect(const CommissionPlanState(owed: 0.84).canChange, isTrue);
    expect(const CommissionPlanState(owed: 1).canChange, isFalse);
  });

  testWidgets('a percent plan is a percent; a fixed one an amount', (
    tester,
  ) async {
    late BuildContext context;
    await tester.pumpWidget(
      _app(
        Builder(
          builder: (c) {
            context = c;
            return const SizedBox();
          },
        ),
        locale: const Locale('en'),
      ),
    );
    expect(
      commissionPlanDetails(
        context,
        const CommissionPlans(perOrderType: 'percent', perOrderValue: 10),
        CommissionPlans.perOrder,
      ),
      startsWith('10% of each'),
    );
    expect(
      commissionPlanDetails(
        context,
        const CommissionPlans(perOrderType: 'fixed', perOrderValue: 1.5),
        CommissionPlans.perOrder,
      ),
      startsWith('1.50 ₪ per'),
    );
  });

  testWidgets('the payment screen: what is owed, what to pay, what waits', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        CommissionPaymentScreen(
          dueAmount: 48.84,
          token: 't',
          billing: _billing('grace'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('48.84 ₪'), findsOneWidget);
    expect(
      find.text('ادفع الآن 48.00 ₪، والباقي 0.84 ₪ يبقى للمرة القادمة.'),
      findsOneWidget,
    );
    // Whole already: nothing to add.
    await tester.pumpWidget(
      _app(const CommissionPaymentScreen(dueAmount: 48, token: 't')),
    );
    await tester.pumpAndSettle();
    expect(find.text('48.00 ₪'), findsOneWidget);
    expect(find.byKey(const Key('payNowLine')), findsNothing);
  });

  testWidgets('the due notice asks for whole shekels, and not under one', (
    tester,
  ) async {
    Future<void> banner(double due) => tester.pumpWidget(
      _app(
        Scaffold(
          body: CommissionBillingBanner(
            billing: _billing('grace'),
            dueAmount: due,
            onPay: () {},
          ),
        ),
        locale: const Locale('en'),
      ),
    );
    await banner(30.25);
    expect(find.textContaining('due (30.25 ₪)'), findsOneWidget);
    expect(find.textContaining('Pay 30.00 ₪ now'), findsOneWidget);
    await banner(0.84);
    expect(find.byKey(const Key('commissionBillingBanner')), findsNothing);
  });

  group('screens', () {
    late Ux03Harness harness;
    setUp(() => harness = Ux03Harness()..api.reset());
    tearDown(() => harness.dispose());

    Future<void> home(WidgetTester tester, double due) async {
      harness.api.statsJson = {
        ...harness.api.statsJson,
        'totalCommissionDue': due,
        'commissionBilling': {
          'enabled': true,
          'stage': 'grace',
          'graceEndsAt': '2026-12-28T10:00:00.000Z',
        },
      };
      await tester.pumpWidget(
        harness.app(
          ProviderHomeScreen(
            key: ValueKey(due),
            user: Ux03Harness.provider,
            token: 't',
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('ar'),
        ),
      );
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    Future<void> earnings(WidgetTester tester) async {
      await tester.tap(find.byKey(const Key('nav_nav_earnings')));
      await tester.pump(const Duration(milliseconds: 500));
    }

    testWidgets('the driver\'s home asks for nothing under one shekel', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(800, 5000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await home(tester, 0.84);
      expect(find.byKey(const Key('commissionBillingBanner')), findsNothing);
      expect(find.byKey(const Key('commissionBillingDialog')), findsNothing);
      await earnings(tester);
      expect(find.text('0.84 ₪'), findsOneWidget);
      expect(
        find.text('أقل من شيكل واحد: لا شيء تدفعه الآن، ويبقى للمرة القادمة.'),
        findsOneWidget,
      );
      expect(find.byKey(const Key('payCommissionButton')), findsNothing);
    });

    testWidgets('one shekel or more: the button, and what waits', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(800, 5000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await home(tester, 48.84);
      final dialog = find.byKey(const Key('commissionBillingDialog'));
      expect(dialog, findsOneWidget);
      await tester.tap(
        find.descendant(of: dialog, matching: find.byType(TextButton)),
      );
      await tester.pump(const Duration(milliseconds: 500));
      await earnings(tester);
      final card = find.byKey(const Key('driverCommissionCard'));
      expect(
        find.descendant(
          of: card,
          matching: find.text(
            'ادفع الآن 48.00 ₪، والباقي 0.84 ₪ يبقى للمرة القادمة.',
          ),
        ),
        findsOneWidget,
      );
      expect(find.byKey(const Key('payCommissionButton')), findsOneWidget);
    });

    testWidgets('an offer of 12.5 reads 12.50, not 13', (tester) async {
      final orders = [
        {
          '_id': 'o1',
          'type': 'product',
          'status': 'offered',
          'description': 'خبز',
          'area': 'رفيديا',
          'offeredPrice': 12.5,
          'offeredTime': 20,
        },
      ];
      harness.api.offeredOrders = orders;
      await tester.pumpWidget(
        harness.app(
          OfferedOrdersScreen(orders: orders, token: 't'),
          themeMode: ThemeMode.light,
          locale: const Locale('ar'),
        ),
      );
      for (var i = 0; i < 5; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(find.text('12.50 ₪'), findsOneWidget);
    });
  });

  testWidgets('the store\'s account: whole shekels, nothing under one', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    Future<void> open(double owed) async {
      await tester.pumpWidget(
        _app(
          StoreBillingScreen(
            key: ValueKey(owed),
            token: 't',
            service: _Stores(
              StoreBilling.fromJson({
                'plan': 'commission',
                'commissionType': 'percent',
                'commissionValue': 10,
                'enabled': true,
                'stage': 'grace',
                'graceEndsAt': '2026-12-28T10:00:00.000Z',
                'owed': owed,
              }),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    await open(100.4);
    expect(find.text('100.40 ₪'), findsOneWidget);
    expect(
      find.text('ادفع الآن 100.00 ₪، والباقي 0.40 ₪ يبقى للمرة القادمة.'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('storeBillingNotice')), findsOneWidget);
    expect(find.byKey(const Key('storeBillingCodeCard')), findsOneWidget);

    await open(0.4);
    expect(find.text('0.40 ₪'), findsOneWidget);
    expect(find.textContaining('أقل من شيكل واحد'), findsOneWidget);
    expect(find.byKey(const Key('storeBillingNotice')), findsNothing);
    expect(find.byKey(const Key('storeBillingCodeCard')), findsNothing);
  });
}

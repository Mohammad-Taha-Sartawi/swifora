import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/driver_invoice.dart';
import 'package:swifora/models/store_billing.dart';
import 'package:swifora/screens/commission_plan_screen.dart';
import 'package:swifora/services/commission_plan_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/commission_plan_picker.dart';

/// The plans' values as the dashboard set them, and the account's plan.
class _FakePlans implements CommissionPlanApi {
  CommissionPlanState state;
  CommissionPlanException? refuse;
  final changes = <String>[];
  bool? askedStore;

  _FakePlans(this.state);

  @override
  Future<CommissionPlans> plans() async => const CommissionPlans(
    perOrderValue: 1,
    vatPercent: 16,
    subscriptionAmount: 149,
  );

  @override
  Future<CommissionPlanState> current(
    String token, {
    required bool store,
  }) async {
    askedStore = store;
    return state;
  }

  @override
  Future<CommissionPlanState> change(
    String token,
    String plan, {
    required bool store,
  }) async {
    changes.add(plan);
    if (refuse != null) throw refuse!;
    // The change is made at once (the owner, 2026-12-10).
    state = CommissionPlanState(plan: plan, settings: state.settings);
    return state;
  }
}

Widget _app(Widget child) => MaterialApp(
  theme: AppTheme.light,
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: child,
);

void main() {
  testWidgets('sign-up: both plans with their values; one must be picked', (
    tester,
  ) async {
    String? picked;
    final form = GlobalKey<FormState>();
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => Form(
              key: form,
              child: ListView(
                children: [
                  CommissionPlanPicker(
                    value: picked,
                    api: _FakePlans(const CommissionPlanState()),
                    onChanged: (plan) => setState(() => picked = plan),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('عمولة على كل طلب ناجح'), findsOneWidget);
    expect(
      find.text('1.00 ₪ على كل طلب ناجح + ضريبة القيمة المضافة 16%'),
      findsOneWidget,
    );
    expect(find.text('اشتراك شهري ثابت'), findsOneWidget);
    expect(
      find.text(
        '149.00 ₪ كل 30 يوماً مهما كان عدد طلباتك، تُحسب أول كل شهر وتُدفع خلاله. ضريبة القيمة المضافة: 0.00 ₪',
      ),
      findsOneWidget,
    );

    // Nothing picked: the form says so.
    expect(form.currentState!.validate(), isFalse);
    await tester.pump();
    expect(find.byKey(const Key('commissionPlanError')), findsOneWidget);

    await tester.tap(
      find.byKey(const Key('commissionPlanOption:subscription')),
    );
    await tester.pump();
    expect(picked, CommissionPlans.subscription);
    expect(form.currentState!.validate(), isTrue);
  });

  testWidgets('owing: changing the plan shows the dues popup with "pay"', (
    tester,
  ) async {
    final api = _FakePlans(
      const CommissionPlanState(plan: CommissionPlans.perOrder, owed: 12.76),
    );
    double? paying;
    await tester.pumpWidget(
      _app(
        CommissionPlanScreen(
          token: 't',
          api: api,
          openPayment: (_, owed) => paying = owed,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(api.askedStore, isFalse);
    expect(find.byKey(const Key('commissionPlanCurrent')), findsOneWidget);

    await tester.tap(find.byKey(const Key('commissionPlanCard:subscription')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('commissionPlanDuesDialog')), findsOneWidget);
    expect(
      find.textContaining('لا يمكن تغيير عمولة المنصة إلا بعد دفع كامل'),
      findsOneWidget,
    );
    expect(find.textContaining('12.76'), findsOneWidget);
    expect(api.changes, isEmpty, reason: 'nothing is sent while owing');

    await tester.tap(find.byKey(const Key('commissionPlanPayDues')));
    await tester.pumpAndSettle();
    expect(paying, 12.76);
  });

  testWidgets('nothing owed: the subscription starts after confirming; '
      'going back is made at once too', (tester) async {
    final api = _FakePlans(
      const CommissionPlanState(plan: CommissionPlans.perOrder),
    );
    await tester.pumpWidget(
      _app(CommissionPlanScreen(token: 't', store: true, api: api)),
    );
    await tester.pumpAndSettle();
    expect(api.askedStore, isTrue);

    await tester.tap(find.byKey(const Key('commissionPlanCard:subscription')));
    await tester.pumpAndSettle();
    expect(find.text('تغيير خطة العمولة؟'), findsOneWidget);
    await tester.tap(find.text('تأكيد'));
    await tester.pumpAndSettle();
    expect(api.changes, [CommissionPlans.subscription]);
    expect(find.text('تم تغيير خطة العمولة'), findsOneWidget);

    await tester.tap(find.byKey(const Key('commissionPlanCard:per_order')));
    await tester.pumpAndSettle();
    expect(
      find.text(
        'تبدأ العمولة على كل طلب من الآن، ولا يُحسب عليك اشتراك الشهر القادم.',
      ),
      findsOneWidget,
    );
    await tester.tap(find.text('تأكيد'));
    await tester.pumpAndSettle();
    expect(api.changes.last, CommissionPlans.perOrder);
    expect(find.byKey(const Key('commissionPlanPending')), findsNothing);
    expect(find.text('تم تغيير خطة العمولة'), findsOneWidget);
  });

  testWidgets('a refusal from the server for dues opens the same popup', (
    tester,
  ) async {
    final api =
        _FakePlans(const CommissionPlanState(plan: CommissionPlans.perOrder))
          ..refuse = const CommissionPlanException(
            'COMMISSION_DUE',
            'owed',
            amount: 1.16,
          );
    await tester.pumpWidget(_app(CommissionPlanScreen(token: 't', api: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('commissionPlanCard:subscription')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('تأكيد'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('commissionPlanDuesDialog')), findsOneWidget);
    expect(find.textContaining('1.16'), findsOneWidget);
  });

  test('invoices read the VAT and the subscription', () {
    final driver = DriverInvoice.fromJson({
      'id': '1',
      'code': 'INV-000001',
      'plan': 'per_order',
      'commission': 2.32,
      'commissionBeforeVat': 2,
      'vat': 0.32,
      'vatPercent': 16,
    });
    expect(driver.vat, 0.32);
    expect(driver.commissionBeforeVat, 2);
    expect(driver.vatPercent, 16);
    final monthly = DriverInvoice.fromJson({
      'id': '2',
      'code': 'INV-000002',
      'plan': 'subscription',
      'subscription': 149,
    });
    expect(monthly.plan, 'subscription');
    expect(monthly.subscription, 149);
    // An invoice from before the plans: the commission is all before VAT.
    final old = DriverInvoice.fromJson({
      'id': '3',
      'code': 'INV-000003',
      'commission': 5,
    });
    expect(old.commissionBeforeVat, 5);
    expect(old.vat, 0);

    final store = StoreInvoice.fromJson({
      'id': 's',
      'code': 'SINV-000001',
      'plan': 'per_order',
      'vatPercent': 16,
      'vatTotal': 0.16,
      'totalBeforeVat': 1,
    });
    expect(store.vatTotal, 0.16);
    expect(store.totalBeforeVat, 1);
  });
}

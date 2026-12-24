// What a store pays the platform (docs/stores/requirements.md items 13 and
// 14): the home shows what it owes and a notice when it is due or frozen;
// "حسابي مع المنصة" shows the plan, the deadline, the code box, invoices
// and lines; a payment code typed there settles it; a frozen store cannot
// open itself; the billing notices open the account.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/store_billing_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/insurance_wallet_row.dart';

final _graceEnds = DateTime(2026, 12, 10, 18, 30);

StoreBilling _due({double owed = 100}) => StoreBilling.fromJson({
  'plan': 'subscription',
  'subscriptionAmount': 100,
  'enabled': true,
  'stage': 'grace',
  'cycleDays': 30,
  'graceEndsAt': _graceEnds.toUtc().toIso8601String(),
  'owed': owed,
  'entries': [
    {
      'id': 'e1',
      'kind': 'subscription',
      'amount': 100,
      'at': '2026-12-07T10:00:00.000Z',
    },
    {
      'id': 'e2',
      'kind': 'commission',
      'amount': 4.5,
      'at': '2026-12-05T10:00:00.000Z',
      'storeOrderId': '0123456789abcdef01234567',
      'goodsPrice': 45,
      'rateType': 'percent',
      'rateValue': 10,
      'voided': true,
    },
  ],
  'invoices': [],
});

const _paidBilling = StoreBilling(
  plan: 'subscription',
  subscriptionAmount: 100,
  enabled: true,
  stage: StoreBillingStage.cycle,
  invoices: [
    StoreInvoiceSummary(
      id: 'inv1',
      code: 'SINV-000001',
      totalDue: 100,
      paidAmount: 100,
    ),
  ],
);

class _FakeStoreService extends StoreService {
  _FakeStoreService({required this.account, this.frozenOnOpen = false});

  StoreBilling account;
  final bool frozenOnOpen;
  final List<String> codes = [];

  @override
  Future<StoreProfile> me(String token) async => StoreProfile(
    id: 's1',
    name: 'مطعم الزيتون',
    sectionName: 'مطاعم',
    description: '',
    phone: '0599123456',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    lat: 31.9,
    lng: 35.2,
    ownerName: 'محمد',
    billing: account,
  );

  @override
  Future<StoreBilling> billing(String token) async => account;

  @override
  Future<bool> setOpen(String token, bool open) async {
    if (frozenOnOpen) {
      throw const StoreRequestException(
        'متجرك مغلق مؤقتاً لعدم دفع مستحقات المنصة.',
        code: 'STORE_BILLING_FROZEN',
      );
    }
    return open;
  }

  @override
  Future<StoreCodeResult> confirmBillingCode(String token, String code) async {
    codes.add(code);
    if (code != '12345678') {
      throw const StoreRequestException(
        'رمز تأكيد الدفع غير صحيح.',
        code: 'CODE_INVALID',
        attemptsLeft: 4,
      );
    }
    account = _paidBilling;
    return const StoreCodeResult(
      amount: 100,
      remaining: 0,
      invoiceCode: 'SINV-000001',
      billing: _paidBilling,
    );
  }

  @override
  Future<StoreInvoice> billingInvoice(String token, String id) async =>
      const StoreInvoice(
        id: 'inv1',
        code: 'SINV-000001',
        storeName: 'مطعم الزيتون',
        lines: [
          StoreInvoiceLine(
            kind: 'subscription',
            amount: 100,
            description: 'اشتراك الدورة',
          ),
        ],
        totalDue: 100,
        paidAmount: 100,
      );
}

class _NoStoreOrders extends StoreOrderService {
  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      const StoreOrderList();
}

Widget _app(Widget home) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(create: (_) => NotificationBloc()),
  ],
  child: MaterialApp(
    theme: AppTheme.light,
    locale: const Locale('ar'),
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: home,
  ),
);

Widget _home(_FakeStoreService service) => _app(
  StoreHomeScreen(
    live: false,
    orderService: _NoStoreOrders(),
    user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
    token: 't',
    service: service,
  ),
);

void _tall(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 2200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  test('the billing is read as the server sends it', () {
    final billing = _due();
    expect(billing.stage, StoreBillingStage.grace);
    expect(billing.due, isTrue);
    expect(billing.frozen, isFalse);
    expect(billing.owed, 100);
    expect(billing.entries.last.voided, isTrue);
    expect(billing.entries.last.goodsPrice, 45);
    expect(StoreBilling.fromJson(null).stage, StoreBillingStage.off);
  });

  testWidgets(
    'the home shows what is owed, the notice, and opens the account',
    (tester) async {
      _tall(tester);
      final service = _FakeStoreService(account: _due());
      await tester.pumpWidget(_home(service));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('storeBillingNotice')), findsOneWidget);
      expect(find.textContaining('ادفعها قبل'), findsOneWidget);
      expect(find.byKey(const Key('storeBillingRow')), findsOneWidget);
      expect(find.text('عليك 100.00 ₪'), findsOneWidget);

      await tester.tap(find.byKey(const Key('storeBillingRow')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreBillingScreen), findsOneWidget);
      expect(find.byKey(const Key('storeBillingOwed')), findsOneWidget);
      expect(find.text('اشتراك 100.00 ₪ كل شهر'), findsOneWidget);
      expect(find.textContaining('آخر موعد للدفع'), findsOneWidget);
      expect(find.byKey(const Key('storeBillingCodeCard')), findsOneWidget);
      expect(find.text('اشتراك الدورة'), findsOneWidget);
      expect(find.textContaining('عمولة طلب #01234567'), findsOneWidget);
      expect(find.textContaining('أُلغيت'), findsOneWidget);

      // A wrong code: the server's reason and the attempts left.
      await tester.enterText(
        find.byKey(const Key('storeBillingCodeField')),
        '11111111',
      );
      await tester.tap(find.byKey(const Key('storeBillingCodeSubmit')));
      await tester.pumpAndSettle();
      expect(find.textContaining('المحاولات المتبقية: 4'), findsOneWidget);

      // Too short: refused here, nothing sent.
      await tester.enterText(
        find.byKey(const Key('storeBillingCodeField')),
        '12',
      );
      await tester.tap(find.byKey(const Key('storeBillingCodeSubmit')));
      await tester.pumpAndSettle();
      expect(find.text('رمز تأكيد الدفع 8 أرقام.'), findsOneWidget);
      expect(service.codes, ['11111111']);

      // The right code, typed in Arabic digits: settled, the invoice listed.
      await tester.enterText(
        find.byKey(const Key('storeBillingCodeField')),
        '١٢٣٤٥٦٧٨',
      );
      await tester.tap(find.byKey(const Key('storeBillingCodeSubmit')));
      await tester.pumpAndSettle();
      expect(service.codes.last, '12345678');
      expect(find.byKey(const Key('storeBillingCodeCard')), findsNothing);
      expect(find.text('0.00 ₪'), findsOneWidget);

      await tester.tap(find.byKey(const Key('storeInvoice-inv1')));
      await tester.pumpAndSettle();
      expect(find.byType(StoreInvoiceScreen), findsOneWidget);
      expect(find.byKey(const Key('storeInvoiceCode')), findsOneWidget);
      expect(find.text('اشتراك الدورة'), findsOneWidget);

      // Back home: the notice is gone.
      tester.state<NavigatorState>(find.byType(Navigator)).pop();
      await tester.pumpAndSettle();
      tester.state<NavigatorState>(find.byType(Navigator)).pop();
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeBillingNotice')), findsNothing);
    },
  );

  // «محفظة التأمين» last on the store's home (the owner, 2026-12-18).
  testWidgets('the insurance wallet is the last row of the home', (
    tester,
  ) async {
    _tall(tester);
    await tester.pumpWidget(_home(_FakeStoreService(account: _due())));
    await tester.pumpAndSettle();
    final row = find.byKey(const Key('homeInsuranceWallet'));
    await tester.scrollUntilVisible(row, 200);
    expect(row, findsOneWidget);
    expect(find.text('اللي جمعته للمنصة واللي رجعلك'), findsOneWidget);
    final list = tester.widget<ListView>(find.byType(ListView).first);
    final children =
        (list.childrenDelegate as SliverChildListDelegate).children;
    expect(children.last, isA<InsuranceWalletRow>());
  });

  testWidgets('a frozen store sees why it is closed and cannot open', (
    tester,
  ) async {
    _tall(tester);
    final frozen = StoreBilling.fromJson({
      'plan': 'commission',
      'commissionType': 'percent',
      'commissionValue': 10,
      'enabled': true,
      'stage': 'frozen',
      'frozenAt': '2026-12-07T10:00:00.000Z',
      'owed': 25,
    });
    await tester.pumpWidget(
      _home(_FakeStoreService(account: frozen, frozenOnOpen: true)),
    );
    await tester.pumpAndSettle();
    expect(
      find.textContaining('متجرك مغلق مؤقتاً لعدم دفع 25.00 ₪'),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const Key('storeOpenSwitch')));
    await tester.pumpAndSettle();
    expect(
      find.textContaining('متجرك مغلق مؤقتاً لعدم دفع مستحقات المنصة'),
      findsOneWidget,
    );
  });

  // The owner, 2026-12-24: a payment the team undid, and the code's hours.
  testWidgets('an undone payment and its invoice are marked', (tester) async {
    _tall(tester);
    final account = StoreBilling.fromJson({
      'plan': 'commission',
      'enabled': true,
      'stage': 'grace',
      'graceEndsAt': _graceEnds.toUtc().toIso8601String(),
      'owed': 25,
      'codeHours': 48,
      'entries': [
        {
          'id': 'p1',
          'kind': 'payment',
          'amount': -25,
          'voided': true,
          'voidReason': 'payment_undone',
        },
        {
          'id': 'c1',
          'kind': 'commission',
          'amount': 1,
          'voided': true,
          'voidReason': 'delivery_cancelled',
        },
      ],
      'invoices': [
        {'id': 'i1', 'code': 'SINV-000002', 'paidAmount': 25, 'voided': true},
      ],
    });
    await tester.pumpWidget(
      _app(
        StoreBillingScreen(
          token: 't',
          service: _FakeStoreService(account: account),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('تراجع عنها فريق سويفورا'), findsOneWidget);
    expect(find.textContaining('أُلغي التوصيل'), findsOneWidget);
    expect(find.textContaining('ملغاة'), findsOneWidget);
    expect(find.textContaining('ولمدة 48 ساعة'), findsOneWidget);
    // An older server does not say the hours.
    expect(StoreBilling.fromJson({'plan': 'none'}).codeHours, 24);
  });

  test('the billing notices open the store account', () {
    for (final type in NotificationRouter.storeBillingTypes) {
      expect(
        NotificationRouter.pageFor(type: type, orderId: '', token: 't'),
        isA<StoreBillingScreen>(),
        reason: type,
      );
    }
  });
}

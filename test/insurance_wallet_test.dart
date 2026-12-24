// The order insurance in the app (the owner, 2026-12-13): the shekel on an
// offer's price, the debt asked before a new order, what the driver collects
// and whose it is, and the wallet screen.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/driver_invoice.dart';
import 'package:swifora/models/offer_model.dart';
import 'package:swifora/screens/insurance_wallet_screen.dart';
import 'package:swifora/services/insurance_service.dart';
import 'package:swifora/services/money.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/insurance_debt_dialog.dart';
import 'package:swifora/widgets/order_card_parts.dart';

class _FakeInsurance extends InsuranceService {
  _FakeInsurance(this.json);

  final Map<String, dynamic> json;

  @override
  Future<InsuranceWallet> mine(String token) async =>
      InsuranceWallet.fromJson(json);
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

const _owing = {
  'enabled': true,
  'fee': 1,
  'credit': 0,
  'debt': 7,
  'pending': 0,
  'toPay': 7,
  'minPayment': 2,
  'entries': [
    {
      'kind': 'debt',
      'label': 'دين تأمين',
      'amount': -10,
      'state': 'settled',
      'note': 'رفض الاستلام',
      'at': '2026-12-13T10:00:00Z',
    },
    {
      'kind': 'fee',
      'label': 'تأمين طلب',
      'amount': 1,
      'state': 'voided',
      'note': '',
      'at': '2026-12-13T09:00:00Z',
    },
  ],
  'debts': [
    {
      'orderId': '665f1c2b9a0b4c0012345678',
      'description': 'خبز',
      'reason': 'رفض الاستلام',
      'total': 10,
      'left': 7,
    },
  ],
};

void main() {
  test('an offer: the customer pays the driver\'s price and the insurance', () {
    final offer = OfferModel.fromJson({
      '_id': 'o1',
      'orderId': 'x',
      'price': 20,
      'insuranceFee': 1,
    });
    expect(offer.price, 20);
    expect(offer.insuranceFee, 1);
    expect(offer.customerPrice, 21);
    // An older server sends no insurance.
    expect(OfferModel.fromJson({'_id': 'o2', 'price': 20}).customerPrice, 20);
    expect(moneyNumber(21), '21.00');
    expect(moneyText(2.5), '2.50 ₪');
  });

  test(
    'a driver\'s invoice carries the insurance he collected for the platform',
    () {
      final invoice = DriverInvoice.fromJson({
        'id': 'i1',
        'code': 'INV-1',
        'insurance': 3,
        'totalDue': 8,
      });
      expect(invoice.insurance, 3);
      expect(
        DriverInvoice.fromJson({'id': 'i2', 'code': 'INV-2'}).insurance,
        0,
      );
    },
  );

  test('the wallet reads a customer\'s and a driver\'s answer', () {
    final customer = InsuranceWallet.fromJson(
      Map<String, dynamic>.from(_owing),
    );
    expect(customer.debt, 7);
    expect(customer.toPay, 7);
    expect(customer.minPayment, 2);
    expect(customer.lines.length, 2);
    expect(customer.debts.single.left, 7);
    final driver = InsuranceWallet.fromJson({
      'enabled': true,
      'fee': 1,
      'summary': {'collected': 5, 'compensation': 3, 'charged': 0},
      'entries': [],
    });
    expect(driver.collected, 5);
    expect(driver.compensation, 3);
  });

  // The server's refusal of a new order (routes/orders.js, storeOrders.js).
  const refusal = {
    'error': 'عليك 7 ₪ مبلغ تأمين',
    'code': 'INSURANCE_DEBT_UNPAID',
    'debt': 7,
    'minPayment': 2,
    'reasons': [
      {
        'orderId': '665f1c2b9a0b4c0012345678',
        'description': 'خبز',
        'reason': 'رفض الاستلام',
        'total': 10,
        'left': 7,
      },
    ],
  };

  test('only that refusal asks for a part of the debt', () {
    final debt = InsuranceDebtRequired.of(refusal)!;
    expect(debt.wallet.toPay, 7);
    expect(debt.wallet.minPayment, 2);
    expect(debt.wallet.debts.single.description, 'خبز');
    expect(
      InsuranceDebtRequired.of({'code': 'STORE_CLOSED', 'error': 'x'}),
      isNull,
    );
    expect(InsuranceDebtRequired.of('Server error'), isNull);
  });

  // Opens the dialog from a button; [result] holds its answer (-1: still open).
  final result = <double?>[-1];
  Future<void> openDialog(WidgetTester tester) async {
    result[0] = -1;
    await tester.pumpWidget(
      _app(
        Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                result[0] = await showInsuranceDebtDialog(
                  context,
                  InsuranceDebtRequired.of(refusal)!.wallet,
                );
              },
              child: const Text('send'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('send'));
    await tester.pumpAndSettle();
  }

  testWidgets('refused for a debt: the customer agrees to a part, at least 2', (
    tester,
  ) async {
    await openDialog(tester);
    expect(find.byKey(const Key('insuranceDebtDialog')), findsOneWidget);
    expect(find.textContaining('عليك 7.00 ₪'), findsOneWidget);
    expect(find.textContaining('خبز'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('insuranceDebtAmount')), '1');
    await tester.tap(find.byKey(const Key('insuranceDebtAgree')));
    await tester.pumpAndSettle();
    expect(
      find.text('اكتب مبلغاً من 2.00 إلى 7.00 ₪.'),
      findsOneWidget,
      reason: 'less than 2 is refused',
    );
    await tester.enterText(find.byKey(const Key('insuranceDebtAmount')), '8');
    await tester.tap(find.byKey(const Key('insuranceDebtAgree')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('insuranceDebtDialog')),
      findsOneWidget,
      reason: 'more than owed is refused',
    );

    await tester.enterText(find.byKey(const Key('insuranceDebtAmount')), '3');
    await tester.tap(find.byKey(const Key('insuranceDebtAgree')));
    await tester.pumpAndSettle();
    expect(result[0], 3);
  });

  testWidgets('cancelled: the order is not sent again', (tester) async {
    await openDialog(tester);
    await tester.tap(find.text('إلغاء'));
    await tester.pumpAndSettle();
    expect(result[0], isNull);
  });

  testWidgets('the driver sees what to collect and whose it is', (
    tester,
  ) async {
    final order = <String, dynamic>{
      '_id': 'a1',
      'type': 'product',
      'storeOrderId': 's1',
      'price': 15,
      'insuranceFee': 1,
      'debtCharge': 3,
      'goodsPrice': 50,
      'storeInsuranceFee': 1,
    };
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: Column(
            children: [
              GoodsPriceStrip(order: order, forDriver: true),
              InsuranceCollectStrip(order: order),
            ],
          ),
        ),
      ),
    );
    expect(find.textContaining('اقبض من الزبون 70'), findsOneWidget);
    expect(find.text('لك: 15.00 ₪'), findsOneWidget);
    expect(find.text('للمتجر: 51.00 ₪'), findsOneWidget);
    expect(
      find.textContaining(
        'للمنصة: 4.00 ₪ (تأمين 1.00 ₪ + دين سابق على الزبون 3.00 ₪)',
      ),
      findsOneWidget,
    );
    expect(find.text('50.00 ₪ ثمن البضاعة + 1.00 ₪ تأمين'), findsOneWidget);

    // No insurance on the order: nothing more than before.
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: InsuranceCollectStrip(order: const {'_id': 'b', 'price': 15}),
        ),
      ),
    );
    expect(find.byType(Container), findsNothing);
  });

  // The owner, 2026-12-24: an order of an account left out of the insurance.
  testWidgets('the driver sees that an order has no insurance', (tester) async {
    Future<void> show(Map<String, dynamic> order) => tester.pumpWidget(
      _app(Scaffold(body: InsuranceCollectStrip(order: order))),
    );
    final note = find.byKey(const Key('insuranceExemptOrder'));

    await show({'_id': 'a', 'price': 15, 'insuranceExempt': true});
    expect(note, findsOneWidget);
    expect(find.textContaining('اقبض من الزبون'), findsNothing);

    // A store's order: what to collect, without a shekel for the platform.
    await show({
      '_id': 'b',
      'storeOrderId': 's1',
      'price': 15,
      'goodsPrice': 50,
      'insuranceExempt': true,
    });
    expect(note, findsOneWidget);
    expect(find.textContaining('اقبض من الزبون 65'), findsOneWidget);
    expect(find.textContaining('للمنصة'), findsNothing);

    // The store's shekel was already on it: insured after all.
    await show({
      '_id': 'd',
      'storeOrderId': 's2',
      'price': 15,
      'goodsPrice': 50,
      'storeInsuranceFee': 1,
      'insuranceExempt': true,
    });
    expect(note, findsNothing);

    // Everyone else's reads as before.
    await show({'_id': 'c', 'price': 15, 'insuranceFee': 1});
    expect(note, findsNothing);
    expect(find.textContaining('اقبض من الزبون 16'), findsOneWidget);
  });

  testWidgets('a customer without insurance reads it in the wallet', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        InsuranceWalletScreen(
          token: 't',
          service: _FakeInsurance({'enabled': true, 'fee': 0, 'exempt': true}),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('حسابك بلا تأمين'), findsOneWidget);
    expect(find.textContaining('0 ₪ تأمين'), findsNothing);

    // A store left out of it reads the same in its own page.
    await tester.pumpWidget(
      _app(
        InsuranceWalletScreen(
          key: UniqueKey(),
          token: 't',
          customer: false,
          service: _FakeInsurance({'enabled': true, 'fee': 0, 'exempt': true}),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('حسابك بلا تأمين'), findsOneWidget);
    expect(find.textContaining('يقبله الزبون يُضاف'), findsNothing);
  });

  // The owner, 2026-12-18: 10 goods + 1 insurance = 11 to the store; the
  // driver offers 20, the customer sees 21; the driver collects 32.
  testWidgets('the customer sees all they pay; the driver all to collect', (
    tester,
  ) async {
    final order = <String, dynamic>{
      '_id': 'c1',
      'type': 'product',
      'storeOrderId': 's1',
      'providerId': 'p1',
      'price': 20,
      'insuranceFee': 1,
      'goodsPrice': 10,
      'storeInsuranceFee': 1,
    };
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: Column(
            children: [
              CustomerPayStrip(order: order),
              InsuranceCollectStrip(order: order),
            ],
          ),
        ),
      ),
    );
    expect(find.text('المجموع اللي بتدفعه للسائق: 32.00 ₪'), findsOneWidget);
    expect(
      find.text('التوصيل: 21.00 ₪ (20.00 ₪ + 1.00 ₪ تأمين)'),
      findsOneWidget,
    );
    expect(
      find.text('البضاعة: 11.00 ₪ (10.00 ₪ + 1.00 ₪ تأمين)'),
      findsOneWidget,
    );
    expect(
      find.textContaining('التأمين (2.00 ₪) بيرجع رصيد إلك'),
      findsOneWidget,
    );
    expect(find.textContaining('اقبض من الزبون 32'), findsOneWidget);
    expect(find.text('للمتجر: 11.00 ₪'), findsOneWidget);

    // With an earlier debt agreed to: its own line, in the total.
    await tester.pumpWidget(
      _app(
        Scaffold(body: CustomerPayStrip(order: {...order, 'debtCharge': 3})),
      ),
    );
    expect(find.text('المجموع اللي بتدفعه للسائق: 35.00 ₪'), findsOneWidget);
    expect(find.text('دين تأمين سابق وافقت تدفعه: 3.00 ₪'), findsOneWidget);

    // Insurance off: the driver still sees what to collect and the store's part.
    final plain = <String, dynamic>{
      '_id': 'c2',
      'type': 'product',
      'storeOrderId': 's1',
      'providerId': 'p1',
      'price': 20,
      'goodsPrice': 10,
    };
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: Column(
            children: [
              CustomerPayStrip(order: plain),
              InsuranceCollectStrip(order: plain),
            ],
          ),
        ),
      ),
    );
    expect(find.text('المجموع اللي بتدفعه للسائق: 30.00 ₪'), findsOneWidget);
    expect(find.textContaining('بيرجع رصيد'), findsNothing);
    expect(find.textContaining('اقبض من الزبون 30'), findsOneWidget);
    expect(find.text('للمتجر: 10.00 ₪'), findsOneWidget);
    expect(find.textContaining('للمنصة'), findsNothing);

    // A plain delivery with no debt: the price alone, no box.
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: CustomerPayStrip(
            order: const {
              '_id': 'd',
              'providerId': 'p1',
              'price': 15,
              'insuranceFee': 1,
            },
          ),
        ),
      ),
    );
    expect(find.byType(Container), findsNothing);
  });

  testWidgets('the wallet screen: credit, debt and why, and every line', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(InsuranceWalletScreen(token: 't', service: _FakeInsurance(_owing))),
    );
    await tester.pumpAndSettle();
    expect(find.text('محفظة التأمين'), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const Key('insuranceDebt')),
        matching: find.text('7.00 ₪'),
      ),
      findsOneWidget,
    );
    expect(find.textContaining('خبز'), findsOneWidget);
    expect(find.text('دين تأمين'), findsOneWidget);
    expect(find.text('تأمين طلب (أُلغي)'), findsOneWidget);
    expect(find.byKey(const Key('insuranceOff')), findsNothing);
  });
}

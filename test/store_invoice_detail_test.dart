// The store's invoice, as detailed as the driver's (the owner, 2026-12-18):
// the period's activity, each order (number, when agreed, customer ID,
// status, goods, commission), the lines, the totals, and a real PDF to
// print or share.
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/driver_invoices_screen.dart';
import 'package:swifora/screens/store_billing_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

Map<String, dynamic> _json({bool withActivity = true}) => {
  'id': 'inv1',
  'code': 'SINV-000004',
  'issuedAt': '2026-12-18T10:00:00.000Z',
  'periodFrom': '2026-12-01T10:00:00.000Z',
  'periodTo': '2026-12-18T10:00:00.000Z',
  'method': 'store_code',
  'store': {
    'name': 'مشاوي يافا',
    'publicId': '90001',
    'phone': '0599000000',
    'governorate': 'نابلس',
    'area': 'رفيديا',
  },
  if (withActivity)
    'summaryRows': [
      {'key': 'received', 'label': 'طلبات وصلت للمتجر', 'value': 5},
      {'key': 'agreed', 'label': 'طلبات وافق عليها الزبون', 'value': 2},
      {'key': 'newKind', 'label': 'شي جديد من السيرفر', 'value': 1},
    ],
  'orders': [
    {
      'orderNumber': '#a1b2c3d4',
      'agreedAt': '2026-12-10T10:00:00.000Z',
      'customerPublicId': '70011',
      'statusKey': 'delivered',
      'status': 'توصّل',
      'goodsPrice': 50,
      'commission': 5.8,
      'vat': 0.8,
      'insurance': 1,
    },
  ],
  'goodsTotal': 50,
  'lines': [
    {
      'kind': 'commission',
      'amount': 5.8,
      'vat': 0.8,
      'description': 'عمولة طلب #a1b2c3d4 (10% من 50 ₪)',
      'at': '2026-12-10T10:00:00.000Z',
    },
  ],
  'plan': 'per_order',
  'vatPercent': 16,
  'vatTotal': 0.8,
  'totalBeforeVat': 5,
  'totalDue': 5.8,
  'paidAmount': 5.8,
  'remaining': 0,
};

class _FakeStoreService extends StoreService {
  _FakeStoreService(this.invoice);

  final StoreInvoice invoice;

  @override
  Future<StoreInvoice> billingInvoice(String token, String id) async => invoice;
}

Widget _screen({
  Map<String, dynamic>? json,
  DriverInvoicePdfHandler? printPdf,
  DriverInvoicePdfHandler? sharePdf,
  Locale locale = const Locale('ar'),
}) => MaterialApp(
  theme: AppTheme.light,
  locale: locale,
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: StoreInvoiceScreen(
    token: 't',
    invoiceId: 'inv1',
    service: _FakeStoreService(StoreInvoice.fromJson(json ?? _json())),
    printPdf: printPdf,
    sharePdf: sharePdf,
  ),
);

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  test('reads the activity, the orders and the store details', () {
    final invoice = StoreInvoice.fromJson(_json());
    expect(invoice.summary.map((row) => row.value), [5, 2, 1]);
    expect(invoice.orders.single.customerPublicId, '70011');
    expect(invoice.orders.single.goodsPrice, 50);
    expect(invoice.orders.single.commission, 5.8);
    expect(invoice.goodsTotal, 50);
    expect(invoice.storePlace, 'نابلس - رفيديا');
    expect(invoice.periodFrom, isNotNull);
    // An old invoice without them still opens.
    final old = StoreInvoice.fromJson({'id': 'x', 'code': 'SINV-1'});
    expect(old.summary, isEmpty);
    expect(old.orders, isEmpty);
  });

  testWidgets('shows the activity, each order and the totals', (tester) async {
    await tester.pumpWidget(_screen());
    await tester.pumpAndSettle();

    expect(find.text('فاتورة مبيعات'), findsOneWidget);
    expect(find.text('مشاوي يافا'), findsOneWidget);
    expect(find.text('رمز تأكيد في التطبيق'), findsOneWidget);

    expect(find.byKey(const Key('storeInvoiceActivity')), findsOneWidget);
    expect(find.text('طلبات وصلتك'), findsOneWidget);
    // A kind the app has no text for: the server's words.
    expect(find.text('شي جديد من السيرفر'), findsOneWidget);

    await tester.scrollUntilVisible(
      find.byKey(const Key('storeInvoiceOrders')),
      200,
    );
    expect(find.text('توصّل'), findsOneWidget);
    expect(find.textContaining('ID الزبون: 70011'), findsOneWidget);
    expect(find.text('ثمن البضاعة: 50 شيكل'), findsOneWidget);

    await tester.scrollUntilVisible(
      find.byKey(const Key('storeInvoiceTotals')),
      200,
    );
    expect(find.text('مجموع ثمن البضاعة المباعة'), findsOneWidget);
    expect(find.byKey(const Key('storeInvoiceVat')), findsOneWidget);
  });

  testWidgets('an old invoice without activity hides that part', (
    tester,
  ) async {
    await tester.pumpWidget(_screen(json: _json(withActivity: false)));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeInvoiceActivity')), findsNothing);
    expect(find.byKey(const Key('storeInvoiceCode')), findsOneWidget);
  });

  testWidgets('"طباعة أو حفظ PDF" hands a real PDF to the print dialog', (
    tester,
  ) async {
    final printed = <String, Uint8List>{};
    await tester.pumpWidget(
      _screen(
        printPdf: (name, bytes) async => printed[name] = bytes,
        sharePdf: (_, _) async => fail('not shared'),
      ),
    );
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      await tester.tap(find.byKey(const Key('storeInvoicePrintButton')));
      for (var i = 0; i < 100 && printed.isEmpty; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 20));
      }
    });
    await tester.pumpAndSettle();
    expect(printed.keys, ['SINV-000004.pdf']);
    expect(ascii.decode(printed.values.single.sublist(0, 5)), '%PDF-');
  });

  testWidgets('"مشاركة نسخة" hands the PDF to the share sheet', (
    tester,
  ) async {
    final shared = <String>[];
    await tester.pumpWidget(
      _screen(
        locale: const Locale('en'),
        sharePdf: (name, bytes) async {
          expect(ascii.decode(bytes.sublist(0, 5)), '%PDF-');
          shared.add(name);
        },
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Share a copy'), findsOneWidget);
    await tester.runAsync(() async {
      await tester.tap(find.byKey(const Key('storeInvoiceShareButton')));
      for (var i = 0; i < 100 && shared.isEmpty; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 20));
      }
    });
    await tester.pumpAndSettle();
    expect(shared, ['SINV-000004.pdf']);
  });
}

// The company's tax details at the top of every invoice (the owner,
// 2026-12-12): the name, «رقم المشتغل المرخص: …» and the address on the
// driver's and the store's invoice screens (and the driver's PDF) when the
// server sends them; nothing at all when it does not.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/driver_invoice.dart';
import 'package:swifora/screens/driver_invoices_screen.dart';
import 'package:swifora/screens/store_billing_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/driver_invoice_pdf.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

const _company = {
  'name': 'سويفورا دليفري م.خ.م',
  'dealerNumber': '562345678',
  'address': 'رام الله — شارع الإرسال',
};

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

Map<String, dynamic> _driverJson({Object? company}) => {
  'id': 'a1',
  'code': 'INV-000007',
  'issuedAt': '2026-12-01T10:00:00.000Z',
  'periodFrom': '2026-11-20T10:00:00.000Z',
  'periodTo': '2026-12-01T10:00:00.000Z',
  'method': 'driver_code',
  'driver': {'name': 'سائق', 'publicId': 'D-100'},
  'summary': {'received': 1},
  'orders': [],
  'gross': 20,
  'commission': 2,
  'totalDue': 2,
  'net': 18,
  'paidAmount': 2,
  'remaining': 0,
  'company': ?company,
};

Map<String, dynamic> _storeJson({Object? company}) => {
  'id': 'inv1',
  'code': 'SINV-000001',
  'issuedAt': '2026-12-01T10:00:00.000Z',
  'store': {'name': 'مطعم الزيتون', 'publicId': '90001'},
  'lines': [
    {
      'kind': 'subscription',
      'amount': 100,
      'description': 'اشتراك الدورة',
      'at': '2026-12-01T10:00:00.000Z',
    },
  ],
  'totalDue': 100,
  'paidAmount': 100,
  'remaining': 0,
  'company': ?company,
};

class _FakeStoreService extends StoreService {
  _FakeStoreService(this.invoice);

  final StoreInvoice invoice;

  @override
  Future<StoreInvoice> billingInvoice(String token, String id) async => invoice;
}

Widget _driverScreen(Object? company, {Locale locale = const Locale('ar')}) =>
    _app(
      DriverInvoiceScreen(
        invoiceId: 'a1',
        code: 'INV-000007',
        loadInvoice: (_) async =>
            DriverInvoice.fromJson(_driverJson(company: company)),
      ),
      locale: locale,
    );

Widget _storeScreen(Object? company) => _app(
  StoreInvoiceScreen(
    token: 't',
    invoiceId: 'inv1',
    service: _FakeStoreService(
      StoreInvoice.fromJson(_storeJson(company: company)),
    ),
  ),
);

/// The dealer number's line: its label, and the digits drawn left to right.
String _dealerLine(WidgetTester tester) {
  final line = find.byKey(const Key('invoiceCompanyDealerNumber'));
  final value = tester.widget<Text>(
    find.byKey(const Key('invoiceCompanyDealerNumberValue')),
  );
  expect(value.textDirection, TextDirection.ltr);
  final label = tester
      .widgetList<Text>(find.descendant(of: line, matching: find.byType(Text)))
      .first
      .data!;
  return '$label${value.data}';
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  group('model', () {
    test('reads the details, and none when absent or all empty', () {
      final company = InvoiceCompany.fromJson(_company)!;
      expect(company.name, 'سويفورا دليفري م.خ.م');
      expect(company.dealerNumber, '562345678');
      expect(company.address, 'رام الله — شارع الإرسال');
      expect(InvoiceCompany.fromJson(null), isNull);
      expect(InvoiceCompany.fromJson('x'), isNull);
      expect(
        InvoiceCompany.fromJson({'name': ' ', 'dealerNumber': ''}),
        isNull,
      );

      expect(DriverInvoice.fromJson(_driverJson()).company, isNull);
      expect(
        DriverInvoice.fromJson(
          _driverJson(company: _company),
        ).company?.dealerNumber,
        '562345678',
      );
      expect(StoreInvoice.fromJson(_storeJson()).company, isNull);
      expect(
        StoreInvoice.fromJson(_storeJson(company: _company)).company?.name,
        'سويفورا دليفري م.خ.م',
      );
    });
  });

  group('driver invoice', () {
    testWidgets('shows the details at the top when the server sends them', (
      tester,
    ) async {
      await tester.pumpWidget(_driverScreen(_company));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('invoiceCompanyHeader')), findsOneWidget);
      expect(find.text('سويفورا دليفري م.خ.م'), findsOneWidget);
      expect(find.text('رام الله — شارع الإرسال'), findsOneWidget);
      // The label in Arabic, the digits isolated left to right.
      expect(_dealerLine(tester), 'رقم المشتغل المرخص: 562345678');
      // Above the invoice's details.
      expect(
        tester.getTopLeft(find.byKey(const Key('invoiceCompanyHeader'))).dy,
        lessThan(tester.getTopLeft(find.text('سائق')).dy),
      );
    });

    testWidgets('English labels', (tester) async {
      await tester.pumpWidget(
        _driverScreen(_company, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();
      expect(_dealerLine(tester), 'Licensed dealer no.: 562345678');
    });

    testWidgets('only the lines that are set', (tester) async {
      await tester.pumpWidget(_driverScreen({'dealerNumber': '562345678'}));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('invoiceCompanyHeader')), findsOneWidget);
      expect(
        find.byKey(const Key('invoiceCompanyDealerNumber')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('invoiceCompanyName')), findsNothing);
      expect(find.byKey(const Key('invoiceCompanyAddress')), findsNothing);
    });

    testWidgets('nothing at all when there are none', (tester) async {
      await tester.pumpWidget(_driverScreen(null));
      await tester.pumpAndSettle();
      expect(find.text('INV-000007'), findsWidgets);
      expect(find.byKey(const Key('invoiceCompanyHeader')), findsNothing);
      expect(find.textContaining('رقم المشتغل المرخص'), findsNothing);
    });

    test('the PDF is built with and without the details', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      for (final company in [_company, null]) {
        for (final rtl in [true, false]) {
          final bytes = await buildDriverInvoicePdf(
            DriverInvoice.fromJson(_driverJson(company: company)),
            text: (key, [fallback]) => fallback ?? key,
            rtl: rtl,
          );
          expect(ascii.decode(bytes.sublist(0, 5)), '%PDF-');
        }
      }
    });
  });

  group('store invoice', () {
    testWidgets('shows the details at the top when the server sends them', (
      tester,
    ) async {
      await tester.pumpWidget(_storeScreen(_company));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('invoiceCompanyHeader')), findsOneWidget);
      expect(find.text('سويفورا دليفري م.خ.م'), findsOneWidget);
      expect(find.text('رام الله — شارع الإرسال'), findsOneWidget);
      expect(_dealerLine(tester), 'رقم المشتغل المرخص: 562345678');
      expect(
        tester.getTopLeft(find.byKey(const Key('invoiceCompanyHeader'))).dy,
        lessThan(
          tester.getTopLeft(find.byKey(const Key('storeInvoiceCode'))).dy,
        ),
      );
    });

    testWidgets('nothing at all when there are none', (tester) async {
      await tester.pumpWidget(_storeScreen(null));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeInvoiceCode')), findsOneWidget);
      expect(find.byKey(const Key('invoiceCompanyHeader')), findsNothing);
      expect(find.textContaining('رقم المشتغل المرخص'), findsNothing);
    });
  });
}

// Driver sales invoices in the app: "My invoices" (one per confirmed
// commission payment) and the invoice itself, reached from the commission
// card and from "Pay now".
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/driver_invoice.dart';
import 'package:swifora/screens/commission_payment_screen.dart';
import 'package:swifora/screens/driver_invoices_screen.dart';
import 'package:swifora/services/driver_invoice_pdf.dart';
import 'package:swifora/services/theme_service.dart';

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

Map<String, dynamic> _listJson({String id = 'a1', bool voided = false}) => {
  'id': id,
  'code': 'INV-000007',
  'issuedAt': '2026-12-01T10:00:00.000Z',
  'periodFrom': '2026-11-20T10:00:00.000Z',
  'periodTo': '2026-12-01T10:00:00.000Z',
  'ordersCount': 2,
  'gross': 120,
  'commission': 12,
  'paidAmount': 12,
  'method': 'driver_code',
  'voided': voided,
};

Map<String, dynamic> _detailJson({
  bool voided = false,
  bool partial = false,
  bool verified = false,
}) => {
  ..._listJson(voided: voided),
  'number': 7,
  'driver': {'name': 'سائق', 'publicId': 'D-100'},
  'driverVerified': verified,
  'summary': {
    'received': 9,
    'offersSent': 6,
    'accepted': 2,
    'completed': 1,
    'rejectedByDriver': 3,
    'notSelected': 2,
    'offersExpired': 1,
    'offersWithdrawn': 1,
    'offersCancelled': 0,
    'revoked': 0,
    'cancelledAfterAcceptance': 0,
  },
  'partialBefore': partial ? '2026-11-25T00:00:00.000Z' : null,
  'orders': [
    {
      'orderNumber': 'ab12cd34',
      'type': 'توصيل منتجات',
      'typeKey': 'product',
      'description': 'خبز وحليب',
      // An older server may still send the name: the app ignores it.
      'customerName': 'سارة محمود',
      'customerPublicId': '80003',
      'acceptedAt': '2026-11-28T09:00:00.000Z',
      'status': 'مكتمل',
      'statusKey': 'completed',
      'price': 100,
      'commission': 10,
      'net': 90,
    },
    {
      'orderNumber': 'ef56gh78',
      'type': 'نقل بضائع',
      'typeKey': 'goods',
      'description': '',
      'customerPublicId': '',
      'acceptedAt': '2026-11-29T09:00:00.000Z',
      'status': 'قيد التوصيل',
      'statusKey': 'fulfilling',
      'price': 20,
      'commission': 2,
      'net': 18,
    },
  ],
  'gross': 120,
  'commission': 12,
  'adjustment': 0,
  'totalDue': 12,
  'net': 108,
  'paidAmount': 12,
  'remaining': 0,
};

void main() {
  group('model', () {
    test('reads the list item and the full invoice', () {
      final item = DriverInvoiceSummary.fromJson(_listJson(voided: true));
      expect(item.code, 'INV-000007');
      expect(item.ordersCount, 2);
      expect(item.paidAmount, 12);
      expect(item.voided, isTrue);
      expect(item.issuedAt, DateTime.utc(2026, 12, 1, 10));

      final invoice = DriverInvoice.fromJson(_detailJson(partial: true));
      expect(invoice.summary['received'], 9);
      expect(invoice.summary['notSelected'], 2);
      expect(invoice.summary['offersExpired'], 1);
      expect(invoice.orders, hasLength(2));
      expect(invoice.orders.first.typeKey, 'product');
      expect(invoice.orders.first.net, 90);
      expect(invoice.net, 108);
      expect(invoice.driverPublicId, 'D-100');
      expect(invoice.driverVerified, isFalse);
      expect(invoice.orders.first.customerPublicId, '80003');
      expect(invoice.partialBefore, isNotNull);
      expect(
        DriverInvoice.fromJson(_detailJson(verified: true)).driverVerified,
        isTrue,
      );
    });

    test('missing fields read as empty, not errors', () {
      final invoice = DriverInvoice.fromJson({'id': 'x', 'code': 'INV-1'});
      expect(invoice.orders, isEmpty);
      expect(invoice.summary['received'], 0);
      expect(invoice.gross, 0);
      expect(invoice.voided, isFalse);
    });
  });

  group('my invoices', () {
    testWidgets('shows loading, then the invoices; voided ones are marked', (
      tester,
    ) async {
      final pending = Completer<List<DriverInvoiceSummary>>();
      await tester.pumpWidget(
        _app(
          DriverInvoicesScreen(
            loadInvoices: () => pending.future,
            loadInvoice: (_) async => DriverInvoice.fromJson(_detailJson()),
          ),
        ),
      );
      expect(find.byType(CircularProgressIndicator), findsOneWidget);

      pending.complete([
        DriverInvoiceSummary.fromJson(_listJson()),
        DriverInvoiceSummary.fromJson(_listJson(id: 'a2', voided: true)),
      ]);
      await tester.pumpAndSettle();

      expect(find.text('فواتيري'), findsOneWidget);
      expect(find.text('INV-000007'), findsNWidgets(2));
      expect(find.text('ملغاة'), findsOneWidget);
      expect(find.textContaining('2 طلب'), findsNWidgets(2));
      expect(find.text('12.00 ₪'), findsNWidgets(2));
    });

    testWidgets('no invoices yet: says when one is issued', (tester) async {
      await tester.pumpWidget(
        _app(DriverInvoicesScreen(loadInvoices: () async => const [])),
      );
      await tester.pumpAndSettle();
      expect(find.text('لا توجد فواتير بعد'), findsOneWidget);
      expect(
        find.text('تصدر فاتورة تلقائياً عند كل دفعة عمولة مؤكدة.'),
        findsOneWidget,
      );
    });

    testWidgets('a failed load shows an error, not an empty list; retry', (
      tester,
    ) async {
      var calls = 0;
      await tester.pumpWidget(
        _app(
          DriverInvoicesScreen(
            loadInvoices: () async {
              calls++;
              if (calls == 1) throw Exception('offline');
              return [DriverInvoiceSummary.fromJson(_listJson())];
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('تعذّر تحميل الفواتير.'), findsOneWidget);
      expect(find.text('لا توجد فواتير بعد'), findsNothing);

      await tester.tap(find.text('إعادة المحاولة'));
      await tester.pumpAndSettle();
      expect(calls, 2);
      expect(find.text('INV-000007'), findsOneWidget);
    });

    testWidgets('opens the invoice: activity counts, orders and totals', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1080, 6000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);

      final opened = <String>[];
      await tester.pumpWidget(
        _app(
          DriverInvoicesScreen(
            loadInvoices: () async => [
              DriverInvoiceSummary.fromJson(_listJson()),
            ],
            loadInvoice: (id) async {
              opened.add(id);
              return DriverInvoice.fromJson(_detailJson(partial: true));
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('invoiceTile_a1')));
      await tester.pumpAndSettle();

      expect(opened, ['a1']);
      expect(find.text('فاتورة مبيعات'), findsOneWidget);
      expect(find.text('رمز تأكيد في التطبيق'), findsOneWidget);

      final activity = find.byKey(const Key('invoiceActivitySection'));
      Finder row(String label, String value) => find.descendant(
        of: activity,
        matching: find.byWidgetPredicate(
          (widget) =>
              widget is Row &&
              widget.children.whereType<Expanded>().any(
                (e) => e.child is Text && (e.child as Text).data == label,
              ) &&
              widget.children.whereType<Flexible>().any(
                (f) => f.child is Text && (f.child as Text).data == value,
              ),
        ),
      );
      expect(row('طلبات وصلتك', '9'), findsOneWidget);
      expect(row('طلبات رفضتها', '3'), findsOneWidget);
      expect(row('عروض لم تُقبل (اختار الزبون غيرك)', '2'), findsOneWidget);
      expect(row('عروض انتهت مدة قبولها', '1'), findsOneWidget);
      expect(
        find.descendant(
          of: activity,
          matching: find.textContaining('قبل بدء السجل التفصيلي'),
        ),
        findsOneWidget,
      );

      // Orders, with the app's own type and status names.
      expect(find.text('طلب منتج'), findsOneWidget);
      expect(find.text('طلب نقل بضاعة'), findsOneWidget);
      expect(find.textContaining('تم انجاز الطلب'), findsOneWidget);
      expect(find.text('الصافي: 90.00 ₪'), findsOneWidget);

      // The customer by ID, never by name.
      expect(find.textContaining('ID الزبون: 80003'), findsOneWidget);
      expect(find.textContaining('سارة'), findsNothing);
      // The driver, without the mark: the account is not verified.
      expect(find.text('سائق'), findsOneWidget);
      expect(find.text('D-100'), findsOneWidget);
      expect(find.byKey(const Key('verifiedBadge')), findsNothing);

      final totals = find.byKey(const Key('invoiceTotalsSection'));
      expect(
        find.descendant(of: totals, matching: find.text('120.00 ₪')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: totals, matching: find.text('108.00 ₪')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('invoiceVoidedBanner')), findsNothing);
    });

    testWidgets(
      'a part payment has its own name; an unknown method never shows its code',
      (tester) async {
        tester.view.physicalSize = const Size(1080, 6000);
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);

        for (final (method, label) in [
          ('driver_code_partial', 'دفعة جزئية برمز تأكيد في التطبيق'),
          ('some_new_method', 'طريقة أخرى'),
        ]) {
          await tester.pumpWidget(
            KeyedSubtree(
              key: UniqueKey(),
              child: _app(
                DriverInvoicesScreen(
                  key: UniqueKey(),
                  loadInvoices: () async => [
                    DriverInvoiceSummary.fromJson(_listJson()),
                  ],
                  loadInvoice: (id) async => DriverInvoice.fromJson({
                    ..._detailJson(),
                    'method': method,
                  }),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          await tester.tap(find.byKey(const Key('invoiceTile_a1')));
          await tester.pumpAndSettle();
          expect(find.text(label), findsOneWidget, reason: method);
          expect(find.text(method), findsNothing, reason: method);
        }
      },
    );

    testWidgets('a voided invoice says so; English labels', (tester) async {
      tester.view.physicalSize = const Size(1080, 6000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        _app(
          DriverInvoiceScreen(
            invoiceId: 'a1',
            code: 'INV-000007',
            loadInvoice: (_) async =>
                DriverInvoice.fromJson(_detailJson(voided: true)),
          ),
          locale: const Locale('en'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('invoiceVoidedBanner')), findsOneWidget);
      expect(find.text('Orders received'), findsOneWidget);
      expect(
        find.text('Offers whose acceptance window expired'),
        findsOneWidget,
      );
      expect(find.text('Product Order'), findsOneWidget);
      expect(find.textContaining('Order Completed'), findsOneWidget);
      expect(find.text('Your net earnings'), findsOneWidget);
      expect(find.text('Confirmation code in the app'), findsOneWidget);
    });

    testWidgets('a failed invoice load can be retried', (tester) async {
      var calls = 0;
      await tester.pumpWidget(
        _app(
          DriverInvoiceScreen(
            invoiceId: 'a1',
            code: 'INV-000007',
            loadInvoice: (_) async {
              calls++;
              if (calls == 1) throw Exception('offline');
              return DriverInvoice.fromJson(_detailJson());
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('تعذّر تحميل الفاتورة.'), findsOneWidget);
      await tester.tap(find.text('إعادة المحاولة'));
      await tester.pumpAndSettle();
      expect(find.text('فاتورة مبيعات'), findsOneWidget);
    });
  });

  group('verified driver, print and share', () {
    Widget screen({
      bool verified = false,
      DriverInvoicePdfHandler? printPdf,
      DriverInvoicePdfHandler? sharePdf,
      Locale locale = const Locale('ar'),
    }) => _app(
      DriverInvoiceScreen(
        invoiceId: 'a1',
        code: 'INV-000007',
        loadInvoice: (_) async =>
            DriverInvoice.fromJson(_detailJson(verified: verified)),
        printPdf: printPdf,
        sharePdf: sharePdf,
      ),
      locale: locale,
    );

    testWidgets('a verified driver carries the mark beside the name', (
      tester,
    ) async {
      await tester.pumpWidget(screen(verified: true));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('verifiedBadge')), findsOneWidget);
      expect(find.byTooltip('حساب موثّق'), findsOneWidget);
    });

    testWidgets('"طباعة أو حفظ PDF" hands a real PDF to the print dialog', (
      tester,
    ) async {
      final printed = <String, Uint8List>{};
      await tester.pumpWidget(
        screen(
          printPdf: (name, bytes) async => printed[name] = bytes,
          sharePdf: (_, _) async => fail('not shared'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('طباعة أو حفظ PDF'), findsOneWidget);
      await tester.runAsync(() async {
        await tester.tap(find.byKey(const Key('invoicePrintButton')));
        for (var i = 0; i < 100 && printed.isEmpty; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 20));
        }
      });
      await tester.pumpAndSettle();
      expect(printed.keys, ['INV-000007.pdf']);
      expect(ascii.decode(printed.values.single.sublist(0, 5)), '%PDF-');
    });

    testWidgets('"مشاركة نسخة" hands the PDF to the share sheet', (
      tester,
    ) async {
      final shared = <String>[];
      await tester.pumpWidget(
        screen(
          locale: const Locale('en'),
          verified: true,
          sharePdf: (name, bytes) async {
            expect(ascii.decode(bytes.sublist(0, 5)), '%PDF-');
            shared.add(name);
          },
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Share a copy'), findsOneWidget);
      await tester.runAsync(() async {
        await tester.tap(find.byKey(const Key('invoiceShareButton')));
        for (var i = 0; i < 100 && shared.isEmpty; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 20));
        }
      });
      await tester.pumpAndSettle();
      expect(shared, ['INV-000007.pdf']);
    });

    testWidgets('a failure says so and the buttons work again', (tester) async {
      var calls = 0;
      await tester.pumpWidget(
        screen(
          printPdf: (_, _) async {
            calls++;
            throw Exception('no printer');
          },
        ),
      );
      await tester.pumpAndSettle();
      await tester.runAsync(() async {
        await tester.tap(find.byKey(const Key('invoicePrintButton')));
        for (var i = 0; i < 100 && calls == 0; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 20));
        }
      });
      await tester.pumpAndSettle();
      expect(calls, 1);
      expect(
        find.text('تعذّر تجهيز ملف الفاتورة. حاول مرة أخرى.'),
        findsOneWidget,
      );
      final button = tester.widget<ButtonStyleButton>(
        find.byKey(const Key('invoicePrintButton')),
      );
      expect(button.onPressed, isNotNull);
    });
  });

  // Paid in part before this invoice: its own line, so the totals add up.
  testWidgets('earlier part payments show when the server sends them', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    Future<void> open(Map<String, dynamic> json) async {
      await tester.pumpWidget(
        _app(
          DriverInvoicesScreen(
            key: UniqueKey(),
            loadInvoices: () async => [
              DriverInvoiceSummary.fromJson(_listJson()),
            ],
            loadInvoice: (_) async => DriverInvoice.fromJson(json),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('invoiceTile_a1')));
      await tester.pumpAndSettle();
    }

    final row = find.byKey(const Key('invoicePartialPaidRow'));
    // An older server leaves it out.
    await open(_detailJson());
    expect(find.byKey(const Key('invoiceTotalsSection')), findsOneWidget);
    expect(row, findsNothing);

    tester.state<NavigatorState>(find.byType(Navigator)).pop();
    await tester.pumpAndSettle();
    await open({..._detailJson(), 'partialPaid': 5, 'totalDue': 7});
    expect(
      find.descendant(of: row, matching: find.text('دفعات سابقة')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: row, matching: find.text('-5.00 ₪')),
      findsOneWidget,
    );
    expect(find.text('7.00 ₪'), findsOneWidget);
  });

  test('the PDF has the earlier payments line only when it has some', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    Future<Set<String>> labels(Object? partialPaid) async {
      final asked = <String>{};
      await buildDriverInvoicePdf(
        DriverInvoice.fromJson({..._detailJson(), 'partialPaid': ?partialPaid}),
        text: (key, [fallback]) {
          asked.add(key);
          return fallback ?? key;
        },
        rtl: true,
      );
      return asked;
    }

    expect(await labels(5), contains('invoice_partial_paid'));
    expect(await labels(null), isNot(contains('invoice_partial_paid')));
  });

  test('the PDF is built in Arabic and English, voided or not', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    for (final rtl in [true, false]) {
      for (final voided in [false, true]) {
        final bytes = await buildDriverInvoicePdf(
          DriverInvoice.fromJson(
            _detailJson(voided: voided, partial: true, verified: true),
          ),
          text: (key, [fallback]) => fallback ?? key,
          rtl: rtl,
        );
        expect(ascii.decode(bytes.sublist(0, 5)), '%PDF-');
        expect(bytes.length, greaterThan(1000));
      }
    }
  });

  testWidgets('fits a small phone in both languages', (tester) async {
    tester.view.physicalSize = const Size(640, 1136);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);

    for (final locale in const [Locale('ar'), Locale('en')]) {
      await tester.pumpWidget(
        _app(
          DriverInvoicesScreen(
            loadInvoices: () async => [
              DriverInvoiceSummary.fromJson(_listJson(voided: true)),
            ],
            loadInvoice: (_) async => DriverInvoice.fromJson(
              _detailJson(voided: true, partial: true),
            ),
          ),
          locale: locale,
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('invoiceTile_a1')));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const Key('invoiceTotalsSection')),
        300,
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    }
  });

  group('pay now', () {
    testWidgets('"My invoices" opens the invoices list', (tester) async {
      tester.view.physicalSize = const Size(1080, 4000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        _app(
          CommissionPaymentScreen(
            dueAmount: 9,
            loadInvoices: () async => [
              DriverInvoiceSummary.fromJson(_listJson()),
            ],
          ),
        ),
      );
      await tester.tap(find.byKey(const Key('paymentInvoicesButton')));
      await tester.pumpAndSettle();
      expect(find.byType(DriverInvoicesScreen), findsOneWidget);
      expect(find.text('INV-000007'), findsOneWidget);
    });

    testWidgets('without a session there is no invoices button', (
      tester,
    ) async {
      await tester.pumpWidget(
        _app(const CommissionPaymentScreen(dueAmount: 9)),
      );
      expect(find.byKey(const Key('paymentInvoicesButton')), findsNothing);
    });
  });
}

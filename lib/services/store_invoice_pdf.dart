import 'dart:typed_data';

import 'package:flutter/services.dart' show rootBundle;
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import '../models/store_billing.dart';
import 'date_format.dart';
import 'driver_invoice_pdf.dart' show InvoiceText;
import 'invoice_pdf_text.dart';

const _fontAsset = 'assets/fonts/NotoNaskhArabic-Regular.ttf';

const _ink = PdfColor.fromInt(0xFF10273B);
const _muted = PdfColor.fromInt(0xFF526B7B);
const _accent = PdfColor.fromInt(0xFF007D89);
const _line = PdfColor.fromInt(0xFFD7E2E6);
const _soft = PdfColor.fromInt(0xFFEEF4F6);

String _money(double value) => value == value.roundToDouble()
    ? value.toStringAsFixed(0)
    : value.toStringAsFixed(2);

String _date(DateTime? value) =>
    value == null ? '' : formatDisplayDateTime(value);

/// The store's copy of [invoice] as a PDF, to print, save or share: the
/// same content as the invoice screen, like the driver's. Customers appear
/// by ID only.
Future<Uint8List> buildStoreInvoicePdf(
  StoreInvoice invoice, {
  required InvoiceText text,
  required bool rtl,
}) async {
  final arabic = pw.Font.ttf(await rootBundle.load(_fontAsset));
  final latin = pw.Font.helvetica();
  String t(String key, [String? fallback]) =>
      invoicePdfPlain(text(key, fallback));
  final say = invoicePdfSay(latin: latin, rtl: rtl);

  final shekel = t('shekel');
  String money(double value) => '${_money(value)} $shekel';
  // pw.Table keeps its columns left to right: reverse them for Arabic.
  List<T> ordered<T>(List<T> cells) => rtl ? cells.reversed.toList() : cells;

  final doc = pw.Document(
    title: invoice.code,
    author: 'Swifora',
    theme: pw.ThemeData.withFont(
      base: arabic,
      bold: arabic,
      italic: arabic,
      boldItalic: arabic,
      fontFallback: [latin],
    ),
  );

  pw.Widget pair(String label, pw.Widget value) => pw.Padding(
    padding: const pw.EdgeInsets.symmetric(vertical: 2),
    child: pw.Row(
      crossAxisAlignment: pw.CrossAxisAlignment.start,
      children: [
        pw.Expanded(
          child: say(label, style: const pw.TextStyle(color: _muted)),
        ),
        pw.SizedBox(width: 12),
        value,
      ],
    ),
  );

  pw.Widget heading(String title) => pw.Padding(
    padding: const pw.EdgeInsets.only(top: 14, bottom: 6),
    child: say(title, style: const pw.TextStyle(fontSize: 13, color: _accent)),
  );

  pw.Widget cell(String value, {bool header = false}) => pw.Padding(
    padding: const pw.EdgeInsets.symmetric(horizontal: 4, vertical: 3),
    child: say(
      value,
      style: pw.TextStyle(fontSize: 8, color: header ? _muted : _ink),
    ),
  );

  pw.Widget table(List<String> headers, List<List<String>> rows) => pw.Table(
    border: pw.TableBorder.all(color: _line, width: 0.5),
    defaultVerticalAlignment: pw.TableCellVerticalAlignment.middle,
    children: [
      pw.TableRow(
        decoration: const pw.BoxDecoration(color: _soft),
        children: ordered([
          for (final header in headers) cell(header, header: true),
        ]),
      ),
      for (final row in rows)
        pw.TableRow(children: ordered([for (final value in row) cell(value)])),
    ],
  );

  doc.addPage(
    pw.MultiPage(
      pageFormat: PdfPageFormat.a4,
      margin: const pw.EdgeInsets.all(28),
      textDirection: rtl ? pw.TextDirection.rtl : pw.TextDirection.ltr,
      footer: (context) => pw.Row(
        mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
        children: [
          say(
            t('invoice_footer'),
            style: const pw.TextStyle(fontSize: 8, color: _muted),
          ),
          say(
            '${context.pageNumber} / ${context.pagesCount}',
            style: const pw.TextStyle(fontSize: 8, color: _muted),
          ),
        ],
      ),
      build: (context) => [
        pw.Container(
          padding: const pw.EdgeInsets.only(bottom: 8),
          decoration: const pw.BoxDecoration(
            border: pw.Border(bottom: pw.BorderSide(color: _accent, width: 2)),
          ),
          child: pw.Row(
            mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
            crossAxisAlignment: pw.CrossAxisAlignment.end,
            children: [
              pw.Column(
                crossAxisAlignment: pw.CrossAxisAlignment.start,
                children: [
                  say(
                    'Swifora',
                    style: const pw.TextStyle(fontSize: 11, color: _accent),
                  ),
                  say(
                    t('invoice_details'),
                    style: const pw.TextStyle(fontSize: 20, color: _ink),
                  ),
                ],
              ),
              say(
                invoice.code,
                style: const pw.TextStyle(fontSize: 16, color: _ink),
              ),
            ],
          ),
        ),
        if (invoice.company case final company?)
          pw.Padding(
            padding: const pw.EdgeInsets.only(top: 8),
            child: pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.start,
              children: [
                if (company.name.isNotEmpty)
                  say(
                    company.name,
                    style: const pw.TextStyle(fontSize: 12, color: _ink),
                  ),
                if (company.dealerNumber.isNotEmpty)
                  pair(
                    t('invoice_company_dealer_number'),
                    say(company.dealerNumber),
                  ),
                if (company.address.isNotEmpty)
                  say(
                    company.address,
                    style: const pw.TextStyle(fontSize: 10, color: _muted),
                  ),
              ],
            ),
          ),
        pw.SizedBox(height: 10),
        pair(t('invoice_store'), say(invoice.storeName)),
        if (invoice.storePublicId.isNotEmpty)
          pair(t('invoice_store_id'), say(invoice.storePublicId)),
        pair(t('invoice_number'), say(invoice.code)),
        pair(t('invoice_issued_at'), say(_date(invoice.issuedAt))),
        if (invoice.periodTo != null)
          pair(
            t('invoice_period'),
            say('${_date(invoice.periodFrom)} - ${_date(invoice.periodTo)}'),
          ),
        pair(
          t('invoice_method'),
          say(t('invoice_method_${invoice.method}', t('invoice_method_other'))),
        ),
        if (invoice.summary.isNotEmpty) ...[
          heading(t('invoice_activity')),
          for (final row in invoice.summary)
            pair(
              t('store_invoice_summary_${row.key}', row.label),
              say('${row.value}'),
            ),
        ],
        heading(t('store_invoice_orders')),
        if (invoice.orders.isEmpty)
          say(
            t('store_invoice_no_orders'),
            style: const pw.TextStyle(color: _muted),
          )
        else
          table(
            [
              '#',
              t('invoice_order_number'),
              t('store_invoice_agreed_at'),
              t('invoice_customer_id'),
              t('invoice_order_status'),
              t('store_invoice_goods'),
              t('invoice_order_commission'),
            ],
            [
              for (final (index, order) in invoice.orders.indexed)
                [
                  '${index + 1}',
                  order.orderNumber,
                  _date(order.agreedAt),
                  order.customerPublicId.isEmpty ? '-' : order.customerPublicId,
                  t('store_invoice_status_${order.statusKey}', order.status),
                  _money(order.goodsPrice),
                  _money(order.commission),
                ],
            ],
          ),
        heading(t('store_invoice_lines')),
        if (invoice.lines.isEmpty)
          say(
            t('store_invoice_no_lines'),
            style: const pw.TextStyle(color: _muted),
          )
        else
          table(
            ['#', t('store_invoice_line'), t('invoice_issued_at'), shekel],
            [
              for (final (index, line) in invoice.lines.indexed)
                [
                  '${index + 1}',
                  line.description,
                  _date(line.at),
                  _money(line.amount),
                ],
            ],
          ),
        heading(t('invoice_totals')),
        if (invoice.goodsTotal > 0)
          pair(t('store_invoice_goods_total'), say(money(invoice.goodsTotal))),
        if (invoice.vatTotal > 0) ...[
          pair(
            t('invoice_commission_before_vat'),
            say(money(invoice.totalBeforeVat)),
          ),
          pair(
            t(
              'invoice_vat_line',
            ).replaceAll('{vat}', _money(invoice.vatPercent)),
            say(money(invoice.vatTotal)),
          ),
        ] else if (invoice.plan == 'subscription')
          pair(t('invoice_vat_zero'), say(money(0))),
        pair(t('invoice_total_due'), say(money(invoice.totalDue))),
        pw.Divider(color: _line),
        pair(
          t('invoice_paid'),
          say(
            money(invoice.paidAmount),
            style: const pw.TextStyle(fontSize: 13, color: _ink),
          ),
        ),
        if (invoice.remaining > 0)
          pair(t('invoice_remaining'), say(money(invoice.remaining))),
        if (invoice.partial)
          pw.Padding(
            padding: const pw.EdgeInsets.only(top: 6),
            child: say(
              t('store_invoice_partial'),
              style: const pw.TextStyle(fontSize: 9, color: _muted),
            ),
          ),
      ],
    ),
  );
  return doc.save();
}

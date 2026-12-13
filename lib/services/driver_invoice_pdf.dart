import 'dart:typed_data';

import 'package:flutter/services.dart' show rootBundle;
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import '../models/driver_invoice.dart';
import 'date_format.dart';

/// The text of a label: the app's translation of [key], or [fallback] (the
/// server's Arabic label) when the app has none; [key] itself when neither.
typedef InvoiceText = String Function(String key, [String? fallback]);

const _fontAsset = 'assets/fonts/NotoNaskhArabic-Regular.ttf';

const _ink = PdfColor.fromInt(0xFF10273B);
const _muted = PdfColor.fromInt(0xFF526B7B);
const _accent = PdfColor.fromInt(0xFF007D89);
const _line = PdfColor.fromInt(0xFFD7E2E6);
const _soft = PdfColor.fromInt(0xFFEEF4F6);
const _danger = PdfColor.fromInt(0xFFB42318);

String _money(double value) => value == value.roundToDouble()
    ? value.toStringAsFixed(0)
    : value.toStringAsFixed(2);

String _date(DateTime? value) =>
    value == null ? '' : formatDisplayDateTime(value);

/// Runs of Latin letters and digits (codes, dates, amounts, "ID"), with the
/// punctuation inside them.
final _latinRun = RegExp(r'[A-Za-z0-9#](?:[A-Za-z0-9#.,:/\- ]*[A-Za-z0-9])?');

final _arabicLetter = RegExp(
  r'[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]',
);

/// The driver's copy of [invoice] as a PDF, to print, save or share: the
/// same content as the invoice screen. Customers appear by ID only.
Future<Uint8List> buildDriverInvoicePdf(
  DriverInvoice invoice, {
  required InvoiceText text,
  required bool rtl,
}) async {
  final arabic = pw.Font.ttf(await rootBundle.load(_fontAsset));
  final latin = pw.Font.helvetica();

  // The fonts have no long dash: draw a plain one.
  String plain(String value) =>
      value.replaceAll('\u2013', '-').replaceAll('\u2014', '-');
  String t(String key, [String? fallback]) => plain(text(key, fallback));

  /// [value] in [style]. The PDF library lays a line out in one direction
  /// only: Latin runs inside Arabic come out reversed ("ID" as "DI"),
  /// brackets unmirrored, and the Arabic font draws "." like ",". So text
  /// without Arabic is drawn in the Latin font, and mixed text run by run:
  /// Latin runs in the Latin font, Arabic runs right to left with their
  /// brackets swapped, the runs placed in reading order.
  pw.Widget say(String value, {pw.TextStyle style = const pw.TextStyle()}) {
    value = plain(value);
    final latinStyle = style.copyWith(font: latin, fontNormal: latin);
    if (!_arabicLetter.hasMatch(value)) {
      return pw.Text(
        value,
        textDirection: pw.TextDirection.ltr,
        style: latinStyle,
      );
    }
    final runs = <pw.Widget>[];
    var at = 0;
    void arabicRun(String part) {
      final trimmed = part.trim();
      if (trimmed.isEmpty) return;
      final mirrored = trimmed
          .replaceAll('(', '\u0000')
          .replaceAll(')', '(')
          .replaceAll('\u0000', ')');
      runs.add(
        pw.Text(mirrored, textDirection: pw.TextDirection.rtl, style: style),
      );
    }

    for (final match in _latinRun.allMatches(value)) {
      arabicRun(value.substring(at, match.start));
      runs.add(
        pw.Text(
          match.group(0)!,
          textDirection: pw.TextDirection.ltr,
          style: latinStyle,
        ),
      );
      at = match.end;
    }
    arabicRun(value.substring(at));
    if (runs.length == 1) return runs.single;
    // Placed left to right: in an Arabic document reading starts at the
    // right, so the runs go in reverse, flush with the right edge.
    return pw.Directionality(
      textDirection: pw.TextDirection.ltr,
      child: pw.Row(
        mainAxisSize: pw.MainAxisSize.min,
        mainAxisAlignment: rtl
            ? pw.MainAxisAlignment.end
            : pw.MainAxisAlignment.start,
        children: [
          for (final (i, run) in (rtl ? runs.reversed : runs).indexed) ...[
            if (i > 0) pw.SizedBox(width: 3),
            run,
          ],
        ],
      ),
    );
  }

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

  /// A label and its value at the far end of the line, like a receipt.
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

  final verified = invoice.driverVerified
      ? pw.Container(
          margin: const pw.EdgeInsetsDirectional.only(start: 6),
          padding: const pw.EdgeInsets.symmetric(horizontal: 6, vertical: 1),
          decoration: pw.BoxDecoration(
            border: pw.Border.all(color: _accent),
            borderRadius: pw.BorderRadius.circular(8),
          ),
          child: say(
            t('verified_account'),
            style: const pw.TextStyle(fontSize: 9, color: _accent),
          ),
        )
      : null;

  final orderHeaders = [
    '#',
    t('invoice_order_number'),
    t('invoice_order_date'),
    t('invoice_order_type'),
    t('invoice_customer_id'),
    t('invoice_order_status'),
    t('invoice_order_price'),
    t('invoice_order_commission'),
    t('invoice_order_net'),
  ];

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
        // The company's tax details, only when the server sent some.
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
        if (invoice.voided)
          pw.Container(
            margin: const pw.EdgeInsets.only(top: 10),
            padding: const pw.EdgeInsets.all(8),
            decoration: pw.BoxDecoration(
              border: pw.Border.all(color: _danger),
              borderRadius: pw.BorderRadius.circular(6),
            ),
            child: say(
              t('invoice_voided_banner'),
              style: const pw.TextStyle(color: _danger),
            ),
          ),
        pw.SizedBox(height: 10),
        pair(
          t('invoice_driver'),
          pw.Row(
            mainAxisSize: pw.MainAxisSize.min,
            children: [say(invoice.driverName), ?verified],
          ),
        ),
        pair(t('invoice_driver_id'), say(invoice.driverPublicId)),
        pair(t('invoice_number'), say(invoice.code)),
        pair(t('invoice_issued_at'), say(_date(invoice.issuedAt))),
        pair(
          t('invoice_period'),
          say('${_date(invoice.periodFrom)} - ${_date(invoice.periodTo)}'),
        ),
        pair(
          t('invoice_method'),
          say(t('invoice_method_${invoice.method}', t('invoice_method_other'))),
        ),
        heading(t('invoice_activity')),
        if (invoice.partialBefore != null)
          pw.Padding(
            padding: const pw.EdgeInsets.only(bottom: 4),
            child: say(
              t('invoice_partial_note'),
              style: const pw.TextStyle(fontSize: 9, color: _muted),
            ),
          ),
        for (final key in driverInvoiceSummaryKeys)
          pair(t('invoice_summary_$key'), say('${invoice.summary[key] ?? 0}')),
        heading(t('invoice_orders')),
        if (invoice.orders.isEmpty)
          say(t('invoice_no_orders'), style: const pw.TextStyle(color: _muted))
        else
          pw.Table(
            border: pw.TableBorder.all(color: _line, width: 0.5),
            defaultVerticalAlignment: pw.TableCellVerticalAlignment.middle,
            children: [
              pw.TableRow(
                decoration: const pw.BoxDecoration(color: _soft),
                children: ordered([
                  for (final header in orderHeaders) cell(header, header: true),
                ]),
              ),
              for (final (index, order) in invoice.orders.indexed)
                pw.TableRow(
                  children: ordered([
                    cell('${index + 1}'),
                    cell(order.orderNumber),
                    cell(_date(order.acceptedAt)),
                    cell(t(order.typeKey, order.type)),
                    cell(
                      order.customerPublicId.isEmpty
                          ? '-'
                          : order.customerPublicId,
                    ),
                    cell(
                      t(
                        order.statusKey.isEmpty
                            ? ''
                            : 'status_${order.statusKey}',
                        order.status,
                      ),
                    ),
                    cell(_money(order.price)),
                    cell(_money(order.commission)),
                    cell(_money(order.net)),
                  ]),
                ),
            ],
          ),
        heading(t('invoice_totals')),
        pair(t('invoice_gross'), say(money(invoice.gross))),
        if (invoice.vat > 0) ...[
          pair(
            t('invoice_commission_before_vat'),
            say(money(invoice.commissionBeforeVat)),
          ),
          pair(
            t(
              'invoice_vat_line',
            ).replaceAll('{vat}', _money(invoice.vatPercent)),
            say(money(invoice.vat)),
          ),
        ] else
          pair(t('invoice_commission'), say(money(invoice.commission))),
        if (invoice.subscription > 0)
          pair(
            t('invoice_subscription_line'),
            say(money(invoice.subscription)),
          ),
        if (invoice.plan == 'subscription' || invoice.subscription > 0)
          pair(t('invoice_vat_zero'), say(money(0))),
        if (invoice.adjustment != 0)
          pair(t('invoice_adjustment'), say(money(invoice.adjustment))),
        if (invoice.insurance != 0)
          pair(t('invoice_insurance'), say(money(invoice.insurance))),
        pair(t('invoice_total_due'), say(money(invoice.totalDue))),
        pair(t('invoice_paid'), say(money(invoice.paidAmount))),
        if (invoice.remaining > 0)
          pair(t('invoice_remaining'), say(money(invoice.remaining))),
        pw.Divider(color: _line),
        pair(
          t('invoice_net'),
          say(
            money(invoice.net),
            style: const pw.TextStyle(fontSize: 13, color: _ink),
          ),
        ),
      ],
    ),
  );
  return doc.save();
}

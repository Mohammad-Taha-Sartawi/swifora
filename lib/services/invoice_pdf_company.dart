import 'package:flutter/services.dart' show rootBundle;
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import '../models/invoice_company.dart';
import 'invoice_pdf_text.dart';

/// The app's own logo picture (widgets/brand/swifora_brand.dart SwiforaMark).
const _logoAsset = 'assets/branding/logo_tile.png';

const _ink = PdfColor.fromInt(0xFF10273B);
const _muted = PdfColor.fromInt(0xFF526B7B);

/// A line of text is one row that does not wrap (invoice_pdf_text.dart), so
/// the note, up to 300 letters, is cut between its words into lines that fit
/// the page.
const _noteLine = 80;

/// The logo for the head of an invoice PDF, or null when it is not asked for.
Future<pw.ImageProvider?> invoicePdfLogo(InvoiceCompany? company) async {
  if (company?.showLogo != true) return null;
  final data = await rootBundle.load(_logoAsset);
  return pw.MemoryImage(data.buffer.asUint8List());
}

/// The head of an invoice PDF: the logo (when it is shown) beside «Swifora»
/// and [title].
pw.Widget invoicePdfBrand({
  required pw.ImageProvider? logo,
  required List<pw.Widget> title,
}) {
  final text = pw.Column(
    crossAxisAlignment: pw.CrossAxisAlignment.start,
    children: title,
  );
  if (logo == null) return text;
  return pw.Row(
    mainAxisSize: pw.MainAxisSize.min,
    children: [
      pw.Image(logo, width: 40, height: 40),
      pw.SizedBox(width: 8),
      text,
    ],
  );
}

/// The company's details under the head of an invoice PDF (driver and
/// store), each line only when it is set. [pair] draws a label with its value.
pw.Widget invoicePdfCompany(
  InvoiceCompany company, {
  required InvoicePdfSay say,
  required pw.Widget Function(String label, pw.Widget value) pair,
  required String Function(String key) t,
}) => pw.Padding(
  padding: const pw.EdgeInsets.only(top: 8),
  child: pw.Column(
    crossAxisAlignment: pw.CrossAxisAlignment.start,
    children: [
      if (company.name.isNotEmpty)
        say(company.name, style: const pw.TextStyle(fontSize: 12, color: _ink)),
      if (company.dealerNumber.isNotEmpty)
        pair(t('invoice_company_dealer_number'), say(company.dealerNumber)),
      if (company.phone.isNotEmpty)
        pair(t('invoice_company_phone'), say(company.phone)),
      if (company.address.isNotEmpty)
        say(
          company.address,
          style: const pw.TextStyle(fontSize: 10, color: _muted),
        ),
    ],
  ),
);

/// The company's note at the end of an invoice PDF.
pw.Widget invoicePdfNote(String note, InvoicePdfSay say) => pw.Padding(
  padding: const pw.EdgeInsets.only(top: 14),
  child: pw.Column(
    crossAxisAlignment: pw.CrossAxisAlignment.start,
    children: [
      for (final line in invoiceNoteLines(note))
        say(line, style: const pw.TextStyle(fontSize: 9, color: _muted)),
    ],
  ),
);

/// [note] in lines of at most [_noteLine] letters, cut between words (a
/// longer word is cut in itself).
List<String> invoiceNoteLines(String note) {
  final lines = <String>[];
  var line = '';
  void close() {
    if (line.isNotEmpty) lines.add(line);
    line = '';
  }

  for (var word in note.trim().split(RegExp(r'\s+'))) {
    while (word.length > _noteLine) {
      close();
      lines.add(word.substring(0, _noteLine));
      word = word.substring(_noteLine);
    }
    if (line.isNotEmpty && line.length + 1 + word.length > _noteLine) close();
    line = line.isEmpty ? word : '$line $word';
  }
  close();
  return lines;
}

import 'package:pdf/widgets.dart' as pw;

/// Runs of Latin letters and digits (codes, dates, amounts, "ID"), with the
/// punctuation inside them.
final _latinRun = RegExp(r'[A-Za-z0-9#](?:[A-Za-z0-9#.,:/\- ]*[A-Za-z0-9])?');

final _arabicLetter = RegExp(
  r'[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]',
);

/// The fonts have no long dash: draw a plain one.
String invoicePdfPlain(String value) =>
    value.replaceAll('\u2013', '-').replaceAll('\u2014', '-');

/// Draws text on an invoice PDF (driver and store) in the right direction.
typedef InvoicePdfSay = pw.Widget Function(String value, {pw.TextStyle style});

/// The text drawer of an invoice PDF, with [latin] for Latin runs.
InvoicePdfSay invoicePdfSay({required pw.Font latin, required bool rtl}) {
  String plain(String value) => invoicePdfPlain(value);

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

  return say;
}

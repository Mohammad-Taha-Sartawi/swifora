import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:printing/printing.dart';
import '../models/driver_invoice.dart';
import '../services/date_format.dart';
import '../services/driver_invoice_pdf.dart';
import '../services/localization_service.dart';
import '../services/provider_service.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../widgets/invoice_company_header.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/verified_badge.dart';

/// Loads the driver's invoices (newest first).
typedef DriverInvoiceListLoader = Future<List<DriverInvoiceSummary>> Function();

/// Loads one invoice in full.
typedef DriverInvoiceLoader = Future<DriverInvoice> Function(String invoiceId);

/// Hands the invoice's PDF to the system: the print dialog (which also
/// saves it as a PDF file) or the share sheet.
typedef DriverInvoicePdfHandler =
    Future<void> Function(String fileName, Uint8List bytes);

Future<void> _systemPrint(String fileName, Uint8List bytes) =>
    Printing.layoutPdf(name: fileName, onLayout: (_) async => bytes);

Future<void> _systemShare(String fileName, Uint8List bytes) =>
    Printing.sharePdf(bytes: bytes, filename: fileName);

String _money(double value) => value == value.roundToDouble()
    ? value.toStringAsFixed(0)
    : value.toStringAsFixed(2);

/// A percent as the invoice shows it: 16, 7.5.
String _plainNumber(double value) => value == value.roundToDouble()
    ? value.toStringAsFixed(0)
    : value.toStringAsFixed(2);

String _shekels(BuildContext context, double value) =>
    '${_money(value)} ${AppLocalization.get(context, 'shekel')}';

String _date(DateTime? value) =>
    value == null ? '' : formatDisplayDateTime(value);

/// A localized label for [key] under [prefix], or [fallback] (the server's
/// Arabic label) when the app has no translation for it.
String _label(BuildContext context, String key, String fallback) {
  if (key.isEmpty) return fallback;
  final text = AppLocalization.get(context, key);
  return text == key ? fallback : text;
}

/// The payment method's name; one this app does not know yet reads
/// "طريقة أخرى", never its raw code (audit 2026-12-10).
String _methodLabel(BuildContext context, String method) => _label(
  context,
  'invoice_method_$method',
  AppLocalization.get(context, 'invoice_method_other'),
);

/// "My invoices": one sales invoice per confirmed commission payment.
class DriverInvoicesScreen extends StatefulWidget {
  final String? token;

  /// Replace the server calls (tests).
  final DriverInvoiceListLoader? loadInvoices;
  final DriverInvoiceLoader? loadInvoice;

  const DriverInvoicesScreen({
    super.key,
    this.token,
    this.loadInvoices,
    this.loadInvoice,
  });

  @override
  State<DriverInvoicesScreen> createState() => _DriverInvoicesScreenState();
}

class _DriverInvoicesScreenState extends State<DriverInvoicesScreen> {
  late Future<List<DriverInvoiceSummary>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<List<DriverInvoiceSummary>> _load() {
    final loader = widget.loadInvoices;
    if (loader != null) return loader();
    final token = widget.token ?? '';
    return ProviderService().getInvoices(token);
  }

  void _retry() {
    setState(() {
      _future = _load();
    });
  }

  DriverInvoiceLoader get _invoiceLoader {
    final loader = widget.loadInvoice;
    if (loader != null) return loader;
    final token = widget.token ?? '';
    return (id) => ProviderService().getInvoice(token, id);
  }

  void _open(DriverInvoiceSummary invoice) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => DriverInvoiceScreen(
          invoiceId: invoice.id,
          code: invoice.code,
          loadInvoice: _invoiceLoader,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'my_invoices')),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: FutureBuilder<List<DriverInvoiceSummary>>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const AppLoadingState();
            }
            if (snapshot.hasError) {
              return AppErrorState(
                message: AppLocalization.get(context, 'invoices_load_error'),
                onRetry: _retry,
                retryLabel: AppLocalization.get(context, 'retry'),
              );
            }
            final invoices = snapshot.data ?? const [];
            if (invoices.isEmpty) {
              return AppEmptyState(
                icon: Icons.receipt_long_outlined,
                title: AppLocalization.get(context, 'invoices_empty_title'),
                message: AppLocalization.get(context, 'invoices_empty_message'),
              );
            }
            return RefreshIndicator(
              onRefresh: () async {
                _retry();
                await _future.catchError((_) => <DriverInvoiceSummary>[]);
              },
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 560),
                  child: ListView.separated(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: EdgeInsets.symmetric(
                      horizontal: Responsive.paddingHorizontal(context),
                      vertical: Responsive.paddingVertical(context),
                    ),
                    itemCount: invoices.length,
                    separatorBuilder: (_, _) =>
                        const SizedBox(height: AppSpacing.md),
                    itemBuilder: (context, index) => _InvoiceTile(
                      invoice: invoices[index],
                      onTap: () => _open(invoices[index]),
                    ),
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

class _InvoiceTile extends StatelessWidget {
  final DriverInvoiceSummary invoice;
  final VoidCallback onTap;

  const _InvoiceTile({required this.invoice, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final ordersText = AppLocalization.get(
      context,
      'invoice_orders_count',
    ).replaceAll('{count}', '${invoice.ordersCount}');

    return Material(
      key: Key('invoiceTile_${invoice.id}'),
      color: scheme.surfaceContainerLow,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
        side: BorderSide(color: scheme.outlineVariant),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
          child: Row(
            children: [
              Icon(
                Icons.receipt_long_outlined,
                color: invoice.voided
                    ? scheme.onSurfaceVariant
                    : scheme.primary,
              ),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: AppSpacing.sm,
                      runSpacing: AppSpacing.xs,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          invoice.code,
                          textDirection: TextDirection.ltr,
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.bold,
                            decoration: invoice.voided
                                ? TextDecoration.lineThrough
                                : null,
                          ),
                        ),
                        if (invoice.voided)
                          AppStatusChip(
                            label: AppLocalization.get(
                              context,
                              'invoice_voided',
                            ),
                            tone: AppTone.danger,
                          ),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.xs),
                    Text(
                      '${_date(invoice.issuedAt)} · $ordersText',
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    AppLocalization.get(context, 'invoice_paid'),
                    style: theme.textTheme.labelSmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                  Text(
                    _shekels(context, invoice.paidAmount),
                    style: theme.textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ],
              ),
              const SizedBox(width: AppSpacing.xs),
              Icon(
                Directionality.of(context) == TextDirection.rtl
                    ? Icons.chevron_left
                    : Icons.chevron_right,
                color: scheme.onSurfaceVariant,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// One invoice: what the driver received and did in the paid period, the
/// orders it covers, and the totals.
class DriverInvoiceScreen extends StatefulWidget {
  final String invoiceId;
  final String code;
  final DriverInvoiceLoader loadInvoice;

  /// Replace the system print dialog and share sheet (tests).
  final DriverInvoicePdfHandler? printPdf;
  final DriverInvoicePdfHandler? sharePdf;

  const DriverInvoiceScreen({
    super.key,
    required this.invoiceId,
    required this.code,
    required this.loadInvoice,
    this.printPdf,
    this.sharePdf,
  });

  @override
  State<DriverInvoiceScreen> createState() => _DriverInvoiceScreenState();
}

class _DriverInvoiceScreenState extends State<DriverInvoiceScreen> {
  late Future<DriverInvoice> _future;

  /// A PDF is being prepared: both buttons wait.
  bool _busy = false;

  Future<void> _exportPdf(
    DriverInvoice invoice,
    DriverInvoicePdfHandler handler,
  ) async {
    if (_busy) return;
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    final errorText = AppLocalization.get(context, 'invoice_pdf_error');
    final rtl = Directionality.of(context) == TextDirection.rtl;
    String text(String key, [String? fallback]) =>
        _label(context, key, fallback ?? key);
    try {
      final bytes = await buildDriverInvoicePdf(invoice, text: text, rtl: rtl);
      await handler('${invoice.code}.pdf', bytes);
    } catch (_) {
      messenger.showSnackBar(SnackBar(content: Text(errorText)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void initState() {
    super.initState();
    _future = widget.loadInvoice(widget.invoiceId);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.code, textDirection: TextDirection.ltr),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: FutureBuilder<DriverInvoice>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const AppLoadingState();
            }
            final invoice = snapshot.data;
            if (snapshot.hasError || invoice == null) {
              return AppErrorState(
                message: AppLocalization.get(context, 'invoice_load_error'),
                onRetry: () {
                  setState(() {
                    _future = widget.loadInvoice(widget.invoiceId);
                  });
                },
                retryLabel: AppLocalization.get(context, 'retry'),
              );
            }
            return Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 560),
                child: ListView(
                  padding: EdgeInsets.symmetric(
                    horizontal: Responsive.paddingHorizontal(context),
                    vertical: Responsive.paddingVertical(context),
                  ),
                  children: _sections(context, invoice),
                ),
              ),
            );
          },
        ),
      ),
    );
  }

  List<Widget> _sections(BuildContext context, DriverInvoice invoice) {
    final dangerTone = appToneStyle(context, AppTone.danger);
    final infoTone = appToneStyle(context, AppTone.info);
    final theme = Theme.of(context);
    final period = '${_date(invoice.periodFrom)} — ${_date(invoice.periodTo)}';

    return [
      Row(
        children: [
          Expanded(
            child: OutlinedButton.icon(
              key: const Key('invoicePrintButton'),
              onPressed: _busy
                  ? null
                  : () => _exportPdf(invoice, widget.printPdf ?? _systemPrint),
              icon: const Icon(Icons.print_outlined),
              label: Text(
                AppLocalization.get(context, 'invoice_print'),
                textAlign: TextAlign.center,
              ),
            ),
          ),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: OutlinedButton.icon(
              key: const Key('invoiceShareButton'),
              onPressed: _busy
                  ? null
                  : () => _exportPdf(invoice, widget.sharePdf ?? _systemShare),
              icon: const Icon(Icons.share_outlined),
              label: Text(
                AppLocalization.get(context, 'invoice_share'),
                textAlign: TextAlign.center,
              ),
            ),
          ),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      // The company's tax details, only when the server sent some.
      if (invoice.company case final company?)
        InvoiceCompanyHeader(company: company),
      if (invoice.voided) ...[
        InvoiceNotice(
          key: const Key('invoiceVoidedBanner'),
          tone: dangerTone,
          icon: Icons.block,
          text: AppLocalization.get(context, 'invoice_voided_banner'),
        ),
        const SizedBox(height: AppSpacing.md),
      ],
      InvoiceSection(
        title: AppLocalization.get(context, 'invoice_details'),
        icon: Icons.receipt_long_outlined,
        children: [
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_driver'),
            value: invoice.driverName,
            verified: invoice.driverVerified,
          ),
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_driver_id'),
            value: invoice.driverPublicId,
            ltr: true,
          ),
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_number'),
            value: invoice.code,
            ltr: true,
          ),
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_issued_at'),
            value: _date(invoice.issuedAt),
            ltr: true,
          ),
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_period'),
            value: period,
            ltr: true,
          ),
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_method'),
            value: _methodLabel(context, invoice.method),
          ),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      InvoiceSection(
        key: const Key('invoiceActivitySection'),
        title: AppLocalization.get(context, 'invoice_activity'),
        icon: Icons.insights_outlined,
        children: [
          if (invoice.partialBefore != null)
            Padding(
              padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
              child: InvoiceNotice(
                tone: infoTone,
                icon: Icons.info_outline,
                text: AppLocalization.get(context, 'invoice_partial_note'),
              ),
            ),
          for (final key in driverInvoiceSummaryKeys)
            InvoiceRow(
              label: AppLocalization.get(context, 'invoice_summary_$key'),
              value: '${invoice.summary[key] ?? 0}',
            ),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      InvoiceSection(
        title: AppLocalization.get(context, 'invoice_orders'),
        icon: Icons.local_shipping_outlined,
        children: [
          if (invoice.orders.isEmpty)
            Text(
              AppLocalization.get(context, 'invoice_no_orders'),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          for (final order in invoice.orders) _OrderTile(order: order),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      InvoiceSection(
        key: const Key('invoiceTotalsSection'),
        title: AppLocalization.get(context, 'invoice_totals'),
        icon: Icons.account_balance_wallet_outlined,
        children: [
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_gross'),
            value: _shekels(context, invoice.gross),
          ),
          if (invoice.vat > 0) ...[
            InvoiceRow(
              label: AppLocalization.get(
                context,
                'invoice_commission_before_vat',
              ),
              value: _shekels(context, invoice.commissionBeforeVat),
            ),
            InvoiceRow(
              key: const Key('invoiceVatRow'),
              label: AppLocalization.get(
                context,
                'invoice_vat_line',
              ).replaceAll('{vat}', _plainNumber(invoice.vatPercent)),
              value: _shekels(context, invoice.vat),
            ),
          ] else
            InvoiceRow(
              label: AppLocalization.get(context, 'invoice_commission'),
              value: _shekels(context, invoice.commission),
            ),
          if (invoice.subscription > 0)
            InvoiceRow(
              label: AppLocalization.get(context, 'invoice_subscription_line'),
              value: _shekels(context, invoice.subscription),
            ),
          if (invoice.plan == 'subscription' || invoice.subscription > 0)
            InvoiceRow(
              key: const Key('invoiceVatZeroRow'),
              label: AppLocalization.get(context, 'invoice_vat_zero'),
              value: _shekels(context, 0),
            ),
          if (invoice.adjustment != 0)
            InvoiceRow(
              label: AppLocalization.get(context, 'invoice_adjustment'),
              value: _shekels(context, invoice.adjustment),
            ),
          if (invoice.insurance != 0)
            InvoiceRow(
              key: const Key('invoiceInsuranceRow'),
              label: AppLocalization.get(context, 'invoice_insurance'),
              value: _shekels(context, invoice.insurance),
            ),
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_total_due'),
            value: _shekels(context, invoice.totalDue),
          ),
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_paid'),
            value: _shekels(context, invoice.paidAmount),
            strong: true,
          ),
          if (invoice.remaining > 0)
            InvoiceRow(
              label: AppLocalization.get(context, 'invoice_remaining'),
              value: _shekels(context, invoice.remaining),
            ),
          const Divider(height: AppSpacing.lg),
          InvoiceRow(
            label: AppLocalization.get(context, 'invoice_net'),
            value: _shekels(context, invoice.net),
            strong: true,
          ),
        ],
      ),
      const SizedBox(height: AppSpacing.lg),
      Text(
        AppLocalization.get(context, 'invoice_footer'),
        textAlign: TextAlign.center,
        style: theme.textTheme.bodySmall?.copyWith(
          color: theme.colorScheme.onSurfaceVariant,
        ),
      ),
    ];
  }
}

/// A titled box of an invoice screen (driver and store).
class InvoiceSection extends StatelessWidget {
  final String title;
  final IconData icon;
  final List<Widget> children;

  const InvoiceSection({
    super.key,
    required this.title,
    required this.icon,
    required this.children,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Container(
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLow,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(icon, size: AppSizes.iconMd, color: scheme.primary),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  title,
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.md),
          ...children,
        ],
      ),
    );
  }
}

/// A label and its value at the far end, like a receipt line.
class InvoiceRow extends StatelessWidget {
  final String label;
  final String value;
  final bool ltr;
  final bool strong;

  /// Follow the value with the "verified account" mark.
  final bool verified;

  const InvoiceRow({
    super.key,
    required this.label,
    required this.value,
    this.ltr = false,
    this.strong = false,
    this.verified = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final style = strong
        ? theme.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.bold)
        : theme.textTheme.bodyMedium;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Text(
              label,
              style: style?.copyWith(
                color: strong ? null : theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
          const SizedBox(width: AppSpacing.md),
          Flexible(
            child: verified
                ? NameWithBadge(
                    name: value,
                    verified: true,
                    maxLines: 2,
                    textAlign: TextAlign.end,
                    style: style?.copyWith(fontWeight: FontWeight.w600),
                  )
                : Text(
                    value,
                    textDirection: ltr ? TextDirection.ltr : null,
                    textAlign: TextAlign.end,
                    style: style?.copyWith(fontWeight: FontWeight.w600),
                  ),
          ),
        ],
      ),
    );
  }
}

class _OrderTile extends StatelessWidget {
  final DriverInvoiceOrder order;

  const _OrderTile({required this.order});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: scheme.onSurfaceVariant,
    );
    final type = _label(context, order.typeKey, order.type);
    final status = _label(
      context,
      order.statusKey.isEmpty ? '' : 'status_${order.statusKey}',
      order.status,
    );
    // The customer by ID only, never by name (privacy).
    final customer = order.customerPublicId.isEmpty
        ? ''
        : ' · ${AppLocalization.get(context, 'invoice_customer_id')}: '
              '${order.customerPublicId}';

    return Container(
      margin: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.md),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  type,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
              Text(
                '#${order.orderNumber}',
                textDirection: TextDirection.ltr,
                style: muted,
              ),
            ],
          ),
          if (order.description.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.xs),
            Text(
              order.description,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: theme.textTheme.bodySmall,
            ),
          ],
          const SizedBox(height: AppSpacing.xs),
          Text('${_date(order.acceptedAt)} · $status$customer', style: muted),
          const SizedBox(height: AppSpacing.sm),
          Wrap(
            spacing: AppSpacing.lg,
            runSpacing: AppSpacing.xs,
            children: [
              Text(
                '${AppLocalization.get(context, 'invoice_order_price')}: '
                '${_shekels(context, order.price)}',
                style: theme.textTheme.bodySmall,
              ),
              Text(
                '${AppLocalization.get(context, 'invoice_order_commission')}: '
                '${_shekels(context, order.commission)}',
                style: theme.textTheme.bodySmall,
              ),
              Text(
                '${AppLocalization.get(context, 'invoice_order_net')}: '
                '${_shekels(context, order.net)}',
                style: theme.textTheme.bodySmall?.copyWith(
                  fontWeight: FontWeight.bold,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// A coloured note inside an invoice screen.
class InvoiceNotice extends StatelessWidget {
  final AppToneStyle tone;
  final IconData icon;
  final String text;

  const InvoiceNotice({
    super.key,
    required this.tone,
    required this.icon,
    required this.text,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.md),
        border: Border.all(color: tone.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: AppSizes.iconSm, color: tone.foreground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: tone.foreground),
            ),
          ),
        ],
      ),
    );
  }
}

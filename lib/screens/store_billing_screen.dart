import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:printing/printing.dart';

import '../services/date_format.dart';
import '../services/live_refresh.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/money_settings_service.dart';
import '../services/socket_service.dart';
import '../services/store_invoice_pdf.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/invoice_company_header.dart';
import '../widgets/pay_now_text.dart';
import '../widgets/payment_contact.dart';
import '../widgets/store_own_delivery_parts.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import 'commission_payment_screen.dart';
import 'driver_invoices_screen.dart'
    show DriverInvoicePdfHandler, InvoiceNotice, InvoiceRow, InvoiceSection;

/// The store's account with the platform ("حسابي مع المنصة"), as drivers
/// have theirs: its plan, what it owes now, the cycle and the deadlines,
/// the box for the payment code the team sends, its invoices and the
/// latest lines (docs/stores/requirements.md items 13 and 14).
class StoreBillingScreen extends StatefulWidget {
  final String token;
  final StoreService? service;

  /// Replaces the server call for how to pay (tests).
  final PaymentContactLoader? loadContact;

  const StoreBillingScreen({
    super.key,
    required this.token,
    this.service,
    this.loadContact,
  });

  @override
  State<StoreBillingScreen> createState() => _StoreBillingScreenState();
}

class _StoreBillingScreenState extends State<StoreBillingScreen>
    with LiveRefresh {
  late final StoreService _service = widget.service ?? StoreService();
  StoreBilling? _billing;
  String? _error;
  StreamSubscription<void>? _changes;

  @override
  void initState() {
    super.initState();
    _load();
    _changes = SocketService.instance.onStoreBillingChanged.listen(
      (_) => _load(),
    );
  }

  @override
  void dispose() {
    _changes?.cancel();
    super.dispose();
  }

  @override
  Future<void> refreshLive() => _load();

  Future<void> _load() async {
    try {
      final billing = await _service.billing(widget.token);
      if (mounted) {
        setState(() {
          _billing = billing;
          _error = null;
        });
      }
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  void _paid(StoreCodeResult result) {
    setState(() => _billing = result.billing);
    final text =
        AppLocalization.get(
              context,
              result.partial
                  ? 'store_billing_paid_partial'
                  : 'store_billing_paid',
            )
            .replaceAll('{amount}', moneyNumber(result.amount))
            .replaceAll('{remaining}', moneyNumber(result.remaining))
            .replaceAll('{invoice}', result.invoiceCode);
    AppFeedback.success(
      context,
      [
        text,
        // Paid in whole shekels: the agorot wait (the owner, 2026-12-23).
        if (!result.partial && result.remaining > 0)
          AppLocalization.get(
            context,
            'pay_rest_next_time',
          ).replaceAll('{rest}', moneyNumber(result.remaining)),
      ].join(' '),
    );
  }

  Future<void> _openInvoice(StoreInvoiceSummary invoice) {
    return Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreInvoiceScreen(
          token: widget.token,
          invoiceId: invoice.id,
          service: _service,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final billing = _billing;
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_billing_title')),
      ),
      body: SafeArea(
        child: billing == null
            ? (_error != null
                  ? AppErrorState(message: _error!, onRetry: _load)
                  : const AppLoadingState())
            : RefreshIndicator(
                onRefresh: _load,
                child: ListView(
                  padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                  children: [
                    StoreBillingSummaryCard(billing: billing),
                    if (billing.due) ...[
                      const SizedBox(height: AppSpacing.md),
                      StoreBillingNotice(billing: billing),
                    ],
                    // Under one shekel waits for next time.
                    if (billing.payableNow >= 1 || billing.frozen) ...[
                      const SizedBox(height: AppSpacing.md),
                      PaymentContactBuilder(
                        token: widget.token,
                        load: widget.loadContact,
                        builder: _contactCard,
                      ),
                      const SizedBox(height: AppSpacing.md),
                      _StoreCodeCard(
                        token: widget.token,
                        service: _service,
                        lockedUntil: billing.codeLockedUntil,
                        codeHours: billing.codeHours,
                        onPaid: _paid,
                      ),
                    ],
                    const SizedBox(height: AppSpacing.lg),
                    _invoices(context, billing),
                    const SizedBox(height: AppSpacing.lg),
                    _entries(context, billing),
                  ],
                ),
              ),
      ),
    );
  }

  Widget _contactCard(BuildContext context, PaymentContact contact) {
    final whatsapp = contact.whatsapp.isEmpty
        ? CommissionPaymentScreen.salesWhatsApp
        : contact.whatsapp;
    final theme = Theme.of(context);
    return Card(
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              AppLocalization.get(context, 'store_billing_how_to_pay'),
              style: theme.textTheme.bodyMedium?.copyWith(height: 1.5),
            ),
            const SizedBox(height: AppSpacing.sm),
            Row(
              children: [
                const Icon(Icons.chat_outlined),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    whatsapp,
                    textDirection: TextDirection.ltr,
                    textAlign: TextAlign.start,
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                IconButton(
                  key: const Key('storeBillingCopyWhatsApp'),
                  tooltip: AppLocalization.get(context, 'copy_whatsapp_number'),
                  icon: const Icon(Icons.copy_rounded),
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: whatsapp));
                    if (context.mounted) {
                      AppFeedback.info(
                        context,
                        AppLocalization.get(context, 'whatsapp_number_copied'),
                      );
                    }
                  },
                ),
              ],
            ),
            PaymentAccounts(contact: contact),
          ],
        ),
      ),
    );
  }

  Widget _sectionTitle(BuildContext context, IconData icon, String key) {
    return Padding(
      padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
      child: Row(
        children: [
          Icon(icon, size: 20),
          const SizedBox(width: AppSpacing.sm),
          Text(
            AppLocalization.get(context, key),
            style: Theme.of(
              context,
            ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
        ],
      ),
    );
  }

  Widget _invoices(BuildContext context, StoreBilling billing) {
    String money(double value) => moneyText(value);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _sectionTitle(context, Icons.receipt_long_outlined, 'my_invoices'),
        if (billing.invoices.isEmpty)
          Text(AppLocalization.get(context, 'store_billing_no_invoices'))
        else
          Card(
            child: Column(
              children: [
                for (final invoice in billing.invoices)
                  ListTile(
                    key: Key('storeInvoice-${invoice.id}'),
                    leading: const Icon(Icons.receipt_outlined),
                    title: Text(
                      invoice.code,
                      textDirection: TextDirection.ltr,
                      textAlign: TextAlign.start,
                      style: invoice.voided
                          ? const TextStyle(
                              decoration: TextDecoration.lineThrough,
                            )
                          : null,
                    ),
                    subtitle: Text(
                      [
                        if (invoice.voided)
                          AppLocalization.get(context, 'invoice_voided'),
                        if (invoice.issuedAt != null)
                          formatDisplayDateTime(invoice.issuedAt!),
                        '${AppLocalization.get(context, 'store_billing_paid_label')} ${money(invoice.paidAmount)}',
                        if (invoice.remaining > 0)
                          '${AppLocalization.get(context, 'store_billing_remaining_label')} ${money(invoice.remaining)}',
                      ].join(' · '),
                    ),
                    trailing: const Icon(Icons.chevron_left_rounded),
                    onTap: () => _openInvoice(invoice),
                  ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _entries(BuildContext context, StoreBilling billing) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _sectionTitle(
          context,
          Icons.format_list_bulleted_rounded,
          'store_billing_entries',
        ),
        if (billing.entries.isEmpty)
          Text(AppLocalization.get(context, 'store_billing_no_entries'))
        else
          Card(
            child: Column(
              children: [
                for (final entry in billing.entries)
                  _entryTile(
                    context,
                    entry,
                    subscription: billing.plan == 'subscription',
                  ),
              ],
            ),
          ),
      ],
    );
  }

  /// [subscription]: the store is on the monthly plan, so a line of its
  /// own delivery says the sale's commission is in the subscription (the
  /// owner, 2026-12-25: shown as 0 so the store understands).
  Widget _entryTile(
    BuildContext context,
    StoreBillingEntry entry, {
    bool subscription = false,
  }) {
    final theme = Theme.of(context);
    String money(double? value) => moneyText(value ?? 0);
    // The end of the order's number, as the lines of one order are named.
    final orderTail = entry.storeOrderId.length > 8
        ? entry.storeOrderId.substring(entry.storeOrderId.length - 8)
        : entry.storeOrderId;
    final title = switch (entry.kind) {
      'commission' =>
        '${AppLocalization.get(context, 'store_billing_kind_commission')} #$orderTail',
      // The order's insurance, and at «استلام من المحل» the customer's
      // insurance debt the store collected for the platform.
      'insurance' =>
        '${AppLocalization.get(context, 'store_billing_kind_insurance')} #$orderTail',
      'insurance_debt' =>
        '${AppLocalization.get(context, 'store_billing_kind_insurance_debt')} #$orderTail',
      // «بوصّلها أنا»: a driver's commission on the store's own delivery.
      'own_delivery' =>
        '${AppLocalization.get(context, 'store_billing_kind_own_delivery')} #$orderTail',
      'subscription' => AppLocalization.get(
        context,
        'store_billing_kind_subscription',
      ),
      'adjustment' =>
        '${AppLocalization.get(context, 'store_billing_kind_adjustment')}${entry.note.isEmpty ? '' : ': ${entry.note}'}',
      _ => AppLocalization.get(context, 'store_billing_kind_payment'),
    };
    final detail = [
      if (entry.kind == 'commission')
        entry.rateType == 'fixed'
            ? AppLocalization.get(
                context,
                'store_billing_rate_fixed',
              ).replaceAll('{amount}', money(entry.rateValue))
            : AppLocalization.get(context, 'store_billing_rate_percent')
                  .replaceAll('{rate}', plainNumber(entry.rateValue ?? 0))
                  .replaceAll('{price}', money(entry.goodsPrice)),
      if (entry.kind == 'own_delivery')
        entry.free
            ? AppLocalization.get(context, 'store_billing_own_delivery_free')
            : AppLocalization.get(
                context,
                'store_billing_own_delivery_rate',
              ).replaceAll(
                '{rate}',
                ownDeliveryCommissionText(context, switch (entry.rateValue) {
                  final double value => OwnDeliveryCommission(
                    value: value,
                    percent: entry.rateType == 'percent',
                    vat: entry.vat,
                  ),
                  null => null,
                }),
              ),
      if (entry.kind == 'own_delivery' && subscription)
        AppLocalization.get(context, 'store_billing_sale_in_subscription'),
      if (entry.at != null) formatDisplayDateTime(entry.at!),
      if (entry.voided)
        AppLocalization.get(context, switch (entry.voidReason) {
          'payment_undone' ||
          'exemption_undone' => 'store_billing_voided_by_team',
          _ => 'store_billing_voided',
        }),
    ].join(' · ');
    final payment = entry.amount < 0;
    return ListTile(
      leading: Icon(
        payment ? Icons.payments_outlined : Icons.add_card_outlined,
        color: payment
            ? appToneStyle(context, AppTone.success).foreground
            : null,
      ),
      title: Text(title),
      subtitle: Text(detail),
      trailing: Text(
        '${payment ? '−' : ''}${money(entry.amount.abs())}',
        textDirection: TextDirection.ltr,
        style: theme.textTheme.titleSmall?.copyWith(
          fontWeight: FontWeight.w700,
          decoration: entry.voided ? TextDecoration.lineThrough : null,
        ),
      ),
    );
  }
}

/// The plan, what the store owes now and where collection stands.
class StoreBillingSummaryCard extends StatelessWidget {
  final StoreBilling billing;

  const StoreBillingSummaryCard({super.key, required this.billing});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // Gold all the time (the owner, 2026-12-17), red once frozen.
    final tone = appToneStyle(
      context,
      billing.frozen
          ? AppTone.danger
          : billing.due
          ? AppTone.warning
          : AppTone.accent,
    );
    return Container(
      key: const Key('storeBillingSummary'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
        border: Border.all(color: tone.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            AppLocalization.get(context, 'store_billing_owed'),
            style: theme.textTheme.titleSmall,
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            moneyText(billing.owed),
            key: const Key('storeBillingOwed'),
            textDirection: TextDirection.ltr,
            style: theme.textTheme.headlineMedium?.copyWith(
              fontWeight: FontWeight.w800,
              color: tone.foreground,
            ),
          ),
          PayNowLine(
            owed: billing.owed,
            payable: billing.payable,
            color: tone.foreground,
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(storeBillingPlanText(context, billing)),
          if (storeBillingStageText(context, billing) case final stage?) ...[
            const SizedBox(height: AppSpacing.xs),
            Text(stage, style: theme.textTheme.bodySmall),
          ],
        ],
      ),
    );
  }
}

/// "Pay by …" (grace) or "your store is closed until you pay" (frozen).
class StoreBillingNotice extends StatelessWidget {
  final StoreBilling billing;
  final VoidCallback? onTap;

  const StoreBillingNotice({super.key, required this.billing, this.onTap});

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(
      context,
      billing.frozen ? AppTone.danger : AppTone.warning,
    );
    final notice = billing.frozen
        ? AppLocalization.get(
            context,
            'store_billing_frozen_notice',
          ).replaceAll('{amount}', moneyNumber(billing.owed))
        : AppLocalization.get(context, 'store_billing_due_notice')
              .replaceAll('{amount}', moneyNumber(billing.owed))
              .replaceAll(
                '{date}',
                billing.graceEndsAt == null
                    ? '—'
                    : formatDisplayDateTime(billing.graceEndsAt!),
              );
    final text = [
      notice,
      ?payNowText(context, billing.owed, payable: billing.payable),
    ].join(' ');
    return Material(
      key: const Key('storeBillingNotice'),
      color: tone.background,
      borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.lg),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsetsDirectional.all(AppSpacing.md),
          decoration: BoxDecoration(
            borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
            border: Border.all(color: tone.border),
          ),
          child: Row(
            children: [
              Icon(
                billing.frozen ? Icons.lock_outline : Icons.schedule_rounded,
                color: tone.foreground,
              ),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Text(
                  text,
                  style: TextStyle(
                    color: tone.foreground,
                    fontWeight: FontWeight.w600,
                    height: 1.4,
                  ),
                ),
              ),
              if (onTap != null)
                Icon(Icons.chevron_left_rounded, color: tone.foreground),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Subscription 100 ₪ every 30 days", "10% of the goods price" ...
String storeBillingPlanText(BuildContext context, StoreBilling billing) {
  switch (billing.plan) {
    case 'subscription':
      // 30 is the calendar month (services/billingMonth.js).
      return AppLocalization.get(
            context,
            billing.cycleDays == 30
                ? 'store_billing_plan_subscription_month'
                : 'store_billing_plan_subscription',
          )
          .replaceAll('{amount}', moneyNumber(billing.subscriptionAmount ?? 0))
          .replaceAll('{days}', '${billing.cycleDays}');
    case 'commission':
      return billing.commissionType == 'fixed'
          ? AppLocalization.get(
              context,
              'store_billing_plan_fixed',
            ).replaceAll('{amount}', moneyNumber(billing.commissionValue ?? 0))
          : AppLocalization.get(
              context,
              'store_billing_plan_percent',
            ).replaceAll('{rate}', plainNumber(billing.commissionValue ?? 0));
    default:
      return AppLocalization.get(context, 'store_billing_plan_none');
  }
}

/// The deadline line, or null when collection is off.
String? storeBillingStageText(BuildContext context, StoreBilling billing) {
  String date(DateTime? value) =>
      value == null ? '—' : formatDisplayDateTime(value);
  return switch (billing.stage) {
    StoreBillingStage.cycle => AppLocalization.get(
      context,
      'store_billing_cycle_ends',
    ).replaceAll('{date}', date(billing.cycleEndsAt)),
    StoreBillingStage.grace => AppLocalization.get(
      context,
      'store_billing_grace_ends',
    ).replaceAll('{date}', date(billing.graceEndsAt)),
    StoreBillingStage.frozen => AppLocalization.get(
      context,
      'store_billing_frozen_since',
    ).replaceAll('{date}', date(billing.frozenAt)),
    StoreBillingStage.off => null,
  };
}

/// The box where the store types the 8-digit code the team sent.
class _StoreCodeCard extends StatefulWidget {
  final String token;
  final StoreService service;
  final DateTime? lockedUntil;
  final ValueChanged<StoreCodeResult> onPaid;

  /// How many hours a code works.
  final int codeHours;

  const _StoreCodeCard({
    required this.codeHours,
    required this.token,
    required this.service,
    required this.lockedUntil,
    required this.onPaid,
  });

  @override
  State<_StoreCodeCard> createState() => _StoreCodeCardState();
}

class _StoreCodeCardState extends State<_StoreCodeCard> {
  static const _codeLength = 8;
  final _controller = TextEditingController();
  bool _sending = false;
  String? _error;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  /// The code in western digits (Arabic digits typed too).
  String get _typed {
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    return _controller.text.trim().split('').map((ch) {
      final index = arabic.indexOf(ch);
      return index >= 0 ? '$index' : ch;
    }).join();
  }

  Future<void> _submit() async {
    if (_sending) return;
    final code = _typed;
    if (!RegExp(r'^\d{8}$').hasMatch(code)) {
      setState(
        () =>
            _error = AppLocalization.get(context, 'store_billing_code_format'),
      );
      return;
    }
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final result = await widget.service.confirmBillingCode(
        widget.token,
        code,
      );
      if (!mounted) return;
      _controller.clear();
      setState(() => _sending = false);
      widget.onPaid(result);
    } on StoreRequestException catch (e) {
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error = e.attemptsLeft != null
            ? '${e.message} ${AppLocalization.get(context, 'store_billing_attempts_left').replaceAll('{n}', '${e.attemptsLeft}')}'
            : e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final locked =
        widget.lockedUntil != null &&
        widget.lockedUntil!.isAfter(DateTime.now());
    return Container(
      key: const Key('storeBillingCodeCard'),
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLow,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            AppLocalization.get(context, 'payment_code_section_title'),
            style: theme.textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.bold,
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(
            AppLocalization.get(
              context,
              'store_billing_code_instructions',
            ).replaceAll('{hours}', '${widget.codeHours}'),
            style: theme.textTheme.bodyMedium?.copyWith(height: 1.5),
          ),
          const SizedBox(height: AppSpacing.md),
          TextField(
            key: const Key('storeBillingCodeField'),
            controller: _controller,
            enabled: !_sending && !locked,
            keyboardType: TextInputType.number,
            textInputAction: TextInputAction.done,
            textDirection: TextDirection.ltr,
            textAlign: TextAlign.center,
            autofillHints: const [AutofillHints.oneTimeCode],
            maxLength: _codeLength,
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp(r'[0-9٠-٩]')),
              LengthLimitingTextInputFormatter(_codeLength),
            ],
            style: theme.textTheme.headlineSmall?.copyWith(
              letterSpacing: 6,
              fontWeight: FontWeight.bold,
            ),
            decoration: InputDecoration(
              labelText: AppLocalization.get(context, 'payment_code_label'),
              hintText: AppLocalization.get(context, 'payment_code_hint'),
              errorText:
                  _error ??
                  (locked
                      ? AppLocalization.get(context, 'payment_code_locked')
                      : null),
              errorMaxLines: 3,
              counterText: '',
            ),
            onChanged: (_) {
              if (_error != null) setState(() => _error = null);
            },
            onSubmitted: (_) => _submit(),
          ),
          const SizedBox(height: AppSpacing.md),
          FilledButton.icon(
            key: const Key('storeBillingCodeSubmit'),
            onPressed: _sending || locked ? null : _submit,
            icon: _sending
                ? SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: scheme.onPrimary,
                    ),
                  )
                : const Icon(Icons.check_circle_outline, size: 20),
            label: Text(AppLocalization.get(context, 'payment_code_submit')),
          ),
        ],
      ),
    );
  }
}

/// One invoice, as detailed as the driver's (the owner, 2026-12-18): the
/// store, the period's activity and orders, the lines it settles, what was
/// due, paid and left, and a PDF to print, save or share.
class StoreInvoiceScreen extends StatefulWidget {
  final String token;
  final String invoiceId;
  final StoreService? service;

  /// Replace the system print dialog and share sheet (tests).
  final DriverInvoicePdfHandler? printPdf;
  final DriverInvoicePdfHandler? sharePdf;

  const StoreInvoiceScreen({
    super.key,
    required this.token,
    required this.invoiceId,
    this.service,
    this.printPdf,
    this.sharePdf,
  });

  @override
  State<StoreInvoiceScreen> createState() => _StoreInvoiceScreenState();
}

Future<void> _systemPrint(String fileName, Uint8List bytes) =>
    Printing.layoutPdf(name: fileName, onLayout: (_) async => bytes);

Future<void> _systemShare(String fileName, Uint8List bytes) =>
    Printing.sharePdf(bytes: bytes, filename: fileName);

class _StoreInvoiceScreenState extends State<StoreInvoiceScreen> {
  late final StoreService _service = widget.service ?? StoreService();
  StoreInvoice? _invoice;
  String? _error;

  /// A PDF is being prepared: both buttons wait.
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final invoice = await _service.billingInvoice(
        widget.token,
        widget.invoiceId,
      );
      if (mounted) setState(() => _invoice = invoice);
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  /// The text of [key], or [fallback] (the server's Arabic) when the app
  /// has none.
  String _text(String key, [String? fallback]) {
    final text = AppLocalization.get(context, key);
    return text == key ? (fallback ?? key) : text;
  }

  Future<void> _exportPdf(
    StoreInvoice invoice,
    DriverInvoicePdfHandler handler,
  ) async {
    if (_busy) return;
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    final errorText = AppLocalization.get(context, 'invoice_pdf_error');
    final rtl = Directionality.of(context) == TextDirection.rtl;
    try {
      final bytes = await buildStoreInvoicePdf(invoice, text: _text, rtl: rtl);
      await handler('${invoice.code}.pdf', bytes);
    } catch (_) {
      messenger.showSnackBar(SnackBar(content: Text(errorText)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final invoice = _invoice;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          invoice?.code ?? AppLocalization.get(context, 'store_invoice_title'),
          textDirection: invoice == null ? null : TextDirection.ltr,
        ),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: invoice == null
            ? (_error != null
                  ? AppErrorState(message: _error!, onRetry: _load)
                  : const AppLoadingState())
            : Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 560),
                  child: ListView(
                    padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                    children: _sections(context, invoice),
                  ),
                ),
              ),
      ),
    );
  }

  List<Widget> _sections(BuildContext context, StoreInvoice invoice) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    String money(double value) => moneyText(value);
    String date(DateTime? value) =>
        value == null ? '' : formatDisplayDateTime(value);
    final muted = theme.textTheme.bodyMedium?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    return [
      Row(
        children: [
          Expanded(
            child: OutlinedButton.icon(
              key: const Key('storeInvoicePrintButton'),
              onPressed: _busy
                  ? null
                  : () => _exportPdf(invoice, widget.printPdf ?? _systemPrint),
              icon: const Icon(Icons.print_outlined),
              label: Text(t('invoice_print'), textAlign: TextAlign.center),
            ),
          ),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: OutlinedButton.icon(
              key: const Key('storeInvoiceShareButton'),
              onPressed: _busy
                  ? null
                  : () => _exportPdf(invoice, widget.sharePdf ?? _systemShare),
              icon: const Icon(Icons.share_outlined),
              label: Text(t('invoice_share'), textAlign: TextAlign.center),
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
          key: const Key('storeInvoiceVoidedBanner'),
          tone: appToneStyle(context, AppTone.danger),
          icon: Icons.block,
          text: t('invoice_voided_banner'),
        ),
        const SizedBox(height: AppSpacing.md),
      ],
      InvoiceSection(
        title: t('invoice_details'),
        icon: Icons.receipt_long_outlined,
        children: [
          InvoiceRow(label: t('invoice_store'), value: invoice.storeName),
          if (invoice.storePublicId.isNotEmpty)
            InvoiceRow(
              label: t('invoice_store_id'),
              value: invoice.storePublicId,
              ltr: true,
            ),
          InvoiceRow(
            key: const Key('storeInvoiceCode'),
            label: t('invoice_number'),
            value: invoice.code,
            ltr: true,
          ),
          InvoiceRow(
            label: t('invoice_issued_at'),
            value: date(invoice.issuedAt),
            ltr: true,
          ),
          if (invoice.periodTo != null)
            InvoiceRow(
              label: t('invoice_period'),
              value: '${date(invoice.periodFrom)} — ${date(invoice.periodTo)}',
              ltr: true,
            ),
          InvoiceRow(
            label: t('invoice_method'),
            value: _text(
              'invoice_method_${invoice.method}',
              t('invoice_method_other'),
            ),
          ),
        ],
      ),
      if (invoice.summary.isNotEmpty) ...[
        const SizedBox(height: AppSpacing.md),
        InvoiceSection(
          key: const Key('storeInvoiceActivity'),
          title: t('invoice_activity'),
          icon: Icons.insights_outlined,
          children: [
            for (final row in invoice.summary)
              InvoiceRow(
                label: _text('store_invoice_summary_${row.key}', row.label),
                value: '${row.value}',
              ),
          ],
        ),
      ],
      const SizedBox(height: AppSpacing.md),
      InvoiceSection(
        key: const Key('storeInvoiceOrders'),
        title: t('store_invoice_orders'),
        icon: Icons.storefront_outlined,
        children: [
          if (invoice.orders.isEmpty)
            Text(t('store_invoice_no_orders'), style: muted),
          for (final order in invoice.orders)
            _StoreInvoiceOrderTile(
              order: order,
              status: _text(
                'store_invoice_status_${order.statusKey}',
                order.status,
              ),
              money: money,
            ),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      InvoiceSection(
        key: const Key('storeInvoiceLines'),
        title: t('store_invoice_lines'),
        icon: Icons.list_alt_outlined,
        children: [
          if (invoice.lines.isEmpty)
            Text(t('store_invoice_no_lines'), style: muted),
          for (final line in invoice.lines)
            InvoiceRow(
              label: [
                line.description,
                if (line.at != null) date(line.at),
              ].join('\n'),
              value: money(line.amount),
            ),
        ],
      ),
      const SizedBox(height: AppSpacing.md),
      InvoiceSection(
        key: const Key('storeInvoiceTotals'),
        title: t('invoice_totals'),
        icon: Icons.account_balance_wallet_outlined,
        children: [
          if (invoice.goodsTotal > 0)
            InvoiceRow(
              label: t('store_invoice_goods_total'),
              value: money(invoice.goodsTotal),
            ),
          // VAT: on the per-order commission; 0 on the subscription.
          if (invoice.vatTotal > 0) ...[
            InvoiceRow(
              label: t('invoice_commission_before_vat'),
              value: money(invoice.totalBeforeVat),
            ),
            InvoiceRow(
              key: const Key('storeInvoiceVat'),
              label: t(
                'invoice_vat_line',
              ).replaceAll('{vat}', plainNumber(invoice.vatPercent)),
              value: money(invoice.vatTotal),
            ),
          ] else if (invoice.plan == 'subscription')
            InvoiceRow(label: t('invoice_vat_zero'), value: money(0)),
          InvoiceRow(
            label: t('invoice_total_due'),
            value: money(invoice.totalDue),
          ),
          InvoiceRow(
            label: t('invoice_paid'),
            value: money(invoice.paidAmount),
            strong: true,
          ),
          if (invoice.remaining > 0)
            InvoiceRow(
              label: t('invoice_remaining'),
              value: money(invoice.remaining),
            ),
          if (invoice.partial)
            Padding(
              padding: const EdgeInsetsDirectional.only(top: AppSpacing.sm),
              child: Text(t('store_invoice_partial'), style: muted),
            ),
        ],
      ),
      if (invoice.company?.note case final note? when note.isNotEmpty)
        InvoiceCompanyNote(note: note),
      const SizedBox(height: AppSpacing.lg),
      Text(
        t('invoice_footer'),
        textAlign: TextAlign.center,
        style: theme.textTheme.bodySmall?.copyWith(
          color: theme.colorScheme.onSurfaceVariant,
        ),
      ),
    ];
  }
}

/// One order of the invoice: its number, when the customer agreed, the
/// customer's ID (never the name), its status, the goods and the commission.
class _StoreInvoiceOrderTile extends StatelessWidget {
  final StoreInvoiceOrder order;
  final String status;
  final String Function(double value) money;

  const _StoreInvoiceOrderTile({
    required this.order,
    required this.status,
    required this.money,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: scheme.onSurfaceVariant,
    );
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
                  status,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
              Text(
                order.orderNumber,
                textDirection: TextDirection.ltr,
                style: muted,
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            '${order.agreedAt == null ? '' : formatDisplayDateTime(order.agreedAt!)}$customer',
            style: muted,
          ),
          const SizedBox(height: AppSpacing.sm),
          Wrap(
            spacing: AppSpacing.lg,
            runSpacing: AppSpacing.xs,
            children: [
              Text(
                '${AppLocalization.get(context, 'store_invoice_goods')}: '
                '${money(order.goodsPrice)}',
                style: theme.textTheme.bodySmall,
              ),
              Text(
                '${AppLocalization.get(context, 'invoice_order_commission')}: '
                '${money(order.commission)}',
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

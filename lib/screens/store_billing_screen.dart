import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/socket_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/invoice_company_header.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import 'commission_payment_screen.dart';

/// The store's account with the platform ("حسابي مع المنصة"), as drivers
/// have theirs: its plan, what it owes now, the cycle and the deadlines,
/// the box for the payment code the team sends, its invoices and the
/// latest lines (docs/stores/requirements.md items 13 and 14).
class StoreBillingScreen extends StatefulWidget {
  final String token;
  final StoreService? service;

  const StoreBillingScreen({super.key, required this.token, this.service});

  @override
  State<StoreBillingScreen> createState() => _StoreBillingScreenState();
}

class _StoreBillingScreenState extends State<StoreBillingScreen> {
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
            .replaceAll('{amount}', storeMoneyText(result.amount))
            .replaceAll('{remaining}', storeMoneyText(result.remaining))
            .replaceAll('{invoice}', result.invoiceCode);
    AppFeedback.success(context, text);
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
                    if (billing.owed > 0) ...[
                      const SizedBox(height: AppSpacing.md),
                      _contactCard(context),
                      const SizedBox(height: AppSpacing.md),
                      _StoreCodeCard(
                        token: widget.token,
                        service: _service,
                        lockedUntil: billing.codeLockedUntil,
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

  Widget _contactCard(BuildContext context) {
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
                    CommissionPaymentScreen.salesWhatsApp,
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
                    await Clipboard.setData(
                      const ClipboardData(
                        text: CommissionPaymentScreen.salesWhatsApp,
                      ),
                    );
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
    String money(double value) => '${storeMoneyText(value)} ₪';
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
                    ),
                    subtitle: Text(
                      [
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
                for (final entry in billing.entries) _entryTile(context, entry),
              ],
            ),
          ),
      ],
    );
  }

  Widget _entryTile(BuildContext context, StoreBillingEntry entry) {
    final theme = Theme.of(context);
    String money(double? value) => '${storeMoneyText(value ?? 0)} ₪';
    final title = switch (entry.kind) {
      'commission' =>
        '${AppLocalization.get(context, 'store_billing_kind_commission')} #${entry.storeOrderId.length > 8 ? entry.storeOrderId.substring(entry.storeOrderId.length - 8) : entry.storeOrderId}',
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
                  .replaceAll('{rate}', storeMoneyText(entry.rateValue ?? 0))
                  .replaceAll('{price}', money(entry.goodsPrice)),
      if (entry.at != null) formatDisplayDateTime(entry.at!),
      if (entry.voided) AppLocalization.get(context, 'store_billing_voided'),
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
            '${storeMoneyText(billing.owed)} ₪',
            key: const Key('storeBillingOwed'),
            textDirection: TextDirection.ltr,
            style: theme.textTheme.headlineMedium?.copyWith(
              fontWeight: FontWeight.w800,
              color: tone.foreground,
            ),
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
    final text = billing.frozen
        ? AppLocalization.get(
            context,
            'store_billing_frozen_notice',
          ).replaceAll('{amount}', storeMoneyText(billing.owed))
        : AppLocalization.get(context, 'store_billing_due_notice')
              .replaceAll('{amount}', storeMoneyText(billing.owed))
              .replaceAll(
                '{date}',
                billing.graceEndsAt == null
                    ? '—'
                    : formatDisplayDateTime(billing.graceEndsAt!),
              );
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
      return AppLocalization.get(context, 'store_billing_plan_subscription')
          .replaceAll(
            '{amount}',
            storeMoneyText(billing.subscriptionAmount ?? 0),
          )
          .replaceAll('{days}', '${billing.cycleDays}');
    case 'commission':
      return billing.commissionType == 'fixed'
          ? AppLocalization.get(context, 'store_billing_plan_fixed').replaceAll(
              '{amount}',
              storeMoneyText(billing.commissionValue ?? 0),
            )
          : AppLocalization.get(
              context,
              'store_billing_plan_percent',
            ).replaceAll(
              '{rate}',
              storeMoneyText(billing.commissionValue ?? 0),
            );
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

  const _StoreCodeCard({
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
            AppLocalization.get(context, 'store_billing_code_instructions'),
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

/// One invoice: the store, the lines it settles, what was due, paid and
/// left.
class StoreInvoiceScreen extends StatefulWidget {
  final String token;
  final String invoiceId;
  final StoreService? service;

  const StoreInvoiceScreen({
    super.key,
    required this.token,
    required this.invoiceId,
    this.service,
  });

  @override
  State<StoreInvoiceScreen> createState() => _StoreInvoiceScreenState();
}

class _StoreInvoiceScreenState extends State<StoreInvoiceScreen> {
  late final StoreService _service = widget.service ?? StoreService();
  StoreInvoice? _invoice;
  String? _error;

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

  @override
  Widget build(BuildContext context) {
    final invoice = _invoice;
    final theme = Theme.of(context);
    String money(double value) => '${storeMoneyText(value)} ₪';
    Widget row(String key, String value, {bool strong = false}) => Padding(
      padding: const EdgeInsetsDirectional.symmetric(vertical: AppSpacing.xs),
      child: Row(
        children: [
          Expanded(child: Text(AppLocalization.get(context, key))),
          Text(
            value,
            textDirection: TextDirection.ltr,
            style: strong ? const TextStyle(fontWeight: FontWeight.w800) : null,
          ),
        ],
      ),
    );
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_invoice_title')),
      ),
      body: SafeArea(
        child: invoice == null
            ? (_error != null
                  ? AppErrorState(message: _error!, onRetry: _load)
                  : const AppLoadingState())
            : ListView(
                padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                children: [
                  // The company's tax details, only when the server sent
                  // some.
                  if (invoice.company case final company?)
                    InvoiceCompanyHeader(company: company),
                  Text(
                    invoice.code,
                    key: const Key('storeInvoiceCode'),
                    textDirection: TextDirection.ltr,
                    textAlign: TextAlign.start,
                    style: theme.textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  if (invoice.issuedAt != null)
                    Text(formatDisplayDateTime(invoice.issuedAt!)),
                  const SizedBox(height: AppSpacing.sm),
                  Text(
                    [
                      invoice.storeName,
                      if (invoice.storePublicId.isNotEmpty)
                        'ID ${invoice.storePublicId}',
                    ].join(' · '),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  Card(
                    child: Column(
                      children: [
                        if (invoice.lines.isEmpty)
                          ListTile(
                            title: Text(
                              AppLocalization.get(
                                context,
                                'store_invoice_no_lines',
                              ),
                            ),
                          ),
                        for (final line in invoice.lines)
                          ListTile(
                            title: Text(line.description),
                            subtitle: line.at == null
                                ? null
                                : Text(formatDisplayDateTime(line.at!)),
                            trailing: Text(
                              money(line.amount),
                              textDirection: TextDirection.ltr,
                            ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  // VAT: on the per-order commission; 0 on the subscription.
                  if (invoice.vatTotal > 0) ...[
                    row(
                      'invoice_commission_before_vat',
                      money(invoice.totalBeforeVat),
                    ),
                    Padding(
                      key: const Key('storeInvoiceVat'),
                      padding: const EdgeInsetsDirectional.symmetric(
                        vertical: AppSpacing.xs,
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              AppLocalization.get(
                                context,
                                'invoice_vat_line',
                              ).replaceAll(
                                '{vat}',
                                storeMoneyText(invoice.vatPercent),
                              ),
                            ),
                          ),
                          Text(
                            money(invoice.vatTotal),
                            textDirection: TextDirection.ltr,
                          ),
                        ],
                      ),
                    ),
                  ] else if (invoice.plan == 'subscription')
                    row('invoice_vat_zero', money(0)),
                  row('store_invoice_total_due', money(invoice.totalDue)),
                  row(
                    'store_billing_paid_label',
                    money(invoice.paidAmount),
                    strong: true,
                  ),
                  row(
                    'store_billing_remaining_label',
                    money(invoice.remaining),
                  ),
                  if (invoice.partial)
                    Padding(
                      padding: const EdgeInsetsDirectional.only(
                        top: AppSpacing.sm,
                      ),
                      child: Text(
                        AppLocalization.get(context, 'store_invoice_partial'),
                      ),
                    ),
                ],
              ),
      ),
    );
  }
}

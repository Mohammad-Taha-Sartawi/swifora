import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../models/provider_stats.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/money_settings_service.dart';
import '../services/provider_service.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../widgets/commission_billing_notice.dart';
import '../widgets/pay_now_text.dart';
import '../widgets/payment_contact.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_tone.dart';
import 'driver_invoices_screen.dart';

/// Sends a payment confirmation code to the server.
typedef PaymentCodeConfirmer = Future<PaymentCodeResult> Function(String code);

/// "Pay now": the amount due, the sales team's WhatsApp number, and the box
/// where the driver enters the 8-digit code that confirms the payment.
/// Pops with `true` once a code was accepted.
class CommissionPaymentScreen extends StatelessWidget {
  /// Shown until the owner sets another number in the dashboard, and when the
  /// server cannot be reached.
  static const String salesWhatsApp = '+970569571995';

  final double dueAmount;

  /// The driver's session, used to send the code.
  final String? token;

  /// Periodic collection state: a due notice or freeze is shown on top.
  final CommissionBilling billing;

  /// Replaces the server call (tests).
  final PaymentCodeConfirmer? confirmCode;

  /// Replace the invoice calls of "My invoices" (tests).
  final DriverInvoiceListLoader? loadInvoices;
  final DriverInvoiceLoader? loadInvoice;

  /// Replaces the server call for how to pay (tests).
  final PaymentContactLoader? loadContact;

  const CommissionPaymentScreen({
    super.key,
    required this.dueAmount,
    this.token,
    this.billing = const CommissionBilling(),
    this.confirmCode,
    this.loadInvoices,
    this.loadInvoice,
    this.loadContact,
  });

  bool get _hasInvoices =>
      loadInvoices != null || (token != null && token!.isNotEmpty);

  PaymentCodeConfirmer? get _confirmer {
    if (confirmCode != null) return confirmCode;
    final session = token;
    if (session == null || session.isEmpty) return null;
    return (code) => ProviderService().confirmPaymentCode(session, code);
  }

  @override
  Widget build(BuildContext context) => PaymentContactBuilder(
    token: token,
    load: loadContact,
    builder: _buildScreen,
  );

  Widget _buildScreen(BuildContext context, PaymentContact contact) {
    final whatsapp = contact.whatsapp.isEmpty
        ? salesWhatsApp
        : contact.whatsapp;
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final warningTone = appToneStyle(context, AppTone.warning);
    final accentTone = appToneStyle(context, AppTone.accent);

    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'commission_payment_title')),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 560),
            child: SingleChildScrollView(
              padding: EdgeInsets.symmetric(
                horizontal: Responsive.paddingHorizontal(context),
                vertical: Responsive.paddingVertical(context),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (billing.needsAttention) ...[
                    _BillingNoticeCard(billing: billing, dueAmount: dueAmount),
                    const SizedBox(height: AppSpacing.lg),
                  ],
                  Container(
                    padding: const EdgeInsets.all(AppSpacing.xl),
                    decoration: BoxDecoration(
                      color: warningTone.background,
                      borderRadius: BorderRadiusDirectional.circular(
                        AppRadius.lg,
                      ),
                      border: Border.all(color: warningTone.border),
                    ),
                    child: Column(
                      children: [
                        Icon(
                          Icons.account_balance_wallet_outlined,
                          color: warningTone.foreground,
                          size: AppSizes.iconLg,
                        ),
                        const SizedBox(height: AppSpacing.sm),
                        Text(
                          AppLocalization.get(context, 'commission_due_amount'),
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: warningTone.foreground,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.xs),
                        Text(
                          // With its agorot, as on the home card.
                          moneyText(dueAmount),
                          style: theme.textTheme.headlineMedium?.copyWith(
                            color: warningTone.foreground,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        PayNowLine(
                          owed: dueAmount,
                          payable: billing.payable,
                          color: warningTone.foreground,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  Container(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    decoration: BoxDecoration(
                      color: scheme.surfaceContainerLow,
                      borderRadius: BorderRadiusDirectional.circular(
                        AppRadius.lg,
                      ),
                      border: Border.all(color: scheme.outlineVariant),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              Icons.support_agent_outlined,
                              color: accentTone.foreground,
                            ),
                            const SizedBox(width: AppSpacing.sm),
                            Text(
                              AppLocalization.get(context, 'payment_method'),
                              style: theme.textTheme.titleMedium?.copyWith(
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: AppSpacing.md),
                        Text(
                          AppLocalization.get(
                            context,
                            'payment_contact_sales_whatsapp',
                          ),
                          style: theme.textTheme.bodyMedium?.copyWith(
                            height: 1.5,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.lg),
                        Text(
                          AppLocalization.get(
                            context,
                            'payment_whatsapp_label',
                          ),
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.xs),
                        SelectableText(
                          whatsapp,
                          textDirection: TextDirection.ltr,
                          style: theme.textTheme.headlineSmall?.copyWith(
                            fontWeight: FontWeight.bold,
                            letterSpacing: 0.5,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.md),
                        SizedBox(
                          width: double.infinity,
                          child: FilledButton.icon(
                            onPressed: () async {
                              await Clipboard.setData(
                                ClipboardData(text: whatsapp),
                              );
                              if (!context.mounted) return;
                              AppFeedback.success(
                                context,
                                AppLocalization.get(
                                  context,
                                  'whatsapp_number_copied',
                                ),
                              );
                            },
                            icon: const Icon(Icons.copy_outlined, size: 20),
                            label: Text(
                              AppLocalization.get(
                                context,
                                'copy_whatsapp_number',
                              ),
                            ),
                            style: FilledButton.styleFrom(
                              padding: const EdgeInsets.symmetric(
                                vertical: AppSpacing.md,
                              ),
                            ),
                          ),
                        ),
                        PaymentAccounts(contact: contact),
                        const SizedBox(height: AppSpacing.md),
                        Text(
                          AppLocalization.get(
                            context,
                            'payment_follow_up_note',
                          ),
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                            height: 1.45,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (_confirmer != null) ...[
                    const SizedBox(height: AppSpacing.lg),
                    PaymentCodeCard(
                      confirmCode: _confirmer!,
                      lockedUntil: billing.codeLockedUntil,
                    ),
                  ],
                  if (_hasInvoices) ...[
                    const SizedBox(height: AppSpacing.lg),
                    OutlinedButton.icon(
                      key: const Key('paymentInvoicesButton'),
                      onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) => DriverInvoicesScreen(
                            token: token,
                            loadInvoices: loadInvoices,
                            loadInvoice: loadInvoice,
                          ),
                        ),
                      ),
                      icon: const Icon(Icons.receipt_long_outlined, size: 20),
                      label: Text(AppLocalization.get(context, 'my_invoices')),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(
                          AppSizes.minTouchTarget,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _BillingNoticeCard extends StatelessWidget {
  final CommissionBilling billing;
  final double dueAmount;

  const _BillingNoticeCard({required this.billing, required this.dueAmount});

  @override
  Widget build(BuildContext context) {
    final notice = commissionBillingNotice(context, billing, dueAmount);
    if (notice == null) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final tone = appToneStyle(
      context,
      billing.isFrozen ? AppTone.danger : AppTone.warning,
    );
    return Container(
      key: const Key('paymentBillingNotice'),
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.lg),
        border: Border.all(color: tone.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            notice.title,
            style: theme.textTheme.titleMedium?.copyWith(
              color: tone.foreground,
              fontWeight: FontWeight.bold,
            ),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            notice.message,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: tone.foreground,
              height: 1.45,
            ),
          ),
        ],
      ),
    );
  }
}

/// The "confirm payment" box: 8 digits, one primary action, inline errors.
class PaymentCodeCard extends StatefulWidget {
  final PaymentCodeConfirmer confirmCode;

  /// The box is locked until then after too many wrong codes.
  final DateTime? lockedUntil;

  const PaymentCodeCard({
    super.key,
    required this.confirmCode,
    this.lockedUntil,
  });

  @override
  State<PaymentCodeCard> createState() => _PaymentCodeCardState();
}

class _PaymentCodeCardState extends State<PaymentCodeCard> {
  static const int codeLength = 8;
  static final RegExp _codePattern = RegExp(r'^\d{8}$');

  final TextEditingController _controller = TextEditingController();
  bool _sending = false;
  bool _locked = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final locked = widget.lockedUntil;
    _locked = locked != null && locked.isAfter(DateTime.now());
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  String _errorText(BuildContext context, PaymentCodeResult result) {
    switch (result.errorCode) {
      case 'CODE_FORMAT':
        return AppLocalization.get(context, 'payment_code_format_error');
      case 'CODE_INVALID':
        final invalid = AppLocalization.get(context, 'payment_code_invalid');
        final left = result.attemptsLeft;
        if (left == null) return invalid;
        final attempts = AppLocalization.get(
          context,
          'payment_code_attempts_left',
        ).replaceAll('{count}', '$left');
        return '$invalid $attempts';
      case 'CODE_EXPIRED':
        return AppLocalization.get(context, 'payment_code_expired');
      case 'CODE_USED':
        return AppLocalization.get(context, 'payment_code_used');
      case 'CODE_LOCKED':
      case 'RATE_LIMITED':
        return AppLocalization.get(context, 'payment_code_locked');
      case 'NETWORK':
        return AppLocalization.get(context, 'payment_code_network');
      default:
        return result.message ??
            AppLocalization.get(context, 'payment_code_network');
    }
  }

  Future<void> _submit() async {
    if (_sending) return;
    final code = _controller.text.trim();
    if (!_codePattern.hasMatch(code)) {
      setState(() {
        _error = AppLocalization.get(context, 'payment_code_format_error');
      });
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _sending = true;
      _error = null;
    });
    final result = await widget.confirmCode(code);
    if (!mounted) return;
    if (result.success) {
      AppFeedback.success(context, paymentConfirmedText(context, result));
      Navigator.of(context).pop(true);
      return;
    }
    setState(() {
      _sending = false;
      _locked =
          result.errorCode == 'CODE_LOCKED' ||
          result.errorCode == 'RATE_LIMITED';
      _error = _errorText(context, result);
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final accentTone = appToneStyle(context, AppTone.accent);
    final error =
        _error ??
        (_locked ? AppLocalization.get(context, 'payment_code_locked') : null);

    return Container(
      key: const Key('paymentCodeCard'),
      padding: const EdgeInsets.all(AppSpacing.lg),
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
              Icon(Icons.verified_outlined, color: accentTone.foreground),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  AppLocalization.get(context, 'payment_code_section_title'),
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(
            AppLocalization.get(context, 'payment_code_instructions'),
            style: theme.textTheme.bodyMedium?.copyWith(height: 1.5),
          ),
          const SizedBox(height: AppSpacing.md),
          TextField(
            key: const Key('paymentCodeField'),
            controller: _controller,
            enabled: !_sending,
            keyboardType: TextInputType.number,
            textInputAction: TextInputAction.done,
            textDirection: TextDirection.ltr,
            textAlign: TextAlign.center,
            autofillHints: const [AutofillHints.oneTimeCode],
            maxLength: codeLength,
            inputFormatters: [
              FilteringTextInputFormatter.digitsOnly,
              LengthLimitingTextInputFormatter(codeLength),
            ],
            style: theme.textTheme.headlineSmall?.copyWith(
              letterSpacing: 6,
              fontWeight: FontWeight.bold,
            ),
            decoration: InputDecoration(
              labelText: AppLocalization.get(context, 'payment_code_label'),
              hintText: AppLocalization.get(context, 'payment_code_hint'),
              errorText: error,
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
            key: const Key('paymentCodeSubmit'),
            onPressed: _sending ? null : _submit,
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
            style: FilledButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: AppSpacing.md),
            ),
          ),
        ],
      ),
    );
  }
}

/// What the driver is told once a payment code is accepted. A partial
/// payment says how much was paid, what is left and by when, as the
/// notification the server sends does.
String paymentConfirmedText(BuildContext context, PaymentCodeResult result) {
  if (!result.partial) {
    final paid = AppLocalization.get(
      context,
      result.unfrozen
          ? 'payment_code_success_unfrozen'
          : 'payment_code_success',
    );
    // Paid in whole shekels: the agorot wait (the owner, 2026-12-23).
    if (result.remaining <= 0) return paid;
    final rest = AppLocalization.get(
      context,
      'pay_rest_next_time',
    ).replaceAll('{rest}', moneyNumber(result.remaining));
    return '$paid $rest';
  }
  final paid = AppLocalization.get(
    context,
    result.unfrozen
        ? 'payment_code_success_partial_unfrozen'
        : 'payment_code_success_partial',
  ).replaceAll('{amount}', moneyText(result.amount));
  final payBy = result.payBy;
  final rest =
      AppLocalization.get(
            context,
            payBy == null
                ? 'payment_code_remaining'
                : 'payment_code_remaining_by',
          )
          .replaceAll('{amount}', moneyText(result.remaining))
          .replaceAll(
            '{date}',
            payBy == null ? '' : formatDisplayDateTime(payBy.toLocal()),
          );
  return '$paid $rest';
}

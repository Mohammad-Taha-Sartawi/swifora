import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/localization_service.dart';
import '../services/money_settings_service.dart';
import '../services/theme_service.dart';
import 'ui/app_feedback.dart';

typedef PaymentContactLoader = Future<PaymentContact?> Function();

/// Builds [builder] with how to pay the platform as the owner set it; with
/// nothing set until the server answers, and when it does not.
class PaymentContactBuilder extends StatefulWidget {
  final String? token;

  /// Replaces the server call (tests).
  final PaymentContactLoader? load;
  final Widget Function(BuildContext context, PaymentContact contact) builder;

  const PaymentContactBuilder({
    super.key,
    required this.token,
    required this.builder,
    this.load,
  });

  @override
  State<PaymentContactBuilder> createState() => _PaymentContactBuilderState();
}

class _PaymentContactBuilderState extends State<PaymentContactBuilder> {
  PaymentContact _contact = const PaymentContact();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final token = widget.token ?? '';
    if (widget.load == null && token.isEmpty) return;
    final contact = await (widget.load?.call() ??
        MoneySettingsService().paymentContact(token));
    if (mounted && contact != null) setState(() => _contact = contact);
  }

  @override
  Widget build(BuildContext context) => widget.builder(context, _contact);
}

/// The bank account and the wallet to send the money to, each number with its
/// copy button; nothing when the owner set neither.
class PaymentAccounts extends StatelessWidget {
  final PaymentContact contact;

  const PaymentAccounts({super.key, required this.contact});

  @override
  Widget build(BuildContext context) {
    if (!contact.hasBank && !contact.hasWallet) return const SizedBox.shrink();
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (contact.hasBank)
          _PaymentAccount(
            key: const Key('paymentBank'),
            icon: Icons.account_balance_outlined,
            title: contact.bankName,
            holder: AppLocalization.get(
              context,
              'pay_bank_holder',
            ).replaceAll('{name}', contact.bankHolder),
            label: AppLocalization.get(context, 'pay_bank_account'),
            number: contact.bankAccount,
          ),
        if (contact.hasWallet)
          _PaymentAccount(
            key: const Key('paymentWallet'),
            icon: Icons.account_balance_wallet_outlined,
            title: contact.walletName,
            label: AppLocalization.get(context, 'pay_wallet_number'),
            number: contact.walletNumber,
          ),
        const SizedBox(height: AppSpacing.md),
        Text(
          AppLocalization.get(context, 'pay_send_receipt'),
          style: theme.textTheme.bodySmall?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
            height: 1.45,
          ),
        ),
      ],
    );
  }
}

class _PaymentAccount extends StatelessWidget {
  final IconData icon;
  final String title;
  final String holder;
  final String label;
  final String number;

  const _PaymentAccount({
    super.key,
    required this.icon,
    required this.title,
    required this.label,
    required this.number,
    this.holder = '',
  });

  Future<void> _copy(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: number));
    if (!context.mounted) return;
    AppFeedback.success(context, AppLocalization.get(context, 'pay_copied'));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: AppSpacing.md),
      child: Row(
        children: [
          Icon(icon, color: theme.colorScheme.onSurfaceVariant),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.bold,
                  ),
                ),
                if (holder.isNotEmpty) Text(holder, style: muted),
                Text(label, style: muted),
                SelectableText(
                  number,
                  textDirection: TextDirection.ltr,
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: AppLocalization.get(context, 'pay_copy_number'),
            icon: const Icon(Icons.copy_rounded),
            onPressed: () => _copy(context),
          ),
        ],
      ),
    );
  }
}

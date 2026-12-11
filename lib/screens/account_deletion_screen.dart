import 'package:flutter/material.dart';

import '../services/account_deletion_service.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';

/// "Delete account": the customer or driver says why and asks the admins to
/// delete the account. A driver's request is checked for platform commission
/// still owed, a customer's waits for unfinished orders; until an admin
/// approves it, the request can be withdrawn here.
class AccountDeletionScreen extends StatefulWidget {
  const AccountDeletionScreen({
    super.key,
    required this.token,
    required this.role,
    this.service,
  });

  final String token;

  /// 'customer' or 'provider'.
  final String role;
  final AccountDeletionService? service;

  @override
  State<AccountDeletionScreen> createState() => _AccountDeletionScreenState();
}

class _AccountDeletionScreenState extends State<AccountDeletionScreen> {
  late final AccountDeletionService _service =
      widget.service ?? AccountDeletionService();

  bool _loading = true;
  bool _loadFailed = false;
  bool _busy = false;
  AccountDeletionRequest? _request;

  /// The team declined the last request: why (shown above the form).
  AccountDeletionDecline? _declined;

  /// The reason picked, and the user's own words about it.
  String? _reason;
  final TextEditingController _reasonText = TextEditingController();
  String? _reasonError;

  bool get _isDriver => widget.role == 'provider';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _reasonText.dispose();
    super.dispose();
  }

  /// The message to show under the reasons, or null when they are complete.
  String? _reasonProblem() {
    if (_reason == null) return 'delete_reason_pick_first';
    if (_reason == AccountDeletionReasons.other &&
        _reasonText.text.trim().isEmpty) {
      return 'delete_reason_write_first';
    }
    return null;
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadFailed = false;
    });
    try {
      final request = await _service.status(widget.token);
      if (!mounted) return;
      setState(() {
        _request = request;
        _declined = _service.lastDecline;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _loadFailed = true;
      });
    }
  }

  Future<void> _send() async {
    final problem = _reasonProblem();
    if (problem != null) {
      setState(() => _reasonError = AppLocalization.get(context, problem));
      return;
    }
    final confirmed = await showAppConfirmDialog(
      context,
      title: AppLocalization.get(context, 'delete_account_confirm_title'),
      message: AppLocalization.get(context, 'delete_account_confirm'),
      confirmLabel: AppLocalization.get(context, 'delete_account_send'),
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    await _run(() async {
      final request = await _service.send(
        widget.token,
        reason: _reason!,
        reasonText: _reasonText.text,
      );
      if (!mounted) return;
      setState(() => _request = request);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'delete_account_sent'),
      );
    });
  }

  Future<void> _withdraw() async {
    await _run(() async {
      await _service.withdraw(widget.token);
      if (!mounted) return;
      setState(() => _request = null);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'delete_account_withdrawn'),
      );
    });
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await action();
    } on AccountDeletionException catch (e) {
      if (!mounted) return;
      AppFeedback.error(
        context,
        e.message.isNotEmpty
            ? e.message
            : AppLocalization.get(context, 'something_went_wrong'),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'delete_account')),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: _loading
            ? const AppLoadingState()
            : _loadFailed
            ? AppErrorState(
                message: AppLocalization.get(context, 'something_went_wrong'),
                onRetry: _load,
              )
            : Align(
                alignment: Alignment.topCenter,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    maxWidth: Responsive.maxReadableContentWidth,
                  ),
                  child: SingleChildScrollView(
                    padding: Responsive.pageInsets(context),
                    child: _request == null
                        ? _buildRequestForm(context)
                        : _buildPending(context, _request!),
                  ),
                ),
              ),
      ),
    );
  }

  /// The team declined the last request (audit 2026-12-10): why, and that
  /// a new one can be sent once it is settled.
  Widget _buildDeclined(BuildContext context, AccountDeletionDecline declined) {
    final tone = appToneStyle(context, AppTone.warning);
    return Container(
      key: const Key('deletionDeclined'),
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadiusDirectional.circular(AppRadius.sm),
        border: Border.all(color: tone.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.info_outline, color: tone.foreground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              AppLocalization.get(
                context,
                'delete_account_declined',
              ).replaceFirst('%s', declined.reason),
              style: TextStyle(color: tone.foreground),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRequestForm(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_declined != null) ...[
          _buildDeclined(context, _declined!),
          const SizedBox(height: AppSpacing.lg),
        ],
        Icon(Icons.person_remove_outlined, size: 56, color: scheme.error),
        const SizedBox(height: AppSpacing.lg),
        Text(
          AppLocalization.get(context, 'delete_account_title'),
          style: theme.textTheme.titleLarge?.copyWith(
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        Text(
          AppLocalization.get(
            context,
            _isDriver
                ? 'delete_account_explain_driver'
                : 'delete_account_explain_customer',
          ),
          style: theme.textTheme.bodyLarge,
        ),
        const SizedBox(height: AppSpacing.sm),
        Text(
          AppLocalization.get(context, 'delete_account_explain_withdraw'),
          style: theme.textTheme.bodyMedium?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: AppSpacing.xl),
        _buildReasons(context),
        const SizedBox(height: AppSpacing.xl),
        SizedBox(
          height: AppSizes.buttonHeight,
          child: ElevatedButton.icon(
            key: const Key('deleteAccountSend'),
            onPressed: _busy ? null : _send,
            style: ElevatedButton.styleFrom(
              backgroundColor: scheme.error,
              foregroundColor: scheme.onError,
            ),
            icon: _busy
                ? const SizedBox.shrink()
                : const Icon(Icons.delete_outline),
            label: _busy
                ? const AppButtonLoadingIndicator()
                : Text(AppLocalization.get(context, 'delete_account_send')),
          ),
        ),
      ],
    );
  }

  /// "Why?": one reason from the list, and a few words (needed for "سبب آخر").
  Widget _buildReasons(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final other = _reason == AccountDeletionReasons.other;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          header: true,
          child: Text(
            AppLocalization.get(context, 'delete_reason_title'),
            style: theme.textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.xs),
        Text(
          AppLocalization.get(context, 'delete_reason_hint'),
          style: theme.textTheme.bodyMedium?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        Wrap(
          spacing: AppSpacing.sm,
          runSpacing: AppSpacing.sm,
          children: [
            for (final reason in AccountDeletionReasons.forRole(widget.role))
              ChoiceChip(
                key: Key('deleteReason:$reason'),
                label: Text(
                  AppLocalization.get(
                    context,
                    AccountDeletionReasons.labelKey(reason, widget.role),
                  ),
                ),
                selected: _reason == reason,
                onSelected: _busy
                    ? null
                    : (_) => setState(() {
                        _reason = reason;
                        _reasonError = null;
                      }),
              ),
          ],
        ),
        const SizedBox(height: AppSpacing.md),
        TextField(
          key: const Key('deleteReasonText'),
          controller: _reasonText,
          enabled: !_busy,
          minLines: 2,
          maxLines: 4,
          maxLength: AccountDeletionReasons.maxTextLength,
          textInputAction: TextInputAction.newline,
          onChanged: (_) {
            if (_reasonError != null) setState(() => _reasonError = null);
          },
          decoration: InputDecoration(
            labelText: AppLocalization.get(
              context,
              other
                  ? 'delete_reason_text_label_required'
                  : 'delete_reason_text_label',
            ),
            alignLabelWithHint: true,
          ),
        ),
        if (_reasonError != null)
          Padding(
            padding: const EdgeInsets.only(top: AppSpacing.xs),
            child: Semantics(
              liveRegion: true,
              child: Text(
                _reasonError!,
                key: const Key('deleteReasonError'),
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: scheme.error,
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildPending(BuildContext context, AccountDeletionRequest request) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.warning);
    final sentAt = request.requestedAt;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(AppSpacing.lg),
          decoration: BoxDecoration(
            color: tone.background,
            border: Border.all(color: tone.border),
            borderRadius: BorderRadius.circular(AppRadius.lg),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.hourglass_top_rounded, color: tone.foreground),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      AppLocalization.get(context, 'delete_account_pending'),
                      key: const Key('deleteAccountPending'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: tone.foreground,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (sentAt != null) ...[
                      const SizedBox(height: AppSpacing.xs),
                      Text(
                        AppLocalization.get(
                          context,
                          'delete_account_sent_on',
                        ).replaceFirst('%s', formatDisplayDateTime(sentAt)),
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: tone.foreground,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        Text(
          AppLocalization.get(
            context,
            _isDriver
                ? 'delete_account_explain_driver'
                : 'delete_account_explain_customer',
          ),
          style: theme.textTheme.bodyLarge,
        ),
        const SizedBox(height: AppSpacing.xl),
        SizedBox(
          height: AppSizes.buttonHeight,
          child: OutlinedButton.icon(
            key: const Key('deleteAccountWithdraw'),
            onPressed: _busy ? null : _withdraw,
            icon: _busy ? const SizedBox.shrink() : const Icon(Icons.undo),
            label: _busy
                ? const AppButtonLoadingIndicator()
                : Text(AppLocalization.get(context, 'delete_account_withdraw')),
          ),
        ),
      ],
    );
  }
}

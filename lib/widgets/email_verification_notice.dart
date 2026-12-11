import 'dart:async';

import 'package:flutter/material.dart';

import '../models/user_model.dart';
import '../services/email_verification_service.dart';
import '../services/localization_service.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import 'brand/swifora_brand.dart';
import 'ui/app_feedback.dart';
import 'ui/app_tone.dart';

/// "Confirm your email" on the customer's, driver's and store's home while
/// the account has not opened the link sent at sign-up (the owner,
/// 2026-12-11: until then the account only browses). It offers a new email
/// (once a minute) and goes away by itself once the link is opened: on the
/// live account_changed event, when the app comes back to the front (the
/// user was in their email app), or on "I confirmed".
class EmailVerificationNotice extends StatefulWidget {
  final UserModel user;
  final String token;
  final EmailVerificationService? service;

  const EmailVerificationNotice({
    super.key,
    required this.user,
    required this.token,
    this.service,
  });

  @override
  State<EmailVerificationNotice> createState() =>
      _EmailVerificationNoticeState();
}

class _EmailVerificationNoticeState extends State<EmailVerificationNotice>
    with WidgetsBindingObserver {
  late final EmailVerificationService _service =
      widget.service ?? EmailVerificationService();
  late bool _pending = widget.user.emailVerificationPending;
  bool _sending = false;
  bool _checking = false;
  int _wait = 0;
  Timer? _timer;
  StreamSubscription<void>? _accountSub;

  @override
  void initState() {
    super.initState();
    if (!_pending) return;
    WidgetsBinding.instance.addObserver(this);
    _accountSub = SocketService.instance.onAccountChanged.listen(
      (_) => _check(),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _check();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _accountSub?.cancel();
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _check({bool tellUser = false}) async {
    if (!_pending || _checking) return;
    setState(() => _checking = true);
    final still = await _service.stillPending(widget.token);
    if (!mounted) return;
    setState(() {
      _checking = false;
      if (still == false) _pending = false;
    });
    if (still == false) {
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'email_verify_done'),
      );
    } else if (tellUser) {
      AppFeedback.info(
        context,
        AppLocalization.get(context, 'email_verify_not_yet'),
      );
    }
  }

  void _startWait(int seconds) {
    _timer?.cancel();
    setState(() => _wait = seconds);
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return timer.cancel();
      setState(() => _wait = _wait > 0 ? _wait - 1 : 0);
      if (_wait == 0) timer.cancel();
    });
  }

  Future<void> _resend() async {
    if (_sending || _wait > 0) return;
    setState(() => _sending = true);
    final result = await _service.resend(widget.token);
    if (!mounted) return;
    setState(() => _sending = false);
    if (result.alreadyVerified) {
      setState(() => _pending = false);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'email_verify_done'),
      );
      return;
    }
    if (result.sent) {
      _startWait(60);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'email_verify_sent'),
      );
      return;
    }
    if (result.retryAfterSeconds > 0 && result.retryAfterSeconds <= 3600) {
      _startWait(result.retryAfterSeconds);
    }
    AppFeedback.error(context, result.error);
  }

  @override
  Widget build(BuildContext context) {
    if (!_pending) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.warning);
    final resendLabel = _wait > 0
        ? AppLocalization.get(
            context,
            'email_verify_resend_wait',
          ).replaceAll('{seconds}', '$_wait')
        : AppLocalization.get(context, 'email_verify_resend');
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: AppSpacing.md),
      child: SwiforaCard(
        key: const Key('emailVerificationNotice'),
        color: tone.background,
        borderColor: tone.border,
        padding: const EdgeInsetsDirectional.all(AppSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.mark_email_unread_outlined, color: tone.foreground),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        AppLocalization.get(context, 'email_verify_title'),
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w800,
                          color: tone.foreground,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.xxs),
                      Text(
                        AppLocalization.get(
                          context,
                          'email_verify_body',
                        ).replaceAll('{email}', widget.user.email),
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: tone.foreground,
                          height: 1.5,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            Wrap(
              spacing: AppSpacing.sm,
              runSpacing: AppSpacing.xs,
              alignment: WrapAlignment.end,
              children: [
                TextButton(
                  key: const Key('emailVerificationCheck'),
                  onPressed: _checking ? null : () => _check(tellUser: true),
                  child: Text(
                    AppLocalization.get(context, 'email_verify_check'),
                  ),
                ),
                FilledButton.tonal(
                  key: const Key('emailVerificationResend'),
                  onPressed: _sending || _wait > 0 ? null : _resend,
                  child: Text(resendLabel),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

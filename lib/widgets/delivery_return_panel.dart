import 'dart:async';

import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'ui/app_tone.dart';

/// A report after the pick-up, on the driver's active order (the owner,
/// 2026-12-13; services/storeReturns.js on the server): the driver waits
/// for a customer who does not answer, then takes a store order's goods
/// back with «استرجاع» and types the store's return code. On other orders
/// the team follows it. [issue] is the order's `deliveryIssue`.
class DeliveryReturnPanel extends StatefulWidget {
  final String orderId;
  final Map issue;
  final bool busy;
  final VoidCallback onStartReturn;
  final VoidCallback onEnterCode;

  const DeliveryReturnPanel({
    super.key,
    required this.orderId,
    required this.issue,
    required this.busy,
    required this.onStartReturn,
    required this.onEnterCode,
  });

  @override
  State<DeliveryReturnPanel> createState() => _DeliveryReturnPanelState();
}

class _DeliveryReturnPanelState extends State<DeliveryReturnPanel> {
  Timer? _timer;

  /// How far the server's clock is ahead of this phone's, read when the
  /// report arrives: the wait is the server's, and a phone whose clock is
  /// off would end it early (a refused «استرجاع») or late.
  Duration _serverAhead = Duration.zero;

  DateTime? get _waitUntil {
    final value = widget.issue['waitUntil'];
    return value is String ? DateTime.tryParse(value) : null;
  }

  DateTime get _now => DateTime.now().add(_serverAhead);

  bool get _waiting => _waitUntil?.isAfter(_now) ?? false;

  void _readServerClock() {
    final value = widget.issue['serverNow'];
    final server = value is String ? DateTime.tryParse(value) : null;
    if (server != null) _serverAhead = server.difference(DateTime.now());
  }

  @override
  void initState() {
    super.initState();
    _readServerClock();
    _startTimer();
  }

  @override
  void didUpdateWidget(DeliveryReturnPanel old) {
    super.didUpdateWidget(old);
    if (widget.issue['serverNow'] != old.issue['serverNow']) {
      _readServerClock();
    }
    if (_timer == null) _startTimer();
  }

  void _startTimer() {
    if (!_waiting) return;
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {});
      if (!_waiting) {
        _timer?.cancel();
        _timer = null;
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final id = widget.orderId;
    final storeReturn = widget.issue['storeReturn'] == true;
    final started = widget.issue['returnStarted'] == true;

    if (_waiting) {
      final left = _waitUntil!.difference(_now);
      final minutes = left.inMinutes;
      final seconds = (left.inSeconds % 60).toString().padLeft(2, '0');
      return _Box(
        key: Key('returnWait:$id'),
        tone: AppTone.warning,
        icon: Icons.timer_outlined,
        title: '${t('return_wait_title')} $minutes:$seconds',
        body: t('return_wait_body'),
      );
    }
    if (!storeReturn) {
      return _Box(
        key: Key('returnTeam:$id'),
        tone: AppTone.info,
        icon: Icons.support_agent_outlined,
        title: t('return_team_title'),
        body: t('return_team_body'),
      );
    }
    if (!started) {
      return _Box(
        key: Key('returnReady:$id'),
        tone: AppTone.warning,
        icon: Icons.u_turn_left,
        title: t('return_ready_title'),
        body: t('return_ready_body'),
        action: ElevatedButton.icon(
          key: Key('returnStart:$id'),
          onPressed: widget.busy ? null : widget.onStartReturn,
          icon: const Icon(Icons.u_turn_left),
          label: Text(t('return_start_button')),
        ),
      );
    }
    return _Box(
      key: Key('returnStarted:$id'),
      tone: AppTone.info,
      icon: Icons.storefront_outlined,
      title: t('return_started_title'),
      body: t('return_started_body'),
      action: ElevatedButton.icon(
        key: Key('returnCode:$id'),
        onPressed: widget.busy ? null : widget.onEnterCode,
        icon: const Icon(Icons.key_outlined),
        label: Text(t('return_code_button')),
      ),
    );
  }
}

class _Box extends StatelessWidget {
  final AppTone tone;
  final IconData icon;
  final String title;
  final String body;
  final Widget? action;

  const _Box({
    super.key,
    required this.tone,
    required this.icon,
    required this.title,
    required this.body,
    this.action,
  });

  @override
  Widget build(BuildContext context) {
    final style = appToneStyle(context, tone);
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Container(
        width: double.infinity,
        padding: const EdgeInsetsDirectional.all(AppSpacing.md),
        decoration: BoxDecoration(
          color: style.background,
          border: Border.all(color: style.border),
          borderRadius: BorderRadiusDirectional.circular(AppRadius.sm),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(icon, size: 20, color: style.foreground),
                const SizedBox(width: AppSpacing.xs),
                Expanded(
                  child: Text(
                    title,
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: style.foreground,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.xxs),
            Text(body, style: theme.textTheme.bodySmall),
            if (action != null) ...[
              const SizedBox(height: AppSpacing.sm),
              SizedBox(height: 48, child: action),
            ],
          ],
        ),
      ),
    );
  }
}

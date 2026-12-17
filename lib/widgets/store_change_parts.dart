import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import 'store_deal_parts.dart';
import 'ui/app_tone.dart';

/// «تغيير بيانات المتجر» in the store's account (the owner, 2026-12-17): a
/// store cannot change its name, section, place or number itself. With no
/// waiting request it shows the button that asks the team (and the team's
/// last answer, if any); with one it shows «طلبك عند الفريق» and what it
/// asked.
class StoreChangeCard extends StatelessWidget {
  /// The latest request, or null when the store never asked (or it could
  /// not be read).
  final StoreChangeRequest? request;

  /// Opens the request sheet.
  final VoidCallback? onAsk;

  /// While the latest request is read.
  final bool loading;

  const StoreChangeCard({
    super.key,
    required this.request,
    required this.onAsk,
    this.loading = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final request = this.request;
    final pending = request?.pending == true;

    if (pending) {
      final tone = appToneStyle(context, AppTone.warning);
      return Card(
        key: const Key('storeChangePending'),
        color: tone.background,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          side: BorderSide(color: tone.border),
        ),
        child: Padding(
          padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.hourglass_top_rounded, color: tone.foreground),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Text(
                      t('store_change_pending_title'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: tone.foreground,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                request!.message,
                key: const Key('storeChangePendingMessage'),
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: tone.foreground,
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                [
                  if (request.createdAt != null)
                    t('store_change_sent_at').replaceAll(
                      '{date}',
                      storeDealDateText(context, request.createdAt!.toLocal()),
                    ),
                  t('store_change_pending_hint'),
                ].join(' · '),
                style: theme.textTheme.bodySmall?.copyWith(
                  color: tone.foreground,
                ),
              ),
            ],
          ),
        ),
      );
    }

    final answer = request == null
        ? null
        : request.rejected
        ? (
            tone: AppTone.danger,
            icon: Icons.info_outline,
            text: t('store_change_rejected')
                .replaceAll('{reason}', request.rejectReason),
          )
        : request.done
        ? (
            tone: AppTone.success,
            icon: Icons.check_circle_outline,
            text: t('store_change_done'),
          )
        : null;

    return Card(
      key: const Key('storeChangeCard'),
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const Icon(Icons.edit_note_rounded),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    t('store_change_title'),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(t('store_change_hint'), style: theme.textTheme.bodySmall),
            if (answer != null) ...[
              const SizedBox(height: AppSpacing.md),
              _AnswerLine(
                key: const Key('storeChangeAnswer'),
                tone: answer.tone,
                icon: answer.icon,
                text: answer.text,
              ),
            ],
            const SizedBox(height: AppSpacing.md),
            FilledButton.icon(
              key: const Key('storeChangeAsk'),
              onPressed: loading ? null : onAsk,
              icon: const Icon(Icons.send_outlined),
              label: Text(t('store_change_button')),
            ),
          ],
        ),
      ),
    );
  }
}

class _AnswerLine extends StatelessWidget {
  final AppTone tone;
  final IconData icon;
  final String text;

  const _AnswerLine({
    super.key,
    required this.tone,
    required this.icon,
    required this.text,
  });

  @override
  Widget build(BuildContext context) {
    final style = appToneStyle(context, tone);
    return Container(
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: style.background,
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: style.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: style.foreground, size: 20),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: Theme.of(context).textTheme.bodyMedium
                  ?.copyWith(color: style.foreground),
            ),
          ),
        ],
      ),
    );
  }
}

/// «اطلب تغيير بيانات المتجر»: what the store wants changed, in its own
/// words; the text to send, or null when closed.
Future<String?> showStoreChangeSheet(BuildContext context) {
  return showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => const StoreChangeSheet(),
  );
}

class StoreChangeSheet extends StatefulWidget {
  const StoreChangeSheet({super.key});

  @override
  State<StoreChangeSheet> createState() => _StoreChangeSheetState();
}

class _StoreChangeSheetState extends State<StoreChangeSheet> {
  final _text = TextEditingController();
  bool _tried = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  String get _message => _text.text.replaceAll(RegExp(r'\s+'), ' ').trim();

  bool get _ok => _message.length >= StoreChangeRequest.minLength;

  void _send() {
    if (!_ok) {
      setState(() => _tried = true);
      return;
    }
    Navigator.pop<String>(context, _message);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    return Padding(
      padding: EdgeInsetsDirectional.only(
        start: AppSpacing.lg,
        end: AppSpacing.lg,
        bottom: MediaQuery.viewInsetsOf(context).bottom + AppSpacing.lg,
      ),
      child: SingleChildScrollView(
        child: Column(
          key: const Key('storeChangeSheet'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(t('store_change_button'), style: theme.textTheme.titleLarge),
            const SizedBox(height: AppSpacing.xxs),
            Text(
              t('store_change_sheet_hint'),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: AppSpacing.lg),
            TextField(
              key: const Key('storeChangeField'),
              controller: _text,
              autofocus: true,
              minLines: 4,
              maxLines: 8,
              maxLength: StoreChangeRequest.maxLength,
              keyboardType: TextInputType.multiline,
              textInputAction: TextInputAction.newline,
              decoration: InputDecoration(
                labelText: t('store_change_field_label'),
                hintText: t('store_change_field_example'),
                alignLabelWithHint: true,
                border: const OutlineInputBorder(),
                errorText: _tried && !_ok
                    ? t(
                        'store_change_too_short',
                      ).replaceAll('{min}', '${StoreChangeRequest.minLength}')
                    : null,
              ),
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: AppSpacing.md),
            FilledButton.icon(
              key: const Key('storeChangeSend'),
              onPressed: _send,
              icon: const Icon(Icons.send_rounded),
              label: Text(t('store_change_send')),
            ),
          ],
        ),
      ),
    );
  }
}

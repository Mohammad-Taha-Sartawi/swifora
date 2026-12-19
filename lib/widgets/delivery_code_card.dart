import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'ui/app_feedback.dart';
import 'ui/app_tone.dart';

/// The customer's delivery code ("رمز الاستلام"), while the driver brings
/// the order: they give it to the driver only once they have the order,
/// which confirms the delivery. Someone else receiving it can be sent the
/// code (copy, or WhatsApp).
class DeliveryCodeCard extends StatelessWidget {
  const DeliveryCodeCard({super.key, required this.code});

  final String code;

  Future<void> _copy(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: code));
    if (!context.mounted) return;
    AppFeedback.success(
      context,
      AppLocalization.get(context, 'delivery_code_copied'),
    );
  }

  Future<void> _share(BuildContext context) async {
    final text = AppLocalization.get(
      context,
      'delivery_code_share_text',
    ).replaceAll('{code}', code);
    final uri = Uri.parse('https://wa.me/?text=${Uri.encodeComponent(text)}');
    var opened = false;
    try {
      opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {}
    if (opened || !context.mounted) return;
    // No WhatsApp: the message is copied to send another way.
    await Clipboard.setData(ClipboardData(text: text));
    if (!context.mounted) return;
    AppFeedback.info(
      context,
      AppLocalization.get(context, 'delivery_code_share_copied'),
    );
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final tone = appToneStyle(context, AppTone.info);
    final theme = Theme.of(context);
    return Container(
      key: const Key('deliveryCodeCard'),
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.sm),
        border: Border.all(color: tone.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.verified_user_outlined, color: tone.solid, size: 20),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  t('delivery_code_title'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: tone.foreground,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Center(
            child: Semantics(
              label: '${t('delivery_code_title')} ${code.split('').join(' ')}',
              excludeSemantics: true,
              child: SelectableText(
                code,
                key: const Key('deliveryCodeValue'),
                textDirection: TextDirection.ltr,
                style: theme.textTheme.headlineMedium?.copyWith(
                  fontWeight: FontWeight.w900,
                  letterSpacing: 12,
                  color: tone.foreground,
                ),
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          Text.rich(
            TextSpan(
              children: [
                TextSpan(text: t('delivery_code_note_start')),
                TextSpan(
                  text: t('delivery_code_note_bold'),
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
                TextSpan(text: t('delivery_code_note_end')),
              ],
            ),
            style: theme.textTheme.bodySmall?.copyWith(
              color: tone.foreground,
              height: 1.5,
            ),
          ),
          const SizedBox(height: AppSpacing.xs),
          Text(
            t('delivery_code_someone_else'),
            style: theme.textTheme.bodySmall?.copyWith(
              color: tone.foreground,
              height: 1.5,
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  key: const Key('deliveryCodeCopy'),
                  onPressed: () => _copy(context),
                  icon: const Icon(Icons.copy_outlined, size: 18),
                  label: Text(t('delivery_code_copy')),
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: OutlinedButton.icon(
                  key: const Key('deliveryCodeShare'),
                  onPressed: () => _share(context),
                  icon: const Icon(Icons.share_outlined, size: 18),
                  label: Text(t('delivery_code_share')),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

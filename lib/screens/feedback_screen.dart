import 'package:flutter/material.dart';

import '../services/feedback_service.dart';
import '../services/localization_service.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_feedback.dart';
import '../services/error_text.dart';

/// "Suggestions and feedback": a customer or driver sends an idea, an
/// improvement or a remark about the app. The admins read it in the
/// dashboard ("الاقتراحات") and are alerted when it arrives.
class FeedbackScreen extends StatefulWidget {
  const FeedbackScreen({super.key, required this.token, this.service});

  final String token;
  final FeedbackService? service;

  @override
  State<FeedbackScreen> createState() => _FeedbackScreenState();
}

class _FeedbackScreenState extends State<FeedbackScreen> {
  late final FeedbackService _service = widget.service ?? FeedbackService();
  final _formKey = GlobalKey<FormState>();
  final _messageController = TextEditingController();
  String _category = 'suggestion';
  bool _sending = false;

  static const _icons = {
    'suggestion': Icons.lightbulb_outline,
    'improvement': Icons.auto_fix_high_outlined,
    'feedback': Icons.chat_bubble_outline,
  };

  @override
  void dispose() {
    _messageController.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_sending || !_formKey.currentState!.validate()) return;
    setState(() => _sending = true);
    try {
      await _service.send(widget.token, _category, _messageController.text);
      if (!mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'feedback_sent'),
      );
      Navigator.pop(context);
    } catch (error) {
      if (!mounted) return;
      setState(() => _sending = false);
      final message = ErrorText.of(error);
      AppFeedback.error(
        context,
        message.startsWith('Failed')
            ? AppLocalization.get(context, 'feedback_failed')
            : message,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'feedback_title')),
      ),
      body: SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: EdgeInsets.symmetric(
            horizontal: Responsive.paddingHorizontal(context),
            vertical: AppSpacing.lg,
          ),
          child: Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  AppLocalization.get(context, 'feedback_intro'),
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                    height: 1.5,
                  ),
                ),
                const SizedBox(height: AppSpacing.lg),
                Text(
                  AppLocalization.get(context, 'feedback_category_label'),
                  style: theme.textTheme.titleSmall,
                ),
                const SizedBox(height: AppSpacing.sm),
                Wrap(
                  spacing: AppSpacing.sm,
                  runSpacing: AppSpacing.sm,
                  children: [
                    for (final category in FeedbackService.categories)
                      ChoiceChip(
                        key: Key('feedbackCategory:$category'),
                        avatar: Icon(_icons[category], size: AppSizes.iconSm),
                        label: Text(
                          AppLocalization.get(
                            context,
                            'feedback_category_$category',
                          ),
                        ),
                        selected: _category == category,
                        onSelected: _sending
                            ? null
                            : (_) => setState(() => _category = category),
                      ),
                  ],
                ),
                const SizedBox(height: AppSpacing.lg),
                TextFormField(
                  key: const Key('feedbackMessageField'),
                  controller: _messageController,
                  enabled: !_sending,
                  minLines: 5,
                  maxLines: 10,
                  maxLength: FeedbackService.maxLength,
                  textInputAction: TextInputAction.newline,
                  decoration: InputDecoration(
                    labelText: AppLocalization.get(
                      context,
                      'feedback_message_label',
                    ),
                    hintText: AppLocalization.get(
                      context,
                      'feedback_message_hint',
                    ),
                    hintMaxLines: 3,
                    alignLabelWithHint: true,
                  ),
                  validator: (value) =>
                      (value ?? '').trim().length < FeedbackService.minLength
                      ? AppLocalization.get(
                          context,
                          'feedback_message_required',
                        )
                      : null,
                ),
                const SizedBox(height: AppSpacing.lg),
                ElevatedButton.icon(
                  key: const Key('feedbackSendButton'),
                  onPressed: _sending ? null : _send,
                  icon: _sending
                      ? const AppButtonLoadingIndicator()
                      : const Icon(Icons.send_rounded),
                  label: Text(AppLocalization.get(context, 'feedback_send')),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

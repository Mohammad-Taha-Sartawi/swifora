// «معك كود مندوب؟» (the owner, 2026-12-25): the optional code in the sign-up
// of drivers and stores, answered as soon as it is whole. It is a field of
// the form, so a wrong code is said as in the app's other forms
// (widgets/missing_fields.dart); an empty one is fine.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/error_text.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/rep_code.dart';
import '../services/theme_service.dart';
import 'ui/app_feedback.dart';

class RepCodeField extends StatefulWidget {
  const RepCodeField({
    super.key,
    required this.draft,
    required this.governorate,
  });

  final RepCodeDraft draft;

  /// The governorate chosen in the form, or null.
  final String? governorate;

  static const _formKey = Key('repCodeFormField');

  /// Its name in the list of what is missing.
  static Map<Key, String> names(BuildContext context) => {
    _formKey: AppLocalization.get(context, 'rep_code_name'),
  };

  /// What is wrong in it, or null.
  static String? problem(BuildContext context, RepCodeDraft draft) =>
      switch (draft.state) {
        RepCodeState.partial => AppLocalization.get(context, 'rep_code_short'),
        RepCodeState.wrong => ErrorText.forResponse(400, {
          'code': draft.problem,
          'governorate': draft.governorate,
        }),
        _ => null,
      };

  @override
  State<RepCodeField> createState() => _RepCodeFieldState();
}

class _RepCodeFieldState extends State<RepCodeField> {
  RepCodeDraft get _draft => widget.draft;

  @override
  void initState() {
    super.initState();
    _tellPlace();
  }

  @override
  void didUpdateWidget(RepCodeField old) {
    super.didUpdateWidget(old);
    if (old.governorate != widget.governorate) _tellPlace();
  }

  /// After the frame: its answer rebuilds this field.
  void _tellPlace() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (mounted) _draft.placeIs(widget.governorate ?? '');
  });

  Future<void> _paste() async {
    String? copied;
    try {
      copied = (await Clipboard.getData(Clipboard.kTextPlain))?.text;
    } catch (_) {
      // Not allowed to read it: said below.
    }
    if (!mounted) return;
    final code = RepCode.of(copied ?? '');
    if (code.length < RepCode.length) {
      AppFeedback.warning(
        context,
        AppLocalization.get(context, 'rep_code_nothing_copied'),
      );
      return;
    }
    FocusScope.of(context).unfocus();
    _draft.write(code);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final edge = OutlineInputBorder(
      borderRadius: BorderRadius.circular(AppRadius.lg),
      borderSide: BorderSide(color: scheme.primary, width: 1.5),
    );
    return Column(
      key: const Key('repCode'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(AppSpacing.md),
          decoration: BoxDecoration(
            color: scheme.primaryContainer.withValues(alpha: 0.45),
            borderRadius: BorderRadius.circular(AppRadius.xl),
            border: Border.all(color: scheme.primary, width: 1.5),
          ),
          child: ListenableBuilder(
            listenable: _draft,
            builder: (context, _) => FormField<String>(
              key: RepCodeField._formKey,
              validator: (_) => RepCodeField.problem(context, _draft),
              builder: (form) => Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ExcludeSemantics(
                    child: Text(
                      t('rep_code_title'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  Semantics(
                    label: t('rep_code_title'),
                    child: TextField(
                      key: const Key('repCodeInput'),
                      controller: _draft.field,
                      inputFormatters: const [RepCodeFormatter()],
                      // Latin letters, without guessed words.
                      keyboardType: TextInputType.visiblePassword,
                      textCapitalization: TextCapitalization.characters,
                      textInputAction: TextInputAction.done,
                      autocorrect: false,
                      enableSuggestions: false,
                      textDirection: TextDirection.ltr,
                      textAlign: TextAlign.center,
                      // Large words on a small phone: whole, in two lines.
                      minLines: 1,
                      maxLines: 2,
                      // The answer under it stays above the keyboard.
                      scrollPadding: const EdgeInsets.fromLTRB(20, 20, 20, 170),
                      style: theme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                      decoration: InputDecoration(
                        hintText: t('rep_code_hint'),
                        hintMaxLines: 2,
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: AppSpacing.sm,
                          vertical: AppSpacing.lg,
                        ),
                        enabledBorder: edge,
                      ),
                    ),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  OutlinedButton.icon(
                    key: const Key('repCodePaste'),
                    onPressed: _paste,
                    style: OutlinedButton.styleFrom(
                      backgroundColor: scheme.surfaceContainerLowest,
                    ),
                    icon: const Icon(Icons.content_paste_rounded),
                    label: Text(t('rep_code_paste')),
                  ),
                  _answer(context, form.hasError),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        Text(
          t('rep_code_none'),
          style: theme.textTheme.bodyMedium?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
      ],
    );
  }

  /// What is known of the code, under it; [tried]: the step was checked.
  Widget _answer(BuildContext context, bool tried) {
    final scheme = Theme.of(context).colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final quiet = scheme.onSurfaceVariant;
    const clear = ('rep_code_clear', Icons.backspace_outlined);
    const again = ('retry', Icons.refresh_rounded);
    final (
      IconData? icon,
      Color color,
      String text,
      action,
    ) = switch (_draft.state) {
      RepCodeState.empty => (null, quiet, '', null),
      RepCodeState.partial when !tried => (null, quiet, '', null),
      RepCodeState.partial || RepCodeState.wrong => (
        Icons.error_outline_rounded,
        scheme.error,
        RepCodeField.problem(context, _draft)!,
        clear,
      ),
      RepCodeState.needsPlace => (
        Icons.map_outlined,
        quiet,
        t('rep_code_needs_place'),
        null,
      ),
      RepCodeState.checking => (null, quiet, t('rep_code_checking'), null),
      RepCodeState.right => (
        Icons.check_circle_rounded,
        AppSemanticColors.of(context).success,
        t('rep_code_right').replaceFirst(
          '%s',
          AppLocalization.isArabic(context)
              ? _draft.governorate
              : LocationCatalog.englishName(_draft.governorate),
        ),
        null,
      ),
      RepCodeState.unknown => (
        Icons.cloud_off_outlined,
        quiet,
        t('rep_code_unknown'),
        again,
      ),
      RepCodeState.unsupported => (
        Icons.info_outline_rounded,
        quiet,
        t('rep_code_off'),
        null,
      ),
    };
    if (text.isEmpty) return const SizedBox.shrink();
    return Column(
      key: Key('repCodeAnswer:${_draft.state.name}'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: AppSpacing.md),
        Semantics(
          liveRegion: true,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (icon == null)
                const SizedBox.square(
                  dimension: 20,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              else
                Icon(icon, size: AppSizes.iconMd, color: color),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  text,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: color,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ],
          ),
        ),
        if (action case (final label, final actionIcon))
          TextButton.icon(
            key: const Key('repCodeAction'),
            onPressed: action == clear ? _draft.clear : _draft.askAgain,
            icon: Icon(actionIcon, size: AppSizes.iconSm),
            label: Text(t(label)),
          ),
      ],
    );
  }
}

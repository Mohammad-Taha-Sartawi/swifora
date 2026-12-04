import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import '../services/user_service.dart';
import 'ui/app_feedback.dart';

/// "طلباتك المتكررة" under the order description: texts the customer saved
/// (bread, a gas cylinder, the way to work...). A tap adds one to the
/// description; the button saves what is written there. Kept on the
/// account (`/users/frequent-items`), so they follow the customer to
/// another phone. If the list cannot be loaded the section stays hidden:
/// the order can be written as before.
class FrequentItemsSection extends StatefulWidget {
  const FrequentItemsSection({
    super.key,
    required this.token,
    required this.description,
    this.service,
    this.descriptionMaxLength = 2000,
  });

  final String token;

  /// The order description field.
  final TextEditingController description;

  final UserService? service;

  /// The description field's own limit: an item is not added past it.
  final int descriptionMaxLength;

  @override
  State<FrequentItemsSection> createState() => _FrequentItemsSectionState();
}

class _FrequentItemsSectionState extends State<FrequentItemsSection> {
  late final UserService _service = widget.service ?? UserService();

  /// Null while loading, or when the list could not be loaded.
  List<String>? _items;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    widget.description.addListener(_onDescriptionChanged);
    _load();
  }

  @override
  void dispose() {
    widget.description.removeListener(_onDescriptionChanged);
    super.dispose();
  }

  void _onDescriptionChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    try {
      final items = await _service.getFrequentItems(widget.token);
      if (mounted) setState(() => _items = items);
    } catch (_) {
      // Hidden: writing the order does not depend on it.
    }
  }

  String get _text => widget.description.text.trim();

  bool get _canSave =>
      !_busy && _text.isNotEmpty && !(_items ?? const []).contains(_text);

  Future<void> _save() async {
    final text = _text;
    if (text.length > FrequentItems.maxLength) {
      AppFeedback.warning(
        context,
        AppLocalization.get(
          context,
          'frequent_items_too_long',
        ).replaceAll('%d', '${FrequentItems.maxLength}'),
      );
      return;
    }
    await _change(
      () => _service.addFrequentItem(widget.token, text),
      saved: true,
    );
  }

  Future<void> _remove(String item) =>
      _change(() => _service.removeFrequentItem(widget.token, item));

  Future<void> _change(
    Future<List<String>> Function() call, {
    bool saved = false,
  }) async {
    setState(() => _busy = true);
    try {
      final items = await call();
      if (!mounted) return;
      setState(() => _items = items);
      if (saved) {
        AppFeedback.success(
          context,
          AppLocalization.get(context, 'frequent_items_saved'),
        );
      }
    } on FrequentItemsException catch (e) {
      if (!mounted) return;
      AppFeedback.error(context, switch (e.code) {
        'TOO_MANY_ITEMS' => AppLocalization.get(
          context,
          'frequent_items_full',
        ).replaceAll('%d', '${FrequentItems.maxCount}'),
        'INVALID_ITEM' => AppLocalization.get(
          context,
          'frequent_items_too_long',
        ).replaceAll('%d', '${FrequentItems.maxLength}'),
        _ => AppLocalization.get(context, 'frequent_items_failed'),
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Adds [item] to the description, on its own line.
  void _use(String item) {
    final current = widget.description.text;
    final separator = current.trim().isEmpty
        ? ''
        : (current.endsWith('\n') ? '' : '\n');
    final next = current.trim().isEmpty ? item : '$current$separator$item';
    if (next.length > widget.descriptionMaxLength) {
      AppFeedback.warning(
        context,
        AppLocalization.get(context, 'frequent_items_description_full'),
      );
      return;
    }
    widget.description.value = TextEditingValue(
      text: next,
      selection: TextSelection.collapsed(offset: next.length),
    );
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    if (items == null) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    // Newest first.
    final shown = items.reversed.toList();

    return Padding(
      key: const Key('frequentItemsSection'),
      padding: const EdgeInsetsDirectional.only(top: AppSpacing.xs),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                Icons.history_rounded,
                size: AppSizes.iconSm,
                color: scheme.primary,
              ),
              const SizedBox(width: AppSpacing.xs),
              Expanded(
                child: Text(
                  AppLocalization.get(context, 'frequent_items_title'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              TextButton.icon(
                key: const Key('frequentItemSave'),
                onPressed: _canSave ? _save : null,
                icon: const Icon(Icons.bookmark_add_outlined),
                label: Text(
                  AppLocalization.get(context, 'frequent_items_save'),
                ),
              ),
            ],
          ),
          if (shown.isEmpty)
            Text(
              AppLocalization.get(context, 'frequent_items_empty'),
              style: theme.textTheme.bodySmall,
            )
          else
            Wrap(
              spacing: AppSpacing.sm,
              runSpacing: AppSpacing.xs,
              children: [
                for (final item in shown)
                  InputChip(
                    key: Key('frequentItem:$item'),
                    label: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 220),
                      child: Text(item, overflow: TextOverflow.ellipsis),
                    ),
                    tooltip: AppLocalization.get(context, 'frequent_items_use'),
                    onPressed: _busy ? null : () => _use(item),
                    deleteButtonTooltipMessage: AppLocalization.get(
                      context,
                      'frequent_items_remove',
                    ),
                    onDeleted: _busy ? null : () => _remove(item),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

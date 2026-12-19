import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/store_cart.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/store_weight.dart';
import '../services/theme_service.dart';
import 'brand/swifora_brand.dart';
import 'store_deal_parts.dart';
import 'ui/app_tone.dart';

String _money(double amount) => '${storeOrderPrice(amount)} ₪';

/// A picture of a store's item, or a soft placeholder.
class StoreMenuPicture extends StatelessWidget {
  final String url;
  final double width;
  final double height;

  const StoreMenuPicture({
    super.key,
    required this.url,
    this.width = 76,
    this.height = 76,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final placeholder = Container(
      width: width,
      height: height,
      color: scheme.surfaceContainerHighest,
      alignment: Alignment.center,
      child: Icon(
        Icons.fastfood_outlined,
        color: scheme.onSurfaceVariant,
        size: height * 0.4,
      ),
    );
    return ClipRRect(
      borderRadius: BorderRadius.circular(AppRadius.lg),
      child: url.isEmpty
          ? placeholder
          : Image.network(
              url,
              width: width,
              height: height,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => placeholder,
            ),
    );
  }
}

/// An item on an official store's page (owner-approved look, 2026-12-15):
/// its picture, name, a line about it and its price ("من 4 ₪" when a
/// choice changes it); «نفد» faded and not tappable; how many are in the
/// cart.
class StoreMenuItemTile extends StatelessWidget {
  final StoreCatalogItem item;

  /// In the cart: pieces, or kilos for an item sold by weight.
  final double inCart;

  /// Null when it cannot be ordered now (sold out, the store closed).
  final VoidCallback? onTap;

  /// A plain piece (no choices, the owner 2026-12-18): «+» adds one at
  /// once and «− 2 +» changes its line without opening its page.
  /// [plainInCart]: the pieces on that line.
  final VoidCallback? onAddOne;
  final VoidCallback? onRemoveOne;
  final int plainInCart;

  const StoreMenuItemTile({
    super.key,
    required this.item,
    required this.onTap,
    this.inCart = 0,
    this.onAddOne,
    this.onRemoveOne,
    this.plainInCart = 0,
  });

  /// «أضف» right on the list: a piece with nothing to choose.
  bool get _quick =>
      onAddOne != null && !item.byWeight && item.optionGroups.isEmpty;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final available = item.status == StoreItemStatus.available;
    final gold = appToneStyle(context, AppTone.accent).solid;
    final arabic = AppLocalization.isArabic(context);
    final basePrice = item.hasPricedOptions
        ? t('store_menu_from').replaceAll('{amount}', _money(item.fromPrice))
        : _money(item.price);
    // By the kilo: «60 ₪ للكيلو».
    final price = item.byWeight
        ? '$basePrice ${t('store_menu_per_kilo')}'
        : basePrice;
    final inCartText = item.byWeight
        ? storeWeightText(inCart, arabic)
        : storeQuantityNumber(inCart);
    final quick = _quick && available;
    return Semantics(
      button: onTap != null,
      label: [
        item.name,
        price,
        if (!available) t('store_item_sold_out'),
        if (inCart > 0) t('store_menu_in_cart').replaceAll('{n}', inCartText),
      ].join('، '),
      // Its «+» and «−» stay reachable on their own.
      excludeSemantics: !quick,
      child: Opacity(
        opacity: available ? 1 : 0.55,
        child: SwiforaCard(
          key: Key('storeMenuItem-${item.id}'),
          onTap: onTap,
          padding: const EdgeInsetsDirectional.all(AppSpacing.md),
          child: Row(
            children: [
              StoreMenuPicture(url: item.image.url),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleMedium,
                    ),
                    if (item.description.isNotEmpty)
                      Text(
                        item.description,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodyMedium,
                      ),
                    const SizedBox(height: AppSpacing.xxs),
                    // On offer (2026-12-17): its own price struck after.
                    StoreDealPriceLine(
                      price: available ? price : t('store_item_sold_out'),
                      deal: available ? item.deal : null,
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: available ? gold : scheme.onSurfaceVariant,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (available && item.deal != null)
                      Padding(
                        padding: const EdgeInsetsDirectional.only(
                          top: AppSpacing.xxs,
                        ),
                        child: StoreDealChip(
                          key: Key('storeMenuDeal-${item.id}'),
                          deal: item.deal!,
                        ),
                      ),
                  ],
                ),
              ),
              if (quick) ...[
                const SizedBox(width: AppSpacing.sm),
                _QuickAdd(
                  item: item,
                  count: plainInCart,
                  onAdd: onAddOne!,
                  onRemove: onRemoveOne,
                ),
              ] else if (available && onTap != null) ...[
                const SizedBox(width: AppSpacing.sm),
                inCart > 0
                    ? Container(
                        key: Key('storeMenuInCart-${item.id}'),
                        constraints: const BoxConstraints(
                          minWidth: 40,
                          minHeight: 40,
                        ),
                        alignment: Alignment.center,
                        padding: const EdgeInsetsDirectional.symmetric(
                          horizontal: AppSpacing.xs,
                        ),
                        decoration: BoxDecoration(
                          color: scheme.primary,
                          borderRadius: BorderRadius.circular(AppRadius.pill),
                        ),
                        child: Text(
                          storeQuantityNumber(inCart),
                          style: theme.textTheme.titleMedium?.copyWith(
                            color: scheme.onPrimary,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      )
                    : Container(
                        width: 40,
                        height: 40,
                        decoration: BoxDecoration(
                          color: scheme.primaryContainer,
                          shape: BoxShape.circle,
                        ),
                        child: Icon(
                          Icons.add,
                          color: scheme.onPrimaryContainer,
                        ),
                      ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// An item's page (owner-approved look, 2026-12-15): its picture, name and
/// description, each group of choices («إجباري», or «اختياري • لحد 3»),
/// a note for the store, how many, and «أضف للسلة • 10 ₪» once every
/// required choice is made. Pops the cart line, or null.
class StoreItemSheet extends StatefulWidget {
  final StoreCatalogItem item;

  /// «بلّغ عن هالصنف» (the owner, 2026-12-18): the sheet closes, then this.
  final VoidCallback? onReport;

  /// The note's example by what the store sells («اكتب نوع سيارتك وسنة
  /// الصنع»); null: the general one.
  final String? noteHint;

  const StoreItemSheet({
    super.key,
    required this.item,
    this.onReport,
    this.noteHint,
  });

  @override
  State<StoreItemSheet> createState() => _StoreItemSheetState();
}

class _StoreItemSheetState extends State<StoreItemSheet> {
  /// The chosen option ids of each group, by the group's index.
  late final List<Set<String>> _chosen = [
    for (final group in widget.item.optionGroups)
      // A required single choice starts on its first option.
      {
        if (group.min == 1 && group.max == 1 && group.options.isNotEmpty)
          group.options.first.id,
      },
  ];
  final _note = TextEditingController();

  /// Pieces, or kilos (in quarters) for an item sold by weight: half a
  /// kilo to start (the owner, 2026-12-18).
  late double _quantity = widget.item.byWeight ? storeWeightStart : 1;

  bool get _byWeight => widget.item.byWeight;
  double get _step => _byWeight ? storeWeightStep : 1;
  double get _min => _byWeight ? storeWeightStep : 1;
  double get _max =>
      _byWeight ? storeMaxWeight : StoreCart.maxQuantity.toDouble();

  void _setQuantity(double value) =>
      setState(() => _quantity = StoreCart.fit(widget.item, value));

  String t(String key) => AppLocalization.get(context, key);

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  List<StoreItemOption> get _options => [
    for (final (index, group) in widget.item.optionGroups.indexed)
      ...group.options.where((option) => _chosen[index].contains(option.id)),
  ];

  bool get _complete => [
    for (final (index, group) in widget.item.optionGroups.indexed)
      _chosen[index].length >= group.min && _chosen[index].length <= group.max,
  ].every((ok) => ok);

  StoreCartEntry get _entry => StoreCartEntry(
    item: widget.item,
    options: _options,
    quantity: _quantity,
    note: _note.text.trim(),
  );

  void _toggle(int index, StoreOptionGroup group, StoreItemOption option) {
    setState(() {
      final chosen = _chosen[index];
      if (group.max == 1) {
        if (chosen.contains(option.id) && group.min == 0) {
          chosen.clear();
        } else {
          chosen
            ..clear()
            ..add(option.id);
        }
      } else if (chosen.contains(option.id)) {
        chosen.remove(option.id);
      } else if (chosen.length < group.max) {
        chosen.add(option.id);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final item = widget.item;
    return SafeArea(
      child: DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.9,
        maxChildSize: 0.95,
        builder: (context, scroll) => Column(
          children: [
            Expanded(
              child: ListView(
                controller: scroll,
                padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                children: [
                  if (item.image.url.isNotEmpty) ...[
                    StoreMenuPicture(
                      url: item.image.url,
                      width: double.infinity,
                      height: 200,
                    ),
                    const SizedBox(height: AppSpacing.md),
                  ],
                  Text(
                    item.name,
                    style: theme.textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  if (item.description.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.xs),
                    Text(item.description, style: theme.textTheme.bodyLarge),
                  ],
                  const SizedBox(height: AppSpacing.xs),
                  Text(
                    [
                      _money(item.price),
                      if (item.unit.isNotEmpty) item.unit,
                    ].join(' / '),
                    style: theme.textTheme.titleLarge?.copyWith(
                      color: appToneStyle(context, AppTone.accent).solid,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  // «كم بدك؟»: ربع، نص، كيلو، 2 كيلو; any other weight
                  // with − and + below.
                  if (_byWeight) ...[
                    const SizedBox(height: AppSpacing.lg),
                    Text(
                      t('store_menu_how_much'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    Wrap(
                      spacing: AppSpacing.sm,
                      runSpacing: AppSpacing.sm,
                      children: [
                        for (final kilos in storeWeightChoices)
                          ChoiceChip(
                            key: Key(
                              'storeItemWeight-${storeQuantityNumber(kilos)}',
                            ),
                            label: Text(
                              storeWeightText(
                                kilos,
                                AppLocalization.isArabic(context),
                              ),
                              style: theme.textTheme.titleMedium,
                            ),
                            selected: _quantity == kilos,
                            onSelected: (_) => _setQuantity(kilos),
                          ),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.xs),
                    Text(
                      t('store_menu_other_weight'),
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                  for (final (index, group) in item.optionGroups.indexed) ...[
                    const SizedBox(height: AppSpacing.lg),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            group.name,
                            style: theme.textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                        _GroupRule(group: group),
                      ],
                    ),
                    for (final option in group.options)
                      _OptionRow(
                        key: Key('storeItemOption-${option.id}'),
                        option: option,
                        single: group.max == 1,
                        selected: _chosen[index].contains(option.id),
                        enabled:
                            group.max == 1 ||
                            _chosen[index].contains(option.id) ||
                            _chosen[index].length < group.max,
                        onTap: () => _toggle(index, group, option),
                      ),
                  ],
                  const SizedBox(height: AppSpacing.lg),
                  TextField(
                    key: const Key('storeItemNote'),
                    controller: _note,
                    maxLength: StoreCart.maxLineNoteLength,
                    decoration: InputDecoration(
                      labelText: t('store_menu_note'),
                      hintText: widget.noteHint ?? t('store_menu_note_hint'),
                    ),
                  ),
                  if (widget.onReport != null)
                    Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: TextButton.icon(
                        key: const Key('storeItemReport'),
                        onPressed: () {
                          Navigator.pop(context);
                          widget.onReport!();
                        },
                        icon: const Icon(Icons.flag_outlined, size: 18),
                        label: Text(t('report_this_item')),
                        style: TextButton.styleFrom(
                          foregroundColor: scheme.onSurfaceVariant,
                        ),
                      ),
                    ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              child: Row(
                children: [
                  IconButton.filledTonal(
                    key: const Key('storeItemLess'),
                    tooltip: t(
                      _byWeight ? 'store_cart_less_weight' : 'store_cart_less',
                    ),
                    onPressed: _quantity > _min
                        ? () => _setQuantity(_quantity - _step)
                        : null,
                    icon: const Icon(Icons.remove),
                  ),
                  ConstrainedBox(
                    constraints: const BoxConstraints(minWidth: 44),
                    child: Text(
                      _byWeight
                          ? '${storeQuantityNumber(_quantity)} ${t('store_menu_kg')}'
                          : storeQuantityNumber(_quantity),
                      key: const Key('storeItemQuantity'),
                      textAlign: TextAlign.center,
                      style: theme.textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  IconButton.filledTonal(
                    key: const Key('storeItemMore'),
                    tooltip: t(
                      _byWeight ? 'store_cart_more_weight' : 'store_cart_more',
                    ),
                    onPressed: _quantity < _max
                        ? () => _setQuantity(_quantity + _step)
                        : null,
                    icon: const Icon(Icons.add),
                  ),
                  const SizedBox(width: AppSpacing.md),
                  Expanded(
                    child: SizedBox(
                      height: 58,
                      child: ElevatedButton(
                        key: const Key('storeItemAdd'),
                        onPressed: _complete
                            ? () => Navigator.pop(context, _entry)
                            : null,
                        child: Text(
                          _complete
                              ? t('store_menu_add').replaceAll(
                                  '{amount}',
                                  _money(_entry.lineTotal),
                                )
                              : t('store_menu_choose_first'),
                          style: TextStyle(
                            color: _complete ? null : scheme.onSurfaceVariant,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// «إجباري» or «اختياري • لحد 3».
class _GroupRule extends StatelessWidget {
  final StoreOptionGroup group;

  const _GroupRule({required this.group});

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final tone = appToneStyle(
      context,
      group.required ? AppTone.warning : AppTone.neutral,
    );
    final text = group.required
        ? t('store_item_group_required')
        : group.max >= group.options.length && group.max > 1
        ? t('store_menu_optional_many')
        : group.max > 1
        ? t('store_menu_optional_up_to').replaceAll('{n}', '${group.max}')
        : t('store_menu_optional');
    return Container(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.sm,
        vertical: AppSpacing.xxs,
      ),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Text(
        text,
        style: Theme.of(
          context,
        ).textTheme.labelLarge?.copyWith(color: tone.foreground),
      ),
    );
  }
}

class _OptionRow extends StatelessWidget {
  final StoreItemOption option;
  final bool single;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  const _OptionRow({
    super.key,
    required this.option,
    required this.single,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final icon = single
        ? (selected ? Icons.radio_button_checked : Icons.radio_button_off)
        : (selected ? Icons.check_box : Icons.check_box_outline_blank);
    return Semantics(
      selected: selected,
      inMutuallyExclusiveGroup: single,
      child: ListTile(
        contentPadding: EdgeInsets.zero,
        enabled: enabled,
        onTap: onTap,
        leading: Icon(icon, color: selected ? scheme.primary : null),
        title: Text(option.name, style: theme.textTheme.titleMedium),
        trailing: option.price > 0
            ? Text(
                '+${_money(option.price)}',
                style: theme.textTheme.titleMedium,
              )
            : null,
      ),
    );
  }
}

/// «+» on a plain piece (the owner, 2026-12-18): one tap adds it; then
/// «− 2 +» right on the list.
class _QuickAdd extends StatelessWidget {
  final StoreCatalogItem item;
  final int count;
  final VoidCallback onAdd;
  final VoidCallback? onRemove;

  const _QuickAdd({
    required this.item,
    required this.count,
    required this.onAdd,
    this.onRemove,
  });

  @override
  Widget build(BuildContext context) {
    String t(String key) =>
        AppLocalization.get(context, key).replaceAll('{name}', item.name);
    if (count == 0) {
      return IconButton.filled(
        key: Key('storeMenuAddOne-${item.id}'),
        tooltip: t('store_menu_add_one'),
        onPressed: onAdd,
        icon: const Icon(Icons.add),
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton.filledTonal(
          key: Key('storeMenuLess-${item.id}'),
          tooltip: t('store_menu_remove_one'),
          onPressed: onRemove,
          icon: const Icon(Icons.remove),
        ),
        ConstrainedBox(
          constraints: const BoxConstraints(minWidth: 28),
          child: Text(
            '$count',
            key: Key('storeMenuCount-${item.id}'),
            textAlign: TextAlign.center,
            style: Theme.of(
              context,
            ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
          ),
        ),
        IconButton.filled(
          key: Key('storeMenuMore-${item.id}'),
          tooltip: t('store_menu_add_one'),
          onPressed: count < StoreCart.maxQuantity ? onAdd : null,
          icon: const Icon(Icons.add),
        ),
      ],
    );
  }
}

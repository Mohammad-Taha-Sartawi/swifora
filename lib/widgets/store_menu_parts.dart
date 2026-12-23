import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/store_cart.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/store_weight.dart';
import '../services/theme_service.dart';
import 'brand/swifora_brand.dart';
import 'store_deal_parts.dart';
import 'store_item_gallery.dart';
import 'ui/app_tone.dart';
import 'ui/sized_picture.dart';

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
          : Image(
              image: sizedPicture(
                context,
                NetworkImage(url),
                // Across the page: at most as wide as the screen.
                width: width.isFinite
                    ? width
                    : MediaQuery.sizeOf(context).width,
                height: height,
              ),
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

  /// The store's mirror (the owner, 2026-12-22): the item opens to look at,
  /// with no «+» or «اختار» beside it.
  final bool preview;

  const StoreMenuItemTile({
    super.key,
    required this.item,
    required this.onTap,
    this.inCart = 0,
    this.onAddOne,
    this.onRemoveOne,
    this.plainInCart = 0,
    this.preview = false,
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
        if (!quick && available && onTap != null && inCart == 0)
          t('store_menu_choose'),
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
              ] else if (available && onTap != null && !preview) ...[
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
                    // Same «+» as a plain piece (the owner, 2026-12-21),
                    // with «اختار» under it: its page opens first.
                    : Column(
                        key: Key('storeMenuChoose-${item.id}'),
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 40,
                            height: 40,
                            decoration: BoxDecoration(
                              color: scheme.primary,
                              shape: BoxShape.circle,
                            ),
                            child: Icon(Icons.add, color: scheme.onPrimary),
                          ),
                          const SizedBox(height: AppSpacing.xxs),
                          Text(
                            t('store_menu_choose'),
                            style: theme.textTheme.labelMedium?.copyWith(
                              color: scheme.primary,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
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

  /// «شوف متجرك زي الزبون»: the store looks at its own item; where the
  /// customer has «أضف للسلة», a note says so.
  final bool preview;

  const StoreItemSheet({
    super.key,
    required this.item,
    this.onReport,
    this.noteHint,
    this.preview = false,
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

  void _setQuantity(double value) => setState(() {
    _quantity = StoreCart.fit(widget.item, value);
    _byAmount = false;
  });

  /// «بمبلغ» (the owner, 2026-12-19): «بدي بـ20» instead of a weight.
  bool _byAmount = false;
  double? _amount = 20;
  final _amountText = TextEditingController(text: '20');

  double get _unitPrice => _entryFor(quantity: 1).unitPrice;
  double get _maxAmount => storeMaxAmount(_unitPrice);

  /// Whether the amount typed can be ordered: 5 ₪ up to 50 kilos' worth.
  bool get _amountOk {
    final amount = _amount;
    return amount != null &&
        amount >= storeMinAmount &&
        amount <= _maxAmount &&
        (amount * 100).roundToDouble() / 100 == amount;
  }

  void _chooseAmount(double amount) => setState(() {
    _byAmount = true;
    _amount = StoreCart.fitAmount(amount, _unitPrice);
    _amountText.text = storeQuantityNumber(_amount!);
  });

  /// What was typed, with Arabic digits («٢٠») read too.
  void _typeAmount(String text) => setState(() {
    _byAmount = true;
    var plain = text.trim().replaceAll('٫', '.').replaceAll(',', '.');
    const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
    for (var digit = 0; digit < 10; digit++) {
      plain = plain.replaceAll(arabicDigits[digit], '$digit');
    }
    _amount = double.tryParse(plain);
  });

  String t(String key) => AppLocalization.get(context, key);

  @override
  void dispose() {
    _note.dispose();
    _amountText.dispose();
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

  StoreCartEntry _entryFor({double? quantity, double? amount}) =>
      StoreCartEntry(
        item: widget.item,
        options: _options,
        quantity: quantity ?? _quantity,
        note: _note.text.trim(),
        amount: amount,
      );

  StoreCartEntry get _entry =>
      _byAmount ? _entryFor(amount: _amount ?? 0) : _entryFor();

  /// Ready to go in the cart: every choice made, and an amount that can be
  /// ordered.
  bool get _ready => _complete && (!_byAmount || _amountOk);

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
                  // Up to 3 pictures (the owner, 2026-12-20).
                  if (item.pictures.isNotEmpty) ...[
                    StoreItemGallery(
                      urls: [for (final picture in item.pictures) picture.url],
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
                  // «كم بدك؟»: ربع، نص، كيلو، 2 كيلو, or «بمبلغ» (the
                  // owner, 2026-12-19); any other weight with − and +.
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
                            selected: !_byAmount && _quantity == kilos,
                            onSelected: (_) => _setQuantity(kilos),
                          ),
                        if (_maxAmount >= storeMinAmount)
                          ChoiceChip(
                            key: const Key('storeItemByAmount'),
                            avatar: _byAmount
                                ? null
                                : const Icon(Icons.payments_outlined, size: 18),
                            label: Text(
                              t('store_menu_by_amount'),
                              style: theme.textTheme.titleMedium,
                            ),
                            selected: _byAmount,
                            onSelected: (_) => _chooseAmount(_amount ?? 20),
                          ),
                      ],
                    ),
                    if (_byAmount) ...[
                      const SizedBox(height: AppSpacing.md),
                      Text(
                        t('store_menu_amount_label'),
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.sm),
                      Wrap(
                        spacing: AppSpacing.sm,
                        runSpacing: AppSpacing.sm,
                        children: [
                          for (final amount in storeAmountChoices)
                            if (amount <= _maxAmount)
                              ChoiceChip(
                                key: Key(
                                  'storeItemAmount-${storeQuantityNumber(amount)}',
                                ),
                                label: Text(
                                  storeByAmountText(
                                    amount,
                                    AppLocalization.isArabic(context),
                                  ),
                                  style: theme.textTheme.titleMedium,
                                ),
                                selected: _amount == amount,
                                onSelected: (_) => _chooseAmount(amount),
                              ),
                        ],
                      ),
                      const SizedBox(height: AppSpacing.sm),
                      TextField(
                        key: const Key('storeItemAmountField'),
                        controller: _amountText,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        onChanged: _typeAmount,
                        decoration: InputDecoration(
                          labelText: t('store_menu_amount_hint'),
                          suffixText: '₪',
                          errorText: _amountOk
                              ? null
                              : (_amount ?? 0) > _maxAmount
                              ? t('store_menu_amount_max').replaceAll(
                                  '{max}',
                                  storeQuantityNumber(_maxAmount),
                                )
                              : t('store_menu_amount_min').replaceAll(
                                  '{min}',
                                  storeQuantityNumber(storeMinAmount),
                                ),
                        ),
                      ),
                      if (_amountOk)
                        Padding(
                          padding: const EdgeInsets.only(top: AppSpacing.xs),
                          child: Text(
                            t('store_menu_about_weight').replaceAll(
                              '{weight}',
                              storeGramsText(
                                storeAmountKilos(_amount!, _unitPrice),
                                AppLocalization.isArabic(context),
                              ),
                            ),
                            key: const Key('storeItemAboutWeight'),
                            style: theme.textTheme.bodyLarge?.copyWith(
                              color: scheme.onSurfaceVariant,
                            ),
                          ),
                        ),
                    ],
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
            if (widget.preview)
              Padding(
                padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                child: Container(
                  key: const Key('storeItemMirrorNote'),
                  constraints: const BoxConstraints(minHeight: 58),
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.md,
                    vertical: AppSpacing.sm,
                  ),
                  decoration: BoxDecoration(
                    color: scheme.primaryContainer.withValues(alpha: 0.35),
                    borderRadius: BorderRadius.circular(AppRadius.lg),
                    border: Border.all(color: scheme.primary, width: 1.5),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.visibility_outlined, color: scheme.primary),
                      const SizedBox(width: AppSpacing.sm),
                      Expanded(
                        child: Text(
                          t('store_mirror_add_here'),
                          style: theme.textTheme.titleSmall?.copyWith(
                            color: scheme.primary,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              )
            else
              Padding(
                padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                child: Row(
                  children: [
                    IconButton.filledTonal(
                      key: const Key('storeItemLess'),
                      tooltip: t(
                        _byAmount
                            ? 'store_cart_less_amount'
                            : _byWeight
                            ? 'store_cart_less_weight'
                            : 'store_cart_less',
                      ),
                      onPressed: _byAmount
                          ? ((_amount ?? 0) > storeMinAmount
                                ? () => _chooseAmount(
                                    (_amount ?? 0) - storeAmountStep,
                                  )
                                : null)
                          : _quantity > _min
                          ? () => _setQuantity(_quantity - _step)
                          : null,
                      icon: const Icon(Icons.remove),
                    ),
                    ConstrainedBox(
                      constraints: const BoxConstraints(minWidth: 44),
                      child: Text(
                        _byAmount
                            ? '${storeQuantityNumber(_amount ?? 0)} ₪'
                            : _byWeight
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
                        _byAmount
                            ? 'store_cart_more_amount'
                            : _byWeight
                            ? 'store_cart_more_weight'
                            : 'store_cart_more',
                      ),
                      onPressed: _byAmount
                          ? ((_amount ?? 0) + storeAmountStep <= _maxAmount
                                ? () => _chooseAmount(
                                    (_amount ?? 0) + storeAmountStep,
                                  )
                                : null)
                          : _quantity < _max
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
                          onPressed: _ready
                              ? () => Navigator.pop(context, _entry)
                              : null,
                          child: Text(
                            _ready
                                ? t('store_menu_add').replaceAll(
                                    '{amount}',
                                    _money(_entry.lineTotal),
                                  )
                                : _complete
                                ? t('store_menu_amount_fix')
                                : t('store_menu_choose_first'),
                            style: TextStyle(
                              color: _ready ? null : scheme.onSurfaceVariant,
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

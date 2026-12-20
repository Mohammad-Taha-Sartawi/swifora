import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/localization_service.dart';
import 'store_prep_time.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/store_weight.dart';
import '../services/theme_service.dart';
import 'ui/app_tone.dart';

String _money(double amount) => '${storeOrderPrice(amount)} ₪';

/// The lines of an order from a store's list: "2× فطيرة جبنة" with its
/// options and note and the line's price, the customer's note, and the
/// total (owner-approved look, 2026-12-15).
class StoreCartLinesView extends StatelessWidget {
  final StoreOrderItem order;

  const StoreCartLinesView({super.key, required this.order});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final gold = appToneStyle(context, AppTone.accent).solid;
    final total = order.listTotal;
    return Column(
      key: Key('storeCartLines-${order.id}'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final line in order.cartLines)
          Padding(
            padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  constraints: const BoxConstraints(minWidth: 40),
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.xs,
                    vertical: AppSpacing.xxs,
                  ),
                  decoration: BoxDecoration(
                    color: scheme.primaryContainer,
                    borderRadius: BorderRadius.circular(AppRadius.sm),
                  ),
                  alignment: Alignment.center,
                  // «2×», or the weight: «نص كيلو», «1.5 كيلو».
                  child: Text(
                    storeAmountText(
                      line.quantity,
                      line.byWeight,
                      AppLocalization.isArabic(context),
                      amount: line.amount,
                    ),
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: scheme.onPrimaryContainer,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(line.name, style: theme.textTheme.titleMedium),
                      // «بمبلغ»: about what to weigh.
                      if (line.amount != null)
                        Text(
                          t('store_cart_about_weight').replaceAll(
                            '{weight}',
                            storeGramsText(
                              line.quantity,
                              AppLocalization.isArabic(context),
                            ),
                          ),
                          style: theme.textTheme.bodyMedium,
                        ),
                      if (line.options.isNotEmpty)
                        Text(
                          line.options.join(' • '),
                          style: theme.textTheme.bodyMedium,
                        ),
                      if (line.note.isNotEmpty)
                        Text(
                          '«${line.note}»',
                          style: theme.textTheme.bodyMedium?.copyWith(
                            fontStyle: FontStyle.italic,
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: AppSpacing.sm),
                Text(
                  _money(line.lineTotal),
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        if (order.cartNote.isNotEmpty)
          Padding(
            padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
            child: Text(
              '«${order.cartNote}»',
              key: Key('storeCartNote-${order.id}'),
              style: theme.textTheme.bodyLarge?.copyWith(
                fontStyle: FontStyle.italic,
              ),
            ),
          ),
        if (total != null) ...[
          const Divider(height: AppSpacing.lg),
          Row(
            children: [
              Expanded(
                child: Text(
                  t('store_cart_total'),
                  style: theme.textTheme.titleMedium,
                ),
              ),
              Text(
                _money(total),
                key: Key('storeCartTotal-${order.id}'),
                style: theme.textTheme.headlineSmall?.copyWith(
                  color: gold,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}

/// «هل تود خصم للزبون؟» (owner 2026-12-15): the order's total, three
/// round amounts below it, an amount the store writes, or no discount.
/// Pops the goods price to confirm at, or null.
class StoreDiscountSheet extends StatefulWidget {
  final double total;

  /// The three round amounts (from the server).
  final List<double> options;

  /// «وقت التحضير» chips above the buttons (the owner, 2026-12-18), when
  /// given: the choice stays in it.
  final ValueNotifier<int>? prep;

  const StoreDiscountSheet({
    super.key,
    required this.total,
    required this.options,
    this.prep,
  });

  @override
  State<StoreDiscountSheet> createState() => _StoreDiscountSheetState();
}

class _StoreDiscountSheetState extends State<StoreDiscountSheet> {
  final _manual = TextEditingController();
  double? _chosen;

  String t(String key) => AppLocalization.get(context, key);

  @override
  void dispose() {
    _manual.dispose();
    super.dispose();
  }

  /// The amount written by hand, when it is a valid one (more than 0, less
  /// than the total).
  double? get _written {
    final value = double.tryParse(_manual.text.trim().replaceAll(',', '.'));
    if (value == null || !value.isFinite) return null;
    final amount = (value * 100).roundToDouble() / 100;
    return amount > 0 && amount < widget.total ? amount : null;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final gold = appToneStyle(context, AppTone.accent).solid;
    final manualText = _manual.text.trim();
    final chosen = manualText.isNotEmpty ? _written : _chosen;
    return SafeArea(
      child: Padding(
        padding: EdgeInsetsDirectional.only(
          start: AppSpacing.lg,
          end: AppSpacing.lg,
          bottom: MediaQuery.viewInsetsOf(context).bottom + AppSpacing.lg,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                t('store_discount_title'),
                textAlign: TextAlign.center,
                style: theme.textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                '${t('store_discount_total')}: ${_money(widget.total)}',
                textAlign: TextAlign.center,
                style: theme.textTheme.titleMedium?.copyWith(color: gold),
              ),
              const SizedBox(height: AppSpacing.lg),
              Row(
                children: [
                  for (final (index, amount) in widget.options.indexed) ...[
                    if (index > 0) const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: _AmountTile(
                        key: Key(
                          'storeDiscountOption-${storeOrderPrice(amount)}',
                        ),
                        amount: amount,
                        discount: widget.total - amount,
                        selected: manualText.isEmpty && _chosen == amount,
                        onTap: () => setState(() {
                          _manual.clear();
                          _chosen = amount;
                        }),
                      ),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: AppSpacing.md),
              TextField(
                key: const Key('storeDiscountManual'),
                controller: _manual,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]')),
                  LengthLimitingTextInputFormatter(8),
                ],
                decoration: InputDecoration(
                  labelText: t('store_discount_manual'),
                  hintText: t('store_discount_manual_hint'),
                  suffixText: '₪',
                  errorText: manualText.isNotEmpty && _written == null
                      ? t('store_discount_manual_invalid')
                      : null,
                ),
                onChanged: (_) => setState(() {}),
              ),
              if (widget.prep case final prep?) ...[
                const SizedBox(height: AppSpacing.md),
                StorePrepPicker(notifier: prep),
              ],
              const SizedBox(height: AppSpacing.lg),
              SizedBox(
                height: 58,
                child: ElevatedButton(
                  key: const Key('storeDiscountConfirm'),
                  onPressed: chosen == null
                      ? null
                      : () => Navigator.pop(context, chosen),
                  child: Text(
                    chosen == null
                        ? t('store_discount_choose')
                        : t(
                            'store_discount_confirm_at',
                          ).replaceAll('{amount}', _money(chosen)),
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              SizedBox(
                height: 52,
                child: OutlinedButton(
                  key: const Key('storeDiscountNone'),
                  onPressed: () => Navigator.pop(context, widget.total),
                  child: Text(
                    t(
                      'store_discount_none',
                    ).replaceAll('{amount}', _money(widget.total)),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsetsDirectional.only(top: AppSpacing.sm),
                child: Text(
                  t('store_discount_note'),
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _AmountTile extends StatelessWidget {
  final double amount;
  final double discount;
  final bool selected;
  final VoidCallback onTap;

  const _AmountTile({
    super.key,
    required this.amount,
    required this.discount,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final label = AppLocalization.get(
      context,
      'store_discount_off',
    ).replaceAll('{amount}', storeOrderPrice(discount));
    return Semantics(
      button: true,
      selected: selected,
      label: '${_money(amount)}، $label',
      excludeSemantics: true,
      child: Material(
        color: selected ? scheme.primaryContainer : scheme.surfaceContainerLow,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          side: BorderSide(
            color: selected ? scheme.primary : scheme.outlineVariant,
            width: selected ? 2 : 1,
          ),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              vertical: AppSpacing.md,
            ),
            child: Column(
              children: [
                Text(
                  storeOrderPrice(amount),
                  style: theme.textTheme.headlineSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: selected ? scheme.onPrimaryContainer : null,
                  ),
                ),
                Text(
                  label,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: selected ? scheme.onPrimaryContainer : null,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// What the store sends when it edits the lines: the lines it keeps
/// (index → quantity) and the items it adds (id → quantity).
/// Pieces, or kilos in quarters for a line sold by weight.
typedef StoreCartEdit = ({Map<int, double> keep, Map<String, double> add});

/// «تعديل الطلب» before confirming (owner 2026-12-15: an item missing,
/// agreed with the customer in the chat): each line's quantity (0 takes it
/// out), and items added from «قائمتي» (those with no choice the customer
/// must make). Pops the change, or null.
class StoreCartEditSheet extends StatefulWidget {
  final StoreOrderItem order;

  /// The store's available items it may add.
  final List<StoreCatalogItem> items;

  /// The customer changing their own order before the store answers (the
  /// owner, 2026-12-20): their words, and no «above your total» warning.
  final bool forCustomer;

  const StoreCartEditSheet({
    super.key,
    required this.order,
    required this.items,
    this.forCustomer = false,
  });

  @override
  State<StoreCartEditSheet> createState() => _StoreCartEditSheetState();
}

class _StoreCartEditSheetState extends State<StoreCartEditSheet> {
  late final List<double> _quantities = [
    for (final line in widget.order.cartLines) line.quantity,
  ];
  final Map<String, double> _added = {};

  String t(String key) => AppLocalization.get(context, key);

  double get _total {
    var total = 0.0;
    for (final (index, line) in widget.order.cartLines.indexed) {
      // A line ordered for an amount keeps it until its weight changes.
      total += line.amount != null && _quantities[index] == line.quantity
          ? line.lineTotal
          : line.unitPrice * _quantities[index];
    }
    for (final item in widget.items) {
      total += item.price * (_added[item.id] ?? 0);
    }
    return (total * 100).roundToDouble() / 100;
  }

  bool get _changed =>
      _added.values.any((quantity) => quantity > 0) ||
      [
        for (final (index, line) in widget.order.cartLines.indexed)
          line.quantity != _quantities[index],
      ].any((changed) => changed);

  bool get _empty =>
      _quantities.every((quantity) => quantity == 0) &&
      _added.values.every((quantity) => quantity == 0);

  void _send() {
    Navigator.pop<StoreCartEdit>(context, (
      keep: {
        for (final (index, quantity) in _quantities.indexed)
          if (quantity > 0) index: quantity,
      },
      add: {
        for (final entry in _added.entries)
          if (entry.value > 0) entry.key: entry.value,
      },
    ));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final gold = appToneStyle(context, AppTone.accent).solid;
    final total = _total;
    final customerTotal = widget.order.customerTotal;
    final above =
        !widget.forCustomer && customerTotal != null && total > customerTotal;
    final forCustomer = widget.forCustomer;
    // Items the customer could order without a choice to make.
    final addable = widget.items
        .where((item) => !item.optionGroups.any((group) => group.required))
        .toList();
    return SafeArea(
      child: DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.85,
        maxChildSize: 0.95,
        builder: (context, scroll) => Column(
          children: [
            Expanded(
              child: ListView(
                controller: scroll,
                padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                children: [
                  Text(
                    t(
                      forCustomer
                          ? 'order_edit_title'
                          : 'store_cart_edit_title',
                    ),
                    style: theme.textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xs),
                  Text(
                    forCustomer
                        ? '${t('order_edit_store_cart_hint')} ${t('order_edit_until_store')}'
                        : t('store_cart_edit_body'),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  for (final (index, line) in widget.order.cartLines.indexed)
                    _QuantityRow(
                      key: Key('storeCartEditLine-$index'),
                      title: line.name,
                      subtitle: [
                        if (line.amount != null)
                          storeByAmountText(
                            line.amount!,
                            AppLocalization.isArabic(context),
                          ),
                        ...line.options,
                      ].join(' • '),
                      price: line.unitPrice,
                      quantity: _quantities[index],
                      byWeight: line.byWeight,
                      // A weight ordered for an amount (to the gram) goes
                      // back to quarters once the store changes it.
                      onChanged: (quantity) => setState(
                        () => _quantities[index] =
                            line.amount != null && quantity > 0
                            ? storeWeightFit(quantity)
                            : quantity,
                      ),
                    ),
                  if (addable.isNotEmpty) ...[
                    const Divider(height: AppSpacing.xl),
                    Text(
                      t(
                        forCustomer
                            ? 'order_edit_add_items'
                            : 'store_cart_edit_add',
                      ),
                      style: theme.textTheme.titleMedium,
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    for (final item in addable)
                      _QuantityRow(
                        key: Key('storeCartEditAdd-${item.id}'),
                        title: item.name,
                        subtitle: item.unit,
                        price: item.price,
                        quantity: _added[item.id] ?? 0,
                        byWeight: item.byWeight,
                        onChanged: (quantity) =>
                            setState(() => _added[item.id] = quantity),
                      ),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          t('store_cart_total'),
                          style: theme.textTheme.titleMedium,
                        ),
                      ),
                      Text(
                        _money(total),
                        key: const Key('storeCartEditTotal'),
                        style: theme.textTheme.headlineSmall?.copyWith(
                          color: gold,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ],
                  ),
                  if (above)
                    Text(
                      t('store_cart_edit_above'),
                      key: const Key('storeCartEditAbove'),
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: appToneStyle(
                          context,
                          AppTone.warning,
                        ).foreground,
                      ),
                    ),
                  const SizedBox(height: AppSpacing.md),
                  SizedBox(
                    height: 58,
                    child: ElevatedButton(
                      key: const Key('storeCartEditSend'),
                      onPressed: _changed && !_empty ? _send : null,
                      child: Text(
                        t(
                          _empty
                              ? 'store_cart_edit_empty'
                              : forCustomer
                              ? 'order_edit_save'
                              : 'store_cart_edit_send',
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

class _QuantityRow extends StatelessWidget {
  final String title;
  final String subtitle;
  final double price;

  /// Pieces, or kilos when [byWeight] (a quarter at a time; 0 takes the
  /// line out).
  final double quantity;
  final bool byWeight;
  final ValueChanged<double> onChanged;

  const _QuantityRow({
    super.key,
    required this.title,
    required this.subtitle,
    required this.price,
    required this.quantity,
    this.byWeight = false,
    required this.onChanged,
  });

  double get _step => byWeight ? storeWeightStep : 1;
  double get _max => byWeight ? storeMaxWeight : 50;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    return Padding(
      padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: theme.textTheme.titleMedium),
                Text(
                  [
                    _money(price),
                    if (subtitle.isNotEmpty) subtitle,
                  ].join(' • '),
                  style: theme.textTheme.bodyMedium,
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: t(byWeight ? 'store_cart_less_weight' : 'store_cart_less'),
            onPressed: quantity > 0 ? () => onChanged(quantity - _step) : null,
            icon: const Icon(Icons.remove_circle_outline),
          ),
          ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 32),
            child: Text(
              byWeight && quantity > 0
                  ? '${storeQuantityNumber(quantity)} ${t('store_menu_kg')}'
                  : storeQuantityNumber(quantity),
              textAlign: TextAlign.center,
              style: theme.textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          IconButton(
            tooltip: t(byWeight ? 'store_cart_more_weight' : 'store_cart_more'),
            onPressed: quantity < _max
                ? () => onChanged(quantity + _step)
                : null,
            icon: const Icon(Icons.add_circle_outline),
          ),
        ],
      ),
    );
  }
}

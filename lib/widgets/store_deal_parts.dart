import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/localization_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/theme_service.dart';
import 'store_hours_view.dart';
import 'store_menu_parts.dart';
import 'ui/app_status_chip.dart';
import 'ui/app_tone.dart';
import 'ui/latin_digits_formatter.dart';

// «خصومات وعروض المتاجر» (the owner, 2026-12-17; approved look): the
// pieces the store's «قائمتي», the store's page and the deals page share.

String _money(double amount) => '${storeOrderPrice(amount)} ₪';

/// «-25%»: the badge on its own (on a picture, by the offer price).
String storeDealPercent(int percent) => '-$percent%';

/// «خصم 25%» inside a sentence (a minus sign there reads the wrong way
/// round in Arabic).
String storeDealOffText(BuildContext context, int percent) =>
    AppLocalization.get(
      context,
      'store_deal_off',
    ).replaceAll('{percent}', '$percent');

/// «3 عروض في محافظتك · لحد -40%»: the home row under تسوّق.
String storeDealsHomeText(BuildContext context, StoreDeals deals) =>
    storeDealsCountText(context, deals.count, deals.maxPercent);

/// «3 عروض · خصم لحد 25%»: [n] offers, the biggest [percent] off (the home
/// row, and each store's card on the deals page).
String storeDealsCountText(BuildContext context, int n, int percent) {
  final key = switch (n) {
    1 => 'deals_home_one',
    2 => 'deals_home_two',
    _ when n <= 10 => 'deals_home_few',
    _ => 'deals_home_many',
  };
  return AppLocalization.get(
    context,
    key,
  ).replaceAll('{n}', '$n').replaceAll('{percent}', '$percent');
}

/// «باقي 5 أيام», «باقي يومين», «آخر يوم».
String storeDealLeftText(BuildContext context, StoreItemDeal deal) {
  String t(String key) => AppLocalization.get(context, key);
  final days = deal.daysLeft();
  if (days <= 1) return t('store_deal_last_day');
  if (days == 2) return t('store_deal_two_days');
  return t(
    days <= 10 ? 'store_deal_days_left' : 'store_deal_days_left_many',
  ).replaceAll('{n}', '$days');
}

/// «الخميس 24 كانون الأول».
String storeDealDateText(BuildContext context, DateTime date) {
  final day = storeWeekdayName(context, storeTodayIndex(date));
  final month = AppLocalization.get(context, 'earnings_month_${date.month}');
  return '$day ${date.day} $month';
}

/// «عرض -25% · باقي 5 أيام»: under an item that is on offer.
class StoreDealChip extends StatelessWidget {
  final StoreItemDeal deal;

  const StoreDealChip({super.key, required this.deal});

  @override
  Widget build(BuildContext context) {
    return AppStatusChip(
      label: AppLocalization.get(context, 'store_deal_chip')
          .replaceAll('{percent}', storeDealOffText(context, deal.percent))
          .replaceAll('{left}', storeDealLeftText(context, deal)),
      tone: AppTone.danger,
      icon: Icons.local_offer_outlined,
    );
  }
}

/// The «-25%» badge on an item's picture.
class StoreDealPercentBadge extends StatelessWidget {
  final int percent;

  const StoreDealPercentBadge({super.key, required this.percent});

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.danger);
    return Container(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.xs,
        vertical: AppSpacing.xxs,
      ),
      decoration: BoxDecoration(
        color: tone.solid,
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      // «-40%» reads left to right, also in Arabic.
      child: Text(
        storeDealPercent(percent),
        textDirection: TextDirection.ltr,
        style: Theme.of(context).textTheme.labelMedium?.copyWith(
          color: tone.onSolid,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

/// The price an item is ordered at, and on offer, its own price struck
/// through after it: «28 ₪  35 ₪».
class StoreDealPriceLine extends StatelessWidget {
  /// What is shown as the price («28 ₪», or «من 28 ₪»).
  final String price;
  final StoreItemDeal? deal;
  final TextStyle? style;

  const StoreDealPriceLine({
    super.key,
    required this.price,
    required this.deal,
    this.style,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final deal = this.deal;
    if (deal == null) return Text(price, style: style);
    return Semantics(
      label: AppLocalization.get(context, 'store_deal_instead')
          .replaceAll('{price}', price)
          .replaceAll('{old}', _money(deal.listPrice)),
      excludeSemantics: true,
      child: Wrap(
        spacing: AppSpacing.sm,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Text(price, style: style),
          Text(
            _money(deal.listPrice),
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
              decoration: TextDecoration.lineThrough,
            ),
          ),
        ],
      ),
    );
  }
}

/// An item on offer as a card in a row (the owner's approved look,
/// 2026-12-22): its picture with «-25%», its name, the offer price with
/// the old one struck, how long is left. No «+» on it (the owner): a tap
/// opens the item, where its choices are made and it goes in the cart. Not
/// orderable now (sold out): faded.
class StoreDealCard extends StatelessWidget {
  static const double width = 140;

  final StoreCatalogItem item;
  final VoidCallback? onTap;

  const StoreDealCard({super.key, required this.item, this.onTap});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final deal = item.deal!;
    final gold = appToneStyle(context, AppTone.accent).solid;
    final danger = appToneStyle(context, AppTone.danger).foreground;
    final base = item.hasPricedOptions
        ? t('store_menu_from').replaceAll('{amount}', _money(item.fromPrice))
        : _money(item.price);
    // By the kilo: «20 ₪ للكيلو».
    final price = item.byWeight ? '$base ${t('store_menu_per_kilo')}' : base;
    return Opacity(
      opacity: item.status == StoreItemStatus.available ? 1 : 0.5,
      child: SizedBox(
        width: width,
        child: Material(
          type: MaterialType.transparency,
          borderRadius: BorderRadius.circular(AppRadius.lg),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Stack(
                  children: [
                    StoreMenuPicture(
                      url: item.image.url,
                      width: width,
                      height: 116,
                    ),
                    PositionedDirectional(
                      top: AppSpacing.xs,
                      start: AppSpacing.xs,
                      child: StoreDealPercentBadge(percent: deal.percent),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.xs),
                Text(
                  item.name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: AppSpacing.xxs),
                StoreDealPriceLine(
                  price: price,
                  deal: deal,
                  style: theme.textTheme.titleMedium?.copyWith(
                    color: gold,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                Row(
                  children: [
                    Icon(Icons.schedule_outlined, size: 14, color: danger),
                    const SizedBox(width: AppSpacing.xxs),
                    Flexible(
                      child: Text(
                        storeDealLeftText(context, deal),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: danger,
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// What the store chose in the offer window.
typedef StoreDealChoice = ({double price, int days});

/// «ضع الصنف في العروض» (approved look): the offer price with its percent,
/// how long (ready buttons or a number of days), when it ends.
Future<StoreDealChoice?> showStoreDealSheet(
  BuildContext context,
  StoreCatalogItem item,
) {
  return showModalBottomSheet<StoreDealChoice>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => StoreDealSheet(item: item),
  );
}

class StoreDealSheet extends StatefulWidget {
  final StoreCatalogItem item;

  /// Today, for the end date; a test passes its own.
  final DateTime? now;

  const StoreDealSheet({super.key, required this.item, this.now});

  @override
  State<StoreDealSheet> createState() => _StoreDealSheetState();
}

class _StoreDealSheetState extends State<StoreDealSheet> {
  static const _readyDays = [1, 3, 7, 14, 30];

  late final TextEditingController _price = TextEditingController(
    text: widget.item.deal == null
        ? ''
        : storeOrderPrice(widget.item.deal!.price),
  );
  final TextEditingController _days = TextEditingController();
  int? _chosenDays = 7;
  bool _custom = false;

  String t(String key) => AppLocalization.get(context, key);

  @override
  void dispose() {
    _price.dispose();
    _days.dispose();
    super.dispose();
  }

  double? get _priceValue {
    final value = double.tryParse(_price.text.trim());
    if (value == null || value <= 0) return null;
    return (value * 100).round() / 100;
  }

  bool get _priceOk {
    final value = _priceValue;
    return value != null && value < widget.item.price;
  }

  int? get _daysValue {
    if (!_custom) return _chosenDays;
    final value = int.tryParse(_days.text.trim());
    if (value == null || value < 1 || value > StoreCatalogService.maxDealDays) {
      return null;
    }
    return value;
  }

  void _save() {
    final price = _priceValue;
    final days = _daysValue;
    if (price == null || !_priceOk || days == null) return;
    Navigator.pop<StoreDealChoice>(context, (price: price, days: days));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final item = widget.item;
    final price = _priceValue;
    final percent = _priceOk
        ? ((item.price - price!) / item.price * 100).round()
        : null;
    final days = _daysValue;
    final ends = days == null
        ? null
        : (widget.now ?? DateTime.now()).add(Duration(days: days));
    final primary = appToneStyle(context, AppTone.primary);
    final showPriceError = _price.text.trim().isNotEmpty && !_priceOk;
    final showDaysError =
        _custom && _days.text.trim().isNotEmpty && days == null;
    return Padding(
      padding: EdgeInsetsDirectional.only(
        start: AppSpacing.lg,
        end: AppSpacing.lg,
        bottom: MediaQuery.viewInsetsOf(context).bottom + AppSpacing.lg,
      ),
      child: SingleChildScrollView(
        child: Column(
          key: const Key('storeDealSheet'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(t('store_deal_title'), style: theme.textTheme.titleLarge),
            const SizedBox(height: AppSpacing.xxs),
            Text(
              '${item.name} · ${t('store_deal_now_price').replaceAll('{price}', _money(item.price))}',
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: AppSpacing.lg),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: TextField(
                    key: const Key('storeDealPrice'),
                    controller: _price,
                    autofocus: item.deal == null,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    inputFormatters: [
                      const LatinDigitsFormatter(allowDecimal: true),
                      LengthLimitingTextInputFormatter(8),
                    ],
                    decoration: InputDecoration(
                      labelText: t('store_deal_price_label'),
                      suffixText: '₪',
                      errorText: showPriceError
                          ? t(
                              'store_deal_price_error',
                            ).replaceAll('{price}', _money(item.price))
                          : null,
                    ),
                    onChanged: (_) => setState(() {}),
                  ),
                ),
                if (percent != null) ...[
                  const SizedBox(width: AppSpacing.md),
                  Padding(
                    padding: const EdgeInsetsDirectional.only(
                      top: AppSpacing.md,
                    ),
                    child: StoreDealPercentBadge(
                      key: const Key('storeDealPercent'),
                      percent: percent,
                    ),
                  ),
                ],
              ],
            ),
            if (_priceOk) ...[
              const SizedBox(height: AppSpacing.xs),
              Text(
                t('store_deal_price_help')
                    .replaceAll('{old}', _money(item.price))
                    .replaceAll('{new}', _money(price!)),
                style: theme.textTheme.bodySmall,
              ),
            ],
            const SizedBox(height: AppSpacing.lg),
            Text(t('store_deal_days_label'), style: theme.textTheme.titleSmall),
            const SizedBox(height: AppSpacing.sm),
            Wrap(
              spacing: AppSpacing.sm,
              runSpacing: AppSpacing.sm,
              children: [
                for (final value in _readyDays)
                  ChoiceChip(
                    key: Key('storeDealDays-$value'),
                    label: Text(t('store_deal_day_$value')),
                    selected: !_custom && _chosenDays == value,
                    onSelected: (_) => setState(() {
                      _custom = false;
                      _chosenDays = value;
                    }),
                  ),
                ChoiceChip(
                  key: const Key('storeDealDays-custom'),
                  label: Text(t('store_deal_days_custom')),
                  selected: _custom,
                  onSelected: (_) => setState(() => _custom = true),
                ),
              ],
            ),
            if (_custom) ...[
              const SizedBox(height: AppSpacing.md),
              TextField(
                key: const Key('storeDealDaysField'),
                controller: _days,
                autofocus: true,
                keyboardType: TextInputType.number,
                inputFormatters: [
                  const LatinDigitsFormatter(),
                  LengthLimitingTextInputFormatter(2),
                ],
                decoration: InputDecoration(
                  labelText: t('store_deal_days_field'),
                  errorText: showDaysError ? t('store_deal_days_error') : null,
                ),
                onChanged: (_) => setState(() {}),
              ),
            ],
            if (ends != null) ...[
              const SizedBox(height: AppSpacing.md),
              Container(
                key: const Key('storeDealEnds'),
                padding: const EdgeInsetsDirectional.all(AppSpacing.md),
                decoration: BoxDecoration(
                  color: primary.background,
                  borderRadius: BorderRadius.circular(AppRadius.md),
                ),
                child: Row(
                  children: [
                    Icon(Icons.event_outlined, color: primary.foreground),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: Text(
                        t('store_deal_ends').replaceAll(
                          '{date}',
                          storeDealDateText(context, ends),
                        ),
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: primary.foreground,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: AppSpacing.sm),
            Row(
              children: [
                Icon(
                  Icons.bolt_outlined,
                  size: AppSizes.iconSm,
                  color: theme.colorScheme.onSurfaceVariant,
                ),
                const SizedBox(width: AppSpacing.xs),
                Expanded(
                  child: Text(
                    t('store_deal_instant_note'),
                    style: theme.textTheme.bodySmall,
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.lg),
            FilledButton.icon(
              key: const Key('storeDealSave'),
              onPressed: _priceOk && days != null ? _save : null,
              icon: const Icon(Icons.local_offer_outlined),
              label: Text(
                t(item.deal == null ? 'store_deal_start' : 'store_deal_save'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

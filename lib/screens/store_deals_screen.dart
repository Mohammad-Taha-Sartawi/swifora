import 'dart:async';

import 'package:flutter/material.dart';

import '../services/insurance_service.dart';
import '../services/localization_service.dart';
import '../services/socket_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_deal_parts.dart';
import '../widgets/store_menu_parts.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import 'shop_store_screen.dart';

/// «خصومات وعروض المتاجر» (the owner, 2026-12-17; approved look): the items
/// on offer in the customer's governorate, biggest discount first, with
/// the sections that have offers as chips at the top. «أضف» opens the
/// item on its store's page, where it goes into that store's cart.
class StoreDealsScreen extends StatefulWidget {
  final String token;
  final String governorate;
  final String customerPhone;
  final StoreCatalogService? catalogService;
  final StoreService? storeService;
  final StoreOrderService? orderService;
  final InsuranceService? insuranceService;

  const StoreDealsScreen({
    super.key,
    required this.token,
    required this.governorate,
    this.customerPhone = '',
    this.catalogService,
    this.storeService,
    this.orderService,
    this.insuranceService,
  });

  @override
  State<StoreDealsScreen> createState() => _StoreDealsScreenState();
}

class _StoreDealsScreenState extends State<StoreDealsScreen> {
  late final StoreCatalogService _service =
      widget.catalogService ?? StoreCatalogService();
  StoreDeals? _deals;
  String? _error;

  /// The section chip chosen; empty for «الكل».
  String _section = '';

  /// A store opened or closed, or an offer started or ended: seen at once.
  final List<StreamSubscription<void>> _liveSubs = [];

  String t(String key) => AppLocalization.get(context, key);

  @override
  void initState() {
    super.initState();
    _load();
    _liveSubs.addAll([
      SocketService.instance.onStoresChanged.listen((_) => _quietLoad()),
      SocketService.instance.onStoreMenuChanged.listen((_) => _quietLoad()),
    ]);
  }

  @override
  void dispose() {
    for (final sub in _liveSubs) {
      sub.cancel();
    }
    super.dispose();
  }

  void _quietLoad() {
    if (mounted && _deals != null) unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final deals = await _service.deals(
        widget.token,
        governorate: widget.governorate,
      );
      if (!mounted) return;
      setState(() {
        _deals = deals;
        _error = null;
        if (!deals.sections.any((section) => section.id == _section)) {
          _section = '';
        }
      });
    } on StoreRequestException catch (e) {
      if (mounted && _deals == null) setState(() => _error = e.message);
    }
  }

  Future<void> _open(StoreDealRow row) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopStoreScreen(
          token: widget.token,
          store: row.store,
          service: widget.storeService,
          orderService: widget.orderService,
          customerPhone: widget.customerPhone,
          catalogService: _service,
          insuranceService: widget.insuranceService,
          openItemId: row.item.id,
        ),
      ),
    );
    if (mounted) unawaited(_load());
  }

  @override
  Widget build(BuildContext context) {
    final deals = _deals;
    return Scaffold(
      appBar: AppBar(title: Text(t('deals_title'))),
      body: SafeArea(
        child: deals == null
            ? (_error == null
                  ? const AppLoadingState()
                  : AppErrorState(
                      message: _error!,
                      onRetry: () {
                        setState(() => _error = null);
                        _load();
                      },
                    ))
            : deals.deals.isEmpty
            ? AppEmptyState(
                key: const Key('dealsEmpty'),
                icon: Icons.local_offer_outlined,
                title: t('deals_empty_title'),
                message: t('deals_empty_body'),
              )
            : RefreshIndicator(onRefresh: _load, child: _list(deals)),
      ),
    );
  }

  Widget _list(StoreDeals deals) {
    final sectionName = deals.sections
        .where((section) => section.id == _section)
        .firstOrNull
        ?.name;
    final shown = sectionName == null
        ? deals.deals
        : deals.deals
              .where((row) => row.store.sectionName == sectionName)
              .toList();
    return ListView(
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        if (deals.sections.length > 1) ...[
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                ChoiceChip(
                  key: const Key('dealsSection-all'),
                  label: Text('${t('deals_all')} ${deals.count}'),
                  selected: _section.isEmpty,
                  onSelected: (_) => setState(() => _section = ''),
                ),
                for (final section in deals.sections) ...[
                  const SizedBox(width: AppSpacing.sm),
                  ChoiceChip(
                    key: Key('dealsSection-${section.id}'),
                    label: Text('${section.name} ${section.count}'),
                    selected: _section == section.id,
                    onSelected: (_) => setState(() => _section = section.id),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.md),
        ],
        for (final row in shown) ...[
          StoreDealTile(row: row, onAdd: () => _open(row)),
          const SizedBox(height: AppSpacing.sm),
        ],
      ],
    );
  }
}

/// An item on offer (approved look): its picture with the «-40%» badge,
/// its name, its store and whether it is open, the price with the old one
/// struck, how long is left, and «أضف»; a closed store's is faded with
/// «مغلق».
class StoreDealTile extends StatelessWidget {
  final StoreDealRow row;
  final VoidCallback onAdd;

  const StoreDealTile({super.key, required this.row, required this.onAdd});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final item = row.item;
    final deal = item.deal!;
    final open = row.store.open;
    final gold = appToneStyle(context, AppTone.accent).solid;
    final price = '${storeOrderPrice(item.price)} ₪';
    return Opacity(
      opacity: open ? 1 : 0.6,
      child: SwiforaCard(
        key: Key('dealTile-${item.id}'),
        onTap: onAdd,
        padding: const EdgeInsetsDirectional.all(AppSpacing.md),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Stack(
              clipBehavior: Clip.none,
              children: [
                StoreMenuPicture(url: item.image.url),
                PositionedDirectional(
                  top: -6,
                  start: -6,
                  child: StoreDealPercentBadge(percent: deal.percent),
                ),
              ],
            ),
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
                  Row(
                    children: [
                      Icon(
                        Icons.storefront_outlined,
                        size: AppSizes.iconSm,
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                      const SizedBox(width: AppSpacing.xxs),
                      Flexible(
                        child: Text(
                          open
                              ? row.store.name
                              : '${row.store.name} · ${t('deals_store_closed')}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodySmall,
                        ),
                      ),
                    ],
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
                  Text(
                    storeDealLeftText(context, deal),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: appToneStyle(context, AppTone.danger).foreground,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            Align(
              alignment: AlignmentDirectional.center,
              child: open
                  ? FilledButton.icon(
                      key: Key('dealAdd-${item.id}'),
                      onPressed: onAdd,
                      icon: const Icon(Icons.add),
                      label: Text(t('deals_add')),
                    )
                  : OutlinedButton(
                      key: Key('dealClosed-${item.id}'),
                      onPressed: onAdd,
                      child: Text(t('deals_closed')),
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

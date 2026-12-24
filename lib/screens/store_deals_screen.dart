import 'dart:async';

import 'package:flutter/material.dart';

import '../services/insurance_service.dart';
import '../services/localization_service.dart';
import '../services/app_features.dart';
import '../services/socket_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_deal_parts.dart';
import '../widgets/store_hours_view.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/verified_badge.dart';
import 'shop_store_screen.dart';

/// «خصومات وعروض المتاجر» (the owner, 2026-12-17): the items on offer in
/// the customer's governorate, with the sections that have offers as chips
/// at the top. Since 2026-12-22 (the owner's approved look) one card per
/// store with its offers in a row, the biggest discount first and closed
/// stores last; a tap on an offer opens the item on its store's page, where
/// its choices are made and it goes into that store's cart.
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

  /// A store opened or closed, an offer started or ended, or the owner
  /// turned the offers off: seen at once.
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
    AppFeatures.instance.off.addListener(_quietLoad);
  }

  @override
  void dispose() {
    AppFeatures.instance.off.removeListener(_quietLoad);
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

  /// The store's page; with [itemId], that item opened on it.
  Future<void> _open(ShopStore store, {String? itemId}) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopStoreScreen(
          token: widget.token,
          store: store,
          service: widget.storeService,
          orderService: widget.orderService,
          customerPhone: widget.customerPhone,
          catalogService: _service,
          insuranceService: widget.insuranceService,
          openItemId: itemId,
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
        for (final group in storeDealGroups(shown)) ...[
          StoreDealsStoreCard(
            store: group.store,
            items: group.items,
            onOpenStore: () => _open(group.store),
            onOpenItem: (item) => _open(group.store, itemId: item.id),
          ),
          const SizedBox(height: AppSpacing.md),
        ],
      ],
    );
  }
}

/// One store's offers on the deals page.
typedef StoreDealGroup = ({ShopStore store, List<StoreCatalogItem> items});

/// The offers by store (the owner, 2026-12-22: one store's offers together,
/// not mixed with another's): the store with the biggest discount first
/// (the rows come biggest first), each store's items biggest first, and the
/// stores closed now after the open ones.
List<StoreDealGroup> storeDealGroups(List<StoreDealRow> rows) {
  final groups = <StoreDealGroup>[];
  final index = <String, int>{};
  for (final row in rows) {
    final at = index.putIfAbsent(row.store.id, () {
      groups.add((store: row.store, items: <StoreCatalogItem>[]));
      return groups.length - 1;
    });
    groups[at].items.add(row.item);
  }
  return [
    ...groups.where((group) => group.store.open),
    ...groups.where((group) => !group.store.open),
  ];
}

/// A store's card on the deals page (approved look, 2026-12-22): its logo,
/// name and blue badge, «3 عروض · خصم لحد 25%», open or closed (and when it
/// opens), «المتجر ›» to its page, and its offers in a row that scrolls
/// sideways. A tap on an offer opens that item on the store's page. Closed:
/// the card is faded.
class StoreDealsStoreCard extends StatelessWidget {
  final ShopStore store;
  final List<StoreCatalogItem> items;
  final VoidCallback onOpenStore;
  final ValueChanged<StoreCatalogItem> onOpenItem;

  const StoreDealsStoreCard({
    super.key,
    required this.store,
    required this.items,
    required this.onOpenStore,
    required this.onOpenItem,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final top = items.fold<int>(
      0,
      (max, item) => item.deal!.percent > max ? item.deal!.percent : max,
    );
    final danger = appToneStyle(context, AppTone.danger).foreground;
    return Opacity(
      opacity: store.open ? 1 : 0.6,
      child: SwiforaCard(
        key: Key('dealsStore-${store.id}'),
        padding: const EdgeInsetsDirectional.symmetric(vertical: AppSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsetsDirectional.symmetric(
                horizontal: AppSpacing.md,
              ),
              child: Row(
                children: [
                  ShopStoreLogo(
                    url: store.logoUrl,
                    sectionName: store.sectionName,
                    radius: 22,
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                store.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.titleMedium?.copyWith(
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                            if (store.verified) ...[
                              const SizedBox(width: AppSpacing.xxs),
                              const VerifiedBadge(),
                            ],
                          ],
                        ),
                        Row(
                          children: [
                            Icon(
                              Icons.local_offer_outlined,
                              size: 14,
                              color: danger,
                            ),
                            const SizedBox(width: AppSpacing.xxs),
                            Flexible(
                              child: Text(
                                storeDealsCountText(context, items.length, top),
                                key: Key('dealsStoreCount-${store.id}'),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.bodySmall,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: AppSpacing.xxs),
                        Wrap(
                          spacing: AppSpacing.sm,
                          runSpacing: AppSpacing.xxs,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            ShopOpenBadge(open: store.open),
                            if (!store.open)
                              StoreNextOpeningLine(next: store.nextOpening),
                          ],
                        ),
                      ],
                    ),
                  ),
                  TextButton(
                    key: Key('dealsOpenStore-${store.id}'),
                    onPressed: onOpenStore,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(t('deals_open_store')),
                        const Icon(Icons.chevron_right, size: 20),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsetsDirectional.symmetric(
                horizontal: AppSpacing.md,
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final (i, item) in items.indexed) ...[
                    if (i > 0) const SizedBox(width: AppSpacing.sm),
                    StoreDealCard(
                      key: Key('dealCard-${item.id}'),
                      item: item,
                      onTap: () => onOpenItem(item),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

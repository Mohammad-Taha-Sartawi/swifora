import 'dart:async';

import 'package:flutter/material.dart';

import '../services/socket_service.dart';
import '../services/list_screen_navigation.dart';
import '../services/api_config.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/store_catalog_service.dart'
    show StoreDealRow, StoreItemStatus;
import '../services/store_order_service.dart' show storeOrderPrice;
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_identity.dart';
import '../widgets/store_menu_parts.dart' show StoreMenuPicture;
import '../widgets/store_section_visual.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/sized_picture.dart';
import 'shop_store_screen.dart';
import 'shop_stores_screen.dart';

/// The customer's تسوّق: the store sections set in the dashboard
/// (restaurants, supermarkets...). A section opens its stores.
///
/// The search box finds the sections that fit what is typed and, from two
/// letters, the stores named like it in every section and governorate
/// (the owner, 2026-12-12); a store found opens as from its section.
/// Clearing the box shows the sections again.
class ShopSectionsScreen extends StatefulWidget {
  final String token;

  /// The customer's governorate: where each section's list starts.
  final String governorate;
  final StoreService? service;
  final Future<List<GovernorateOption>> Function()? loadGovernorates;

  /// The customer's number, for the order form.
  final String customerPhone;

  const ShopSectionsScreen({
    super.key,
    required this.token,
    required this.governorate,
    this.service,
    this.loadGovernorates,
    this.customerPhone = '',
  });

  @override
  State<ShopSectionsScreen> createState() => _ShopSectionsScreenState();
}

class _ShopSectionsScreenState extends State<ShopSectionsScreen>
    with ListScreenNavigation {
  @override
  String get listScreenTag => 'shop:sections';

  late final StoreService _service = widget.service ?? StoreService();
  List<StoreSection>? _sections;
  String? _error;
  final _searchController = TextEditingController();
  String _search = '';

  // The stores found by name (from two letters), a page at a time.
  Timer? _debounce;
  List<ShopStore> _found = const [];

  /// The items named like the search (its first page only).
  List<StoreDealRow> _foundItems = const [];
  bool _finding = false;
  bool _findingMore = false;
  String? _findError;
  int _foundPage = 1;
  bool _foundMore = false;

  /// Only the latest search's answer is shown.
  int _findRequest = 0;

  static const _searchDelay = Duration(milliseconds: 350);

  /// A store opened or closed: the stores found are read again at once.
  StreamSubscription<void>? _storesChangedSub;

  @override
  void initState() {
    super.initState();
    _load();
    _storesChangedSub = SocketService.instance.onStoresChanged.listen(
      (_) => unawaited(_findQuietly()),
    );
  }

  @override
  void dispose() {
    _storesChangedSub?.cancel();
    _debounce?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  String get _query => _search.trim();

  bool get _searchingStores =>
      _query.characters.length >= StoreService.minSearchLength;

  void _onSearchChanged(String value) {
    _debounce?.cancel();
    setState(() {
      _search = value;
      if (_searchingStores) {
        // Waiting for the customer to stop typing shows as loading.
        _finding = true;
        _findError = null;
      }
    });
    if (_searchingStores) {
      _debounce = Timer(_searchDelay, _findStores);
    } else {
      _forgetStores();
    }
  }

  void _clearSearch() {
    _debounce?.cancel();
    _searchController.clear();
    setState(() => _search = '');
    _forgetStores();
  }

  void _forgetStores() {
    _findRequest++;
    setState(() {
      _found = const [];
      _foundItems = const [];
      _finding = false;
      _findingMore = false;
      _findError = null;
      _foundMore = false;
    });
  }

  Future<void> _findStores() async {
    _debounce?.cancel();
    if (!_searchingStores) return;
    final request = ++_findRequest;
    setState(() {
      _finding = true;
      _findingMore = false;
      _findError = null;
    });
    try {
      final page = await _service.search(
        token: widget.token,
        search: _query,
        governorate: widget.governorate,
      );
      if (!mounted || request != _findRequest) return;
      setState(() {
        _found = page.stores;
        _foundItems = page.items;
        _foundPage = page.page;
        _foundMore = page.hasMore;
        _finding = false;
      });
    } on StoreRequestException catch (e) {
      if (!mounted || request != _findRequest) return;
      setState(() {
        _findError = e.message;
        _finding = false;
      });
    }
  }

  /// The stores found, read again without the loading circle.
  Future<void> _findQuietly() async {
    if (!_searchingStores || _finding || _findingMore) return;
    final request = ++_findRequest;
    final pages = _foundPage < 1 ? 1 : _foundPage;
    try {
      final stores = <ShopStore>[];
      var items = _foundItems;
      var last = 1;
      var more = false;
      for (var page = 1; page <= pages; page++) {
        final result = await _service.search(
          token: widget.token,
          search: _query,
          page: page,
          governorate: widget.governorate,
        );
        stores.addAll(result.stores);
        if (page == 1) items = result.items;
        last = result.page;
        more = result.hasMore;
        if (!more) break;
      }
      if (!mounted || request != _findRequest) return;
      setState(() {
        _found = stores;
        _foundItems = items;
        _foundPage = last;
        _foundMore = more;
      });
    } on StoreRequestException catch (_) {
      // What is shown stays.
    }
  }

  Future<void> _findMoreStores() async {
    if (_findingMore) return;
    final request = _findRequest;
    setState(() => _findingMore = true);
    try {
      final page = await _service.search(
        token: widget.token,
        search: _query,
        page: _foundPage + 1,
      );
      if (!mounted || request != _findRequest) return;
      setState(() {
        _found = [..._found, ...page.stores];
        _foundPage = page.page;
        _foundMore = page.hasMore;
      });
    } on StoreRequestException catch (_) {
      // The button stays; another tap tries again.
    } finally {
      if (mounted && request == _findRequest) {
        setState(() => _findingMore = false);
      }
    }
  }

  Future<void> _refresh() async {
    await Future.wait([_load(), if (_searchingStores) _findStores()]);
  }

  void _openStore(ShopStore store, {String? itemId}) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopStoreScreen(
          token: widget.token,
          store: store,
          service: _service,
          customerPhone: widget.customerPhone,
          openItemId: itemId,
        ),
      ),
    );
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final sections = await _service.sections();
      if (mounted) setState(() => _sections = sections);
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  void _open(StoreSection section) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopStoresScreen(
          token: widget.token,
          section: section,
          governorate: widget.governorate,
          service: _service,
          loadGovernorates: widget.loadGovernorates,
          customerPhone: widget.customerPhone,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    return Scaffold(
      appBar: AppBar(title: Text(AppLocalization.get(context, 'shop_title'))),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) {
    final sections = _sections;
    if (sections == null && _error != null) {
      return AppErrorState(message: _error!, onRetry: _load);
    }
    if (sections == null) return const AppLoadingState();
    if (sections.isEmpty) {
      return AppEmptyState(
        icon: Icons.storefront_outlined,
        title: AppLocalization.get(context, 'shop_no_sections'),
      );
    }
    final shown = sections
        .where((section) => StoreSectionVisual.matches(section.name, _search))
        .toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _searchBox(context),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _refresh,
            child: _searchingStores
                ? _searchResults(context, shown)
                : shown.isEmpty
                ? _noMatch(context)
                : GridView.builder(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsetsDirectional.fromSTEB(
                      AppSpacing.lg,
                      AppSpacing.sm,
                      AppSpacing.lg,
                      AppSpacing.lg,
                    ),
                    gridDelegate: _sectionGrid,
                    itemCount: shown.length,
                    itemBuilder: (context, index) => _SectionTile(
                      section: shown[index],
                      onTap: () => _open(shown[index]),
                    ),
                  ),
          ),
        ),
      ],
    );
  }

  static const _sectionGrid = SliverGridDelegateWithMaxCrossAxisExtent(
    maxCrossAxisExtent: 220,
    mainAxisSpacing: AppSpacing.md,
    crossAxisSpacing: AppSpacing.md,
    childAspectRatio: 1.05,
  );

  /// From two letters: the sections that fit (if any), then the stores
  /// named like it in every section, with their loading, empty and error
  /// states.
  Widget _searchResults(BuildContext context, List<StoreSection> sections) {
    const sidePadding = EdgeInsetsDirectional.symmetric(
      horizontal: AppSpacing.lg,
    );
    final storesFound = !_finding && _findError == null && _found.isNotEmpty;
    final itemsFound =
        !_finding && _findError == null && _foundItems.isNotEmpty;
    return CustomScrollView(
      key: const Key('shopSearchResults'),
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        if (sections.isNotEmpty) ...[
          _heading(context, 'shop_search_sections', 'shopSearchSectionsTitle'),
          SliverPadding(
            padding: sidePadding,
            sliver: SliverGrid.builder(
              gridDelegate: _sectionGrid,
              itemCount: sections.length,
              itemBuilder: (context, index) => _SectionTile(
                section: sections[index],
                onTap: () => _open(sections[index]),
              ),
            ),
          ),
        ] else if (!storesFound && !itemsFound)
          SliverToBoxAdapter(child: _noMatchLine(context)),
        if (itemsFound) ...[
          _heading(context, 'shop_search_items', 'shopSearchItemsTitle'),
          SliverPadding(
            padding: sidePadding,
            sliver: SliverList.separated(
              itemCount: _foundItems.length,
              separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.sm),
              itemBuilder: (context, index) {
                final row = _foundItems[index];
                return _FoundItemTile(
                  row: row,
                  onTap: () => _openStore(row.store, itemId: row.item.id),
                );
              },
            ),
          ),
        ],
        if (!itemsFound || storesFound || _found.isNotEmpty)
          _heading(context, 'shop_search_stores', 'shopSearchStoresTitle'),
        if (_finding)
          const SliverToBoxAdapter(
            child: AppLoadingState(key: Key('shopSearchLoading')),
          )
        else if (_findError != null)
          SliverFillRemaining(
            hasScrollBody: false,
            child: AppErrorState(
              key: const Key('shopSearchError'),
              message: _findError!,
              onRetry: _findStores,
            ),
          )
        else if (_found.isEmpty && itemsFound)
          const SliverToBoxAdapter(child: SizedBox(height: AppSpacing.xl))
        else if (_found.isEmpty)
          SliverFillRemaining(
            hasScrollBody: false,
            child: AppEmptyState(
              key: const Key('shopSearchEmpty'),
              icon: Icons.storefront_outlined,
              title: AppLocalization.get(context, 'shop_search_no_stores'),
            ),
          )
        else
          SliverPadding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              AppSpacing.lg,
              0,
              AppSpacing.lg,
              AppSpacing.xl,
            ),
            sliver: SliverList.separated(
              itemCount: _found.length + (_foundMore ? 1 : 0),
              separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.md),
              itemBuilder: (context, index) {
                if (index == _found.length) {
                  return Center(
                    child: _findingMore
                        ? const Padding(
                            padding: EdgeInsets.all(AppSpacing.md),
                            child: CircularProgressIndicator(),
                          )
                        : OutlinedButton(
                            key: const Key('shopSearchMore'),
                            onPressed: _findMoreStores,
                            child: Text(
                              AppLocalization.get(context, 'shop_more'),
                            ),
                          ),
                  );
                }
                final store = _found[index];
                return _FoundStoreTile(
                  store: store,
                  onTap: () => _openStore(store),
                );
              },
            ),
          ),
      ],
    );
  }

  Widget _heading(BuildContext context, String textKey, String key) {
    final theme = Theme.of(context);
    return SliverPadding(
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        AppSpacing.md,
        AppSpacing.lg,
        AppSpacing.sm,
      ),
      sliver: SliverToBoxAdapter(
        child: Semantics(
          header: true,
          child: Text(
            AppLocalization.get(context, textKey),
            key: Key(key),
            style: theme.textTheme.titleSmall?.copyWith(
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
      ),
    );
  }

  /// What the search is for, then the box: a section's name or what the
  /// customer wants to buy ("دواء" shows صيدليات).
  Widget _searchBox(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        AppSpacing.md,
        AppSpacing.lg,
        AppSpacing.xs,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            AppLocalization.get(context, 'shop_sections_search_intro'),
            key: const Key('shopSectionSearchIntro'),
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          TextField(
            key: const Key('shopSectionSearch'),
            controller: _searchController,
            textInputAction: TextInputAction.search,
            onChanged: _onSearchChanged,
            onSubmitted: (_) {
              if (_searchingStores) _findStores();
            },
            decoration: InputDecoration(
              prefixIcon: const Icon(Icons.search),
              hintText: AppLocalization.get(
                context,
                'shop_sections_search_hint',
              ),
              suffixIcon: _search.isEmpty
                  ? null
                  : IconButton(
                      key: const Key('shopSectionSearchClear'),
                      tooltip: AppLocalization.get(
                        context,
                        'shop_clear_search',
                      ),
                      icon: const Icon(Icons.close),
                      onPressed: _clearSearch,
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _noMatch(BuildContext context) => ListView(
    physics: const AlwaysScrollableScrollPhysics(),
    padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
    children: [
      const SizedBox(height: AppSpacing.xl),
      Icon(
        Icons.search_off,
        size: 48,
        color: Theme.of(context).colorScheme.onSurfaceVariant,
      ),
      const SizedBox(height: AppSpacing.md),
      _noMatchText(context),
    ],
  );

  /// Above the stores found: no section fits (a line, not a page).
  Widget _noMatchLine(BuildContext context) => Padding(
    padding: const EdgeInsetsDirectional.fromSTEB(
      AppSpacing.lg,
      AppSpacing.md,
      AppSpacing.lg,
      0,
    ),
    child: _noMatchText(context),
  );

  Widget _noMatchText(BuildContext context) => Text(
    AppLocalization.get(
      context,
      'shop_sections_no_match',
    ).replaceAll('{q}', _search.trim()),
    key: const Key('shopSectionNoMatch'),
    textAlign: TextAlign.center,
    style: Theme.of(context).textTheme.bodyLarge,
  );
}

/// A store found by the search: as in its section's list, with the
/// section's name, since the results come from every section.
/// An item the search found: its picture, name, its store (and «مغلق
/// الآن» when closed), the price (the old one struck while on offer) and
/// «نفد» when sold out. Opens its store with the item open.
class _FoundItemTile extends StatelessWidget {
  final StoreDealRow row;
  final VoidCallback onTap;

  const _FoundItemTile({required this.row, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final item = row.item;
    final store = row.store;
    final soldOut = item.status != StoreItemStatus.available;
    final dimmed = soldOut || !store.open;
    final deal = item.deal;
    return Opacity(
      opacity: dimmed ? 0.6 : 1,
      child: SwiforaCard(
        key: Key('shopSearchItem:${item.id}'),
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
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xxs),
                  Row(
                    children: [
                      Icon(
                        Icons.storefront_outlined,
                        size: 14,
                        color: scheme.onSurfaceVariant,
                      ),
                      const SizedBox(width: AppSpacing.xxs),
                      Flexible(
                        child: Text(
                          [
                            store.name,
                            if (store.area.trim().isNotEmpty) store.area,
                            if (!store.open) t('deals_store_closed'),
                          ].join(' · '),
                          key: Key('shopSearchItemStore:${item.id}'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  '${storeOrderPrice(item.price)} ₪',
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: scheme.primary,
                  ),
                ),
                if (deal != null)
                  Text(
                    '${storeOrderPrice(deal.listPrice)} ₪',
                    style: theme.textTheme.bodySmall?.copyWith(
                      decoration: TextDecoration.lineThrough,
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                if (soldOut)
                  Text(
                    t('shop_search_sold_out'),
                    key: Key('shopSearchItemSoldOut:${item.id}'),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: scheme.error,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _FoundStoreTile extends StatelessWidget {
  final ShopStore store;
  final VoidCallback onTap;

  const _FoundStoreTile({required this.store, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final place = shopStorePlace(context, store);
    final where = [
      store.sectionName,
      place,
    ].where((part) => part.trim().isNotEmpty).join(' · ');
    return SwiforaCard(
      key: Key('shopSearchStore:${store.id}'),
      onTap: onTap,
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      child: Row(
        children: [
          ShopStoreLogo(sectionName: store.sectionName),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: StoreNameWithBadge(
                          name: store.name,
                          verified: store.verified,
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    ShopOpenBadge(open: store.open),
                  ],
                ),
                const SizedBox(height: AppSpacing.xxs),
                StoreRatingLine(rating: store.rating),
                if (where.isNotEmpty) ...[
                  const SizedBox(height: AppSpacing.xxs),
                  Row(
                    children: [
                      Icon(
                        Icons.storefront_outlined,
                        size: 14,
                        color: scheme.onSurfaceVariant,
                      ),
                      const SizedBox(width: AppSpacing.xxs),
                      Expanded(
                        child: Text(
                          where,
                          key: Key('shopSearchStoreWhere:${store.id}'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodySmall,
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: AppSpacing.xs),
          Icon(Icons.chevron_right, color: scheme.onSurfaceVariant),
        ],
      ),
    );
  }
}

class _SectionTile extends StatelessWidget {
  final StoreSection section;
  final VoidCallback onTap;

  const _SectionTile({required this.section, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final visual = StoreSectionVisual.forName(section.name);
    final tone = appToneStyle(context, visual.tone);
    final count = storeSectionCountText(context, section.storesCount);
    final icon = Container(
      key: Key('shopSectionIcon:${section.id}'),
      width: 56,
      height: 56,
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.lg),
      ),
      child: Icon(visual.icon, size: 28, color: tone.foreground),
    );
    return Semantics(
      button: true,
      label: '${section.name}, $count',
      excludeSemantics: true,
      onTap: onTap,
      child: SwiforaCard(
        key: Key('shopSection:${section.id}'),
        onTap: onTap,
        padding: const EdgeInsetsDirectional.all(AppSpacing.md),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Expanded(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(AppRadius.lg),
                child: section.imageUrl.isEmpty
                    ? Center(child: icon)
                    : LayoutBuilder(
                        builder: (context, box) => Image(
                          image: sizedPicture(
                            context,
                            NetworkImage(
                              ApiConfig.resolveMediaUrl(section.imageUrl),
                            ),
                            width: box.maxWidth,
                            height: box.maxHeight,
                          ),
                          fit: BoxFit.cover,
                          width: double.infinity,
                          gaplessPlayback: true,
                          errorBuilder: (_, _, _) => Center(child: icon),
                        ),
                      ),
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              section.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.center,
              style: theme.textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              count,
              key: Key('shopSectionCount:${section.id}'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.center,
              style: theme.textTheme.bodySmall?.copyWith(
                color: section.storesCount > 0
                    ? tone.foreground
                    : scheme.onSurfaceVariant,
                fontWeight: FontWeight.w700,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

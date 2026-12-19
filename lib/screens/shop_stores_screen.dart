import 'dart:async';

import 'package:flutter/material.dart';

import '../services/socket_service.dart';
import '../services/list_screen_navigation.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/store_hours_view.dart';
import '../widgets/store_identity.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/ui/app_state_views.dart';
import 'shop_store_screen.dart';

/// The stores of one section in تسوّق. It starts with the customer's
/// governorate, which they can change; a search by name looks in every
/// governorate. Open stores come first.
class ShopStoresScreen extends StatefulWidget {
  final String token;
  final StoreSection section;

  /// The customer's governorate: where the list starts.
  final String governorate;
  final StoreService? service;
  final Future<List<GovernorateOption>> Function()? loadGovernorates;

  /// The customer's number, for the order form.
  final String customerPhone;

  const ShopStoresScreen({
    super.key,
    required this.token,
    required this.section,
    required this.governorate,
    this.service,
    this.loadGovernorates,
    this.customerPhone = '',
  });

  @override
  State<ShopStoresScreen> createState() => _ShopStoresScreenState();
}

class _ShopStoresScreenState extends State<ShopStoresScreen>
    with ListScreenNavigation {
  @override
  String get listScreenTag => 'shop:stores';

  late final StoreService _service = widget.service ?? StoreService();
  late String _governorate = widget.governorate.trim();
  final _search = TextEditingController();
  Timer? _debounce;
  List<GovernorateOption> _governorates = const [];

  List<ShopStore> _stores = const [];
  int _page = 1;
  bool _hasMore = false;
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;

  /// Only the latest request's answer is shown.
  int _request = 0;

  /// A store opened or closed: the list is read again at once.
  StreamSubscription<void>? _storesChangedSub;

  @override
  void initState() {
    super.initState();
    _load();
    _storesChangedSub = SocketService.instance.onStoresChanged.listen(
      (_) => unawaited(_reloadQuietly()),
    );
    (widget.loadGovernorates ?? LocationCatalog.load)().then((list) {
      if (mounted) setState(() => _governorates = list);
    }, onError: (Object _) {});
  }

  @override
  void dispose() {
    _storesChangedSub?.cancel();
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  bool get _searching => _search.text.trim().isNotEmpty;

  Future<void> _load() async {
    final request = ++_request;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final page = await _service.browse(
        token: widget.token,
        sectionId: widget.section.id,
        governorate: _governorate,
        search: _search.text,
      );
      if (!mounted || request != _request) return;
      setState(() {
        _stores = page.stores;
        _page = page.page;
        _hasMore = page.hasMore;
        _loading = false;
      });
    } on StoreRequestException catch (e) {
      if (!mounted || request != _request) return;
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  /// The pages shown, read again without the loading circle (a store
  /// opened or closed while the customer looks at the list).
  Future<void> _reloadQuietly() async {
    if (_loading || _loadingMore || _error != null) return;
    final request = ++_request;
    final pages = _page < 1 ? 1 : _page;
    try {
      final stores = <ShopStore>[];
      var last = 1;
      var hasMore = false;
      for (var page = 1; page <= pages; page++) {
        final result = await _service.browse(
          token: widget.token,
          sectionId: widget.section.id,
          governorate: _governorate,
          search: _search.text,
          page: page,
        );
        stores.addAll(result.stores);
        last = result.page;
        hasMore = result.hasMore;
        if (!hasMore) break;
      }
      if (!mounted || request != _request) return;
      setState(() {
        _stores = stores;
        _page = last;
        _hasMore = hasMore;
      });
    } on StoreRequestException catch (_) {
      // The list shown stays; the next change or a pull tries again.
    }
  }

  Future<void> _more() async {
    if (_loadingMore) return;
    final request = _request;
    setState(() => _loadingMore = true);
    try {
      final page = await _service.browse(
        token: widget.token,
        sectionId: widget.section.id,
        governorate: _governorate,
        search: _search.text,
        page: _page + 1,
      );
      if (!mounted || request != _request) return;
      setState(() {
        _stores = [..._stores, ...page.stores];
        _page = page.page;
        _hasMore = page.hasMore;
      });
    } on StoreRequestException catch (_) {
      // The button stays; another tap tries again.
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  void _onSearchChanged(String _) {
    setState(() {});
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), _load);
  }

  void _clearSearch() {
    _debounce?.cancel();
    _search.clear();
    _load();
  }

  void _chooseGovernorate(String? value) {
    if (value == null || value == _governorate) return;
    setState(() => _governorate = value);
    _load();
  }

  void _openStore(ShopStore store) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopStoreScreen(
          token: widget.token,
          store: store,
          service: _service,
          customerPhone: widget.customerPhone,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    return Scaffold(
      appBar: AppBar(title: Text(widget.section.name)),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(
                AppSpacing.lg,
                AppSpacing.md,
                AppSpacing.lg,
                AppSpacing.sm,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    key: const Key('shopSearchField'),
                    controller: _search,
                    onChanged: _onSearchChanged,
                    textInputAction: TextInputAction.search,
                    onSubmitted: (_) {
                      _debounce?.cancel();
                      _load();
                    },
                    decoration: InputDecoration(
                      hintText: AppLocalization.get(
                        context,
                        'shop_search_hint',
                      ),
                      prefixIcon: const Icon(Icons.search),
                      suffixIcon: _searching
                          ? IconButton(
                              key: const Key('shopSearchClear'),
                              tooltip: AppLocalization.get(
                                context,
                                'shop_clear_search',
                              ),
                              icon: const Icon(Icons.close),
                              onPressed: _clearSearch,
                            )
                          : null,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.sm),
                  if (_searching)
                    Text(
                      AppLocalization.get(context, 'shop_search_everywhere'),
                      style: Theme.of(context).textTheme.bodySmall,
                    )
                  else
                    _governorateField(context),
                ],
              ),
            ),
            Expanded(child: _list(context)),
          ],
        ),
      ),
    );
  }

  Widget _governorateField(BuildContext context) {
    final arabic = LocationCatalog.isArabic(context);
    final values = <String, String>{
      '': AppLocalization.get(context, 'shop_all_governorates'),
      for (final option in _governorates)
        option.name: arabic ? option.nativeName : option.displayName,
    };
    // Before the list arrives (or if it fails) the customer's own still shows.
    if (_governorate.isNotEmpty && !values.containsKey(_governorate)) {
      values[_governorate] = LocationCatalog.localize(context, _governorate);
    }
    return DropdownButtonFormField<String>(
      key: const Key('shopGovernorateField'),
      initialValue: _governorate,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: AppLocalization.get(context, 'shop_governorate'),
        prefixIcon: const Icon(Icons.location_city_outlined),
      ),
      items: [
        for (final entry in values.entries)
          DropdownMenuItem(value: entry.key, child: Text(entry.value)),
      ],
      onChanged: _chooseGovernorate,
    );
  }

  Widget _list(BuildContext context) {
    if (_loading) return const AppLoadingState();
    if (_error != null) return AppErrorState(message: _error!, onRetry: _load);
    if (_stores.isEmpty) {
      return AppEmptyState(
        icon: Icons.storefront_outlined,
        title: AppLocalization.get(
          context,
          _searching ? 'shop_no_results' : 'shop_no_stores',
        ),
        message: _searching
            ? null
            : AppLocalization.get(context, 'shop_no_stores_hint'),
      );
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsetsDirectional.fromSTEB(
          AppSpacing.lg,
          AppSpacing.sm,
          AppSpacing.lg,
          AppSpacing.xl,
        ),
        itemCount: _stores.length + (_hasMore ? 1 : 0),
        separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.md),
        itemBuilder: (context, index) {
          if (index == _stores.length) {
            return Center(
              child: _loadingMore
                  ? const Padding(
                      padding: EdgeInsets.all(AppSpacing.md),
                      child: CircularProgressIndicator(),
                    )
                  : OutlinedButton(
                      key: const Key('shopMoreButton'),
                      onPressed: _more,
                      child: Text(AppLocalization.get(context, 'shop_more')),
                    ),
            );
          }
          return _ShopStoreTile(
            store: _stores[index],
            onTap: () => _openStore(_stores[index]),
          );
        },
      ),
    );
  }
}

class _ShopStoreTile extends StatelessWidget {
  final ShopStore store;
  final VoidCallback onTap;

  const _ShopStoreTile({required this.store, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final place = shopStorePlace(context, store);
    return SwiforaCard(
      key: Key('shopStore:${store.id}'),
      onTap: onTap,
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      child: Row(
        children: [
          // Before it is opened, only the store's profile photo
          // (the owner, 2026-12-16).
          ShopStoreLogo(sectionName: store.sectionName, url: store.logoUrl),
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
                // Closed: when its hours say it opens next.
                if (!store.open && store.nextOpening != null) ...[
                  const SizedBox(height: AppSpacing.xxs),
                  StoreNextOpeningLine(
                    key: Key('shopStoreNextOpening:${store.id}'),
                    next: store.nextOpening,
                  ),
                ],
                if (place.isNotEmpty) ...[
                  const SizedBox(height: AppSpacing.xxs),
                  Row(
                    children: [
                      Icon(
                        Icons.place_outlined,
                        size: 14,
                        color: scheme.onSurfaceVariant,
                      ),
                      const SizedBox(width: AppSpacing.xxs),
                      Expanded(
                        child: Text(
                          place,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodySmall,
                        ),
                      ),
                    ],
                  ),
                ],
                if (store.description.isNotEmpty) ...[
                  const SizedBox(height: AppSpacing.xxs),
                  Text(
                    store.description,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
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

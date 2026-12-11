import 'package:flutter/material.dart';

import '../services/list_screen_navigation.dart';
import '../services/api_config.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_section_visual.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import 'shop_stores_screen.dart';

/// The customer's تسوّق: the store sections set in the dashboard
/// (restaurants, supermarkets...). A section opens its stores.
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

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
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
            onRefresh: _load,
            child: shown.isEmpty
                ? _noMatch(context)
                : GridView.builder(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsetsDirectional.fromSTEB(
                      AppSpacing.lg,
                      AppSpacing.sm,
                      AppSpacing.lg,
                      AppSpacing.lg,
                    ),
                    gridDelegate:
                        const SliverGridDelegateWithMaxCrossAxisExtent(
                          maxCrossAxisExtent: 220,
                          mainAxisSpacing: AppSpacing.md,
                          crossAxisSpacing: AppSpacing.md,
                          childAspectRatio: 0.9,
                        ),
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
            onChanged: (value) => setState(() => _search = value),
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
                      onPressed: () {
                        _searchController.clear();
                        setState(() => _search = '');
                      },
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
      Text(
        AppLocalization.get(
          context,
          'shop_sections_no_match',
        ).replaceAll('{q}', _search.trim()),
        key: const Key('shopSectionNoMatch'),
        textAlign: TextAlign.center,
        style: Theme.of(context).textTheme.bodyLarge,
      ),
    ],
  );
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
      width: 64,
      height: 64,
      decoration: BoxDecoration(
        color: tone.background,
        shape: BoxShape.circle,
        border: Border.all(color: tone.border),
      ),
      child: Icon(visual.icon, size: 34, color: tone.foreground),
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
                    : Image.network(
                        ApiConfig.resolveMediaUrl(section.imageUrl),
                        fit: BoxFit.cover,
                        width: double.infinity,
                        errorBuilder: (_, _, _) => Center(child: icon),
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

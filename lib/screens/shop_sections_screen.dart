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

  @override
  void initState() {
    super.initState();
    _load();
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
    return RefreshIndicator(
      onRefresh: _load,
      child: GridView.builder(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
          maxCrossAxisExtent: 220,
          mainAxisSpacing: AppSpacing.md,
          crossAxisSpacing: AppSpacing.md,
          childAspectRatio: 0.9,
        ),
        itemCount: sections.length,
        itemBuilder: (context, index) => _SectionTile(
          section: sections[index],
          onTap: () => _open(sections[index]),
        ),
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

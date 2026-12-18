import 'package:flutter/material.dart';

import '../screens/shop_store_screen.dart';
import '../services/localization_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import 'brand/swifora_brand.dart';

/// «متاجري المفضلة» on the customer's home (the owner, 2026-12-18): the
/// stores they marked with ♡, newest first, as round photos with their
/// names; a closed one says so. A tap opens the store.
class FavoriteStoresRow extends StatelessWidget {
  final List<ShopStore> stores;
  final ValueChanged<ShopStore> onOpen;

  const FavoriteStoresRow({
    super.key,
    required this.stores,
    required this.onOpen,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    return SwiforaCard(
      key: const Key('favoriteStoresRow'),
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        AppSpacing.md,
        AppSpacing.lg,
        AppSpacing.md,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.favorite_rounded, size: 20, color: scheme.error),
              const SizedBox(width: AppSpacing.xs),
              Expanded(
                child: Text(
                  t('store_favorites_title'),
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Text('${stores.length}', style: theme.textTheme.bodyMedium),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          SizedBox(
            height: 112,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: stores.length,
              separatorBuilder: (_, _) => const SizedBox(width: AppSpacing.sm),
              itemBuilder: (context, index) {
                final store = stores[index];
                return SizedBox(
                  width: 76,
                  child: InkWell(
                    key: Key('favoriteStore-${store.id}'),
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    onTap: () => onOpen(store),
                    child: Column(
                      children: [
                        Opacity(
                          opacity: store.open ? 1 : 0.6,
                          child: ShopStoreLogo(
                            sectionName: store.sectionName,
                            url: store.logoUrl,
                            radius: 28,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.xxs),
                        Text(
                          store.name,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodySmall?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        if (!store.open)
                          Text(
                            t('store_closed_short'),
                            style: theme.textTheme.labelSmall?.copyWith(
                              color: scheme.onSurfaceVariant,
                            ),
                          ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

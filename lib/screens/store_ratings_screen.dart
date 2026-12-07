import 'package:flutter/material.dart';

import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_state_views.dart';
import 'shop_store_screen.dart';

/// The store's ratings (docs/stores/requirements.md, "The store's
/// screens", 7): its average, how many customers gave each star, and their
/// stars and comments, newest first.
class StoreRatingsScreen extends StatefulWidget {
  final String token;
  final StoreService? service;

  const StoreRatingsScreen({super.key, required this.token, this.service});

  @override
  State<StoreRatingsScreen> createState() => _StoreRatingsScreenState();
}

class _StoreRatingsScreenState extends State<StoreRatingsScreen> {
  late final StoreService _service = widget.service ?? StoreService();
  StoreRatings? _ratings;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final ratings = await _service.myRatings(widget.token);
      if (mounted) {
        setState(() {
          _ratings = ratings;
          _error = null;
        });
      }
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ratings = _ratings;
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_ratings_title')),
      ),
      body: SafeArea(
        child: ratings == null
            ? (_error != null
                  ? AppErrorState(message: _error!, onRetry: _load)
                  : const AppLoadingState())
            : RefreshIndicator(onRefresh: _load, child: _body(ratings)),
      ),
    );
  }

  Widget _body(StoreRatings ratings) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    if (ratings.count == 0) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          const SizedBox(height: AppSpacing.xxxl),
          AppEmptyState(
            icon: Icons.star_outline_rounded,
            title: t('store_ratings_empty_title'),
            message: t('store_ratings_empty_body'),
          ),
        ],
      );
    }
    final most = ratings.stars.values.fold<int>(0, (a, b) => a > b ? a : b);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
            child: Column(
              children: [
                Text(
                  ratings.average.toStringAsFixed(1),
                  key: const Key('storeRatingsAverage'),
                  style: theme.textTheme.displaySmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
                StoreRatingStars(value: ratings.average.round(), size: 24),
                const SizedBox(height: AppSpacing.xs),
                Text(
                  t('store_rating_count').replaceAll('{n}', '${ratings.count}'),
                ),
                const SizedBox(height: AppSpacing.md),
                for (final star in const [5, 4, 3, 2, 1])
                  Padding(
                    padding: const EdgeInsetsDirectional.only(
                      bottom: AppSpacing.xxs,
                    ),
                    child: Row(
                      children: [
                        SizedBox(width: 28, child: Text('$star★')),
                        Expanded(
                          child: LinearProgressIndicator(
                            value: most == 0
                                ? 0
                                : (ratings.stars[star] ?? 0) / most,
                            minHeight: 8,
                            borderRadius: BorderRadius.circular(AppRadius.pill),
                          ),
                        ),
                        SizedBox(
                          width: 36,
                          child: Text(
                            '${ratings.stars[star] ?? 0}',
                            textAlign: TextAlign.end,
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        for (final entry in ratings.ratings)
          Card(
            key: Key('storeRating-${entry.id}'),
            child: ListTile(
              title: Row(
                children: [
                  StoreRatingStars(value: entry.rating, size: 18),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Text(
                      entry.customerName.isEmpty
                          ? t('store_order_customer')
                          : entry.customerName,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
              subtitle: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (entry.comment.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.xs),
                    Text(entry.comment),
                  ],
                  if (entry.createdAt != null) ...[
                    const SizedBox(height: AppSpacing.xs),
                    Text(
                      formatDisplayDateTime(entry.createdAt!),
                      style: theme.textTheme.bodySmall,
                    ),
                  ],
                ],
              ),
            ),
          ),
      ],
    );
  }
}

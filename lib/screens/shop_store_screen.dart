import 'package:flutter/material.dart';

import '../services/list_screen_navigation.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_hours_view.dart';
import '../widgets/store_identity.dart';
import '../widgets/store_section_visual.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/directions_button.dart';
import 'order_chat_screen.dart';
import 'store_order_form_screen.dart';
import 'store_order_screen.dart';

/// A store in a circle: its section's icon, in the section's colour, as on
/// the تسوّق page. A store has no picture (the owner, 2026-12-08); without
/// a known section it is the plain store icon.
class ShopStoreLogo extends StatelessWidget {
  final String sectionName;
  final double radius;

  const ShopStoreLogo({super.key, this.sectionName = '', this.radius = 28});

  @override
  Widget build(BuildContext context) {
    final visual = StoreSectionVisual.forName(sectionName);
    final tone = appToneStyle(context, visual.tone);
    return Container(
      width: radius * 2,
      height: radius * 2,
      decoration: BoxDecoration(
        color: tone.background,
        shape: BoxShape.circle,
        border: Border.all(color: tone.border),
      ),
      child: Icon(visual.icon, size: radius, color: tone.foreground),
    );
  }
}

/// "مفتوح" or "مغلق", in words and with an icon, not by color alone.
class ShopOpenBadge extends StatelessWidget {
  final bool open;

  const ShopOpenBadge({super.key, required this.open});

  @override
  Widget build(BuildContext context) {
    final style = appToneStyle(
      context,
      open ? AppTone.success : AppTone.neutral,
    );
    return Container(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.sm,
        vertical: AppSpacing.xxs,
      ),
      decoration: BoxDecoration(
        color: style.background,
        border: Border.all(color: style.border),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            open ? Icons.check_circle_outline : Icons.schedule_outlined,
            size: 14,
            color: style.foreground,
          ),
          const SizedBox(width: AppSpacing.xxs),
          Text(
            AppLocalization.get(context, open ? 'shop_open' : 'shop_closed'),
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              color: style.foreground,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}

/// The governorate and area of a store, in the reader's language.
String shopStorePlace(BuildContext context, ShopStore store) {
  return [
    LocationCatalog.localize(context, store.governorate),
    LocationCatalog.localize(context, store.area),
  ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');
}

/// One store as a customer opens it from تسوّق: its picture, name,
/// [value] filled stars of 5 (the rest outlined), for a rating.
class StoreRatingStars extends StatelessWidget {
  final int value;
  final double size;

  const StoreRatingStars({super.key, required this.value, this.size = 16});

  @override
  Widget build(BuildContext context) {
    final color = appToneStyle(context, AppTone.warning).foreground;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 1; i <= 5; i++)
          Icon(
            i <= value ? Icons.star_rounded : Icons.star_outline_rounded,
            size: size,
            color: color,
          ),
      ],
    );
  }
}

/// A store's rating under its name: "★ 4.5 (12 تقييم)", or that nobody
/// rated it yet. Read out as words, not stars alone.
class StoreRatingLine extends StatelessWidget {
  final StoreRatingSummary rating;

  const StoreRatingLine({super.key, required this.rating});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (rating.count == 0) {
      return Text(
        AppLocalization.get(context, 'store_rating_none'),
        style: theme.textTheme.bodySmall,
      );
    }
    final count = AppLocalization.get(
      context,
      'store_rating_count',
    ).replaceAll('{n}', '${rating.count}');
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(
          Icons.star_rounded,
          size: 16,
          color: appToneStyle(context, AppTone.warning).foreground,
        ),
        const SizedBox(width: AppSpacing.xxs),
        Flexible(
          child: Text(
            '${rating.average.toStringAsFixed(1)} ($count)',
            style: theme.textTheme.bodySmall?.copyWith(
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    );
  }
}

/// open or closed, description and place, and "اطلب من المتجر" while it is
/// open (docs/stores/requirements.md).
class ShopStoreScreen extends StatefulWidget {
  final String token;
  final ShopStore store;
  final StoreService? service;
  final StoreOrderService? orderService;

  /// The customer's number, to start the order form with.
  final String customerPhone;

  /// Opens a map outside the app; replaced in tests.
  final Future<bool> Function(Uri uri)? openMap;

  const ShopStoreScreen({
    super.key,
    required this.token,
    required this.store,
    this.service,
    this.orderService,
    this.customerPhone = '',
    this.openMap,
  });

  @override
  State<ShopStoreScreen> createState() => _ShopStoreScreenState();
}

class _ShopStoreScreenState extends State<ShopStoreScreen>
    with ListScreenNavigation {
  @override
  String get listScreenTag => 'shop:store:${widget.store.id}';

  late final StoreService _service = widget.service ?? StoreService();
  late ShopStore _store = widget.store;
  String? _gone;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  /// The list may be a little old: the store may have opened or closed.
  Future<void> _refresh() async {
    try {
      final store = await _service.store(widget.token, widget.store.id);
      if (mounted) setState(() => _store = store);
    } on StoreRequestException catch (e) {
      if (!mounted) return;
      if (e.code == 'STORE_NOT_FOUND' || e.code == 'STORES_DISABLED') {
        setState(() => _gone = e.message);
      }
    }
  }

  Future<void> _order() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreOrderFormScreen(
          token: widget.token,
          store: _store,
          phone: widget.customerPhone,
          service: widget.orderService,
        ),
      ),
    );
    // It may have closed meanwhile.
    if (mounted) await _refresh();
  }

  /// The customer's open order from this store (with the store or the
  /// driver), or its chat; then the store page again.
  Future<void> _openOrder(String id, {bool chat = false}) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => chat
            ? OrderChatScreen(token: widget.token, orderId: id, store: true)
            : StoreOrderScreen(
                token: widget.token,
                orderId: id,
                service: widget.orderService,
              ),
      ),
    );
    if (mounted) await _refresh();
  }

  /// One open order per store: what was forgotten goes in its chat, and
  /// a new order waits until it is delivered.
  Widget _openOrderNotice(BuildContext context, String id) {
    final tone = appToneStyle(context, AppTone.info);
    String t(String key) => AppLocalization.get(context, key);
    return Container(
      key: const Key('shopStoreOpenOrder'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: tone.background,
        border: Border.all(color: tone.border),
        borderRadius: BorderRadius.circular(AppRadius.lg),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.receipt_long_outlined, color: tone.foreground),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  t('shop_open_order_title'),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    color: tone.foreground,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(t('shop_open_order_body')),
          const SizedBox(height: AppSpacing.md),
          Row(
            children: [
              Expanded(
                child: ElevatedButton.icon(
                  key: const Key('shopStoreOpenOrderView'),
                  onPressed: () => _openOrder(id),
                  icon: const Icon(Icons.receipt_long_outlined, size: 18),
                  label: Text(t('shop_open_order_view')),
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: OutlinedButton.icon(
                  key: const Key('shopStoreOpenOrderChat'),
                  onPressed: () => _openOrder(id, chat: true),
                  icon: const Icon(Icons.chat_bubble_outline, size: 18),
                  label: Text(t('shop_open_order_chat')),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Future<void> _openMap() async {
    final lat = _store.lat;
    final lng = _store.lng;
    if (lat == null || lng == null) return;
    await DirectionsButton.chooseMapsApp(
      context,
      destination: '$lat,$lng',
      chooseKey: 'shop_store_map_choose',
      navigate: false,
      open: widget.openMap,
    );
  }

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    return Scaffold(
      appBar: AppBar(title: Text(_store.name)),
      body: SafeArea(
        child: _gone != null
            ? AppEmptyState(title: _gone!, icon: Icons.storefront_outlined)
            : RefreshIndicator(onRefresh: _refresh, child: _body(context)),
      ),
    );
  }

  Widget _body(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final store = _store;
    final place = shopStorePlace(context, store);
    final hasLocation = store.lat != null && store.lng != null;

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        // The store in one card: logo, name, rating, open or closed
        // (approved «واضح وكبير», 2026-12-15).
        SwiforaCard(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ShopStoreLogo(sectionName: store.sectionName, radius: 30),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    StoreNameWithBadge(
                      name: store.name,
                      verified: store.verified,
                      maxLines: 2,
                      style: theme.textTheme.titleLarge,
                    ),
                    StoreIdText(publicId: store.publicId),
                    if (store.sectionName.isNotEmpty)
                      Text(
                        store.sectionName,
                        style: theme.textTheme.bodyMedium,
                      ),
                    const SizedBox(height: AppSpacing.xxs),
                    StoreRatingLine(rating: store.rating),
                    const SizedBox(height: AppSpacing.xs),
                    ShopOpenBadge(open: store.open),
                    // Closed: when its hours say it opens next (display
                    // only).
                    if (!store.open && store.nextOpening != null) ...[
                      const SizedBox(height: AppSpacing.xs),
                      StoreNextOpeningLine(
                        key: const Key('shopStoreNextOpening'),
                        next: store.nextOpening,
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
        if (store.description.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.md),
          Text(
            store.description,
            style: theme.textTheme.bodyLarge?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
        const SizedBox(height: AppSpacing.md),
        Card(
          child: Column(
            children: [
              ListTile(
                leading: const SwiforaIconTile(
                  icon: Icons.place_outlined,
                  tone: AppTone.primary,
                  size: 44,
                ),
                title: Text(AppLocalization.get(context, 'store_place')),
                subtitle: Text(place.isEmpty ? '—' : place),
              ),
              if (hasLocation)
                Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(
                    AppSpacing.lg,
                    0,
                    AppSpacing.lg,
                    AppSpacing.md,
                  ),
                  child: SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      key: const Key('shopStoreMapButton'),
                      onPressed: _openMap,
                      icon: const Icon(Icons.map_outlined, size: 18),
                      label: Text(
                        AppLocalization.get(context, 'shop_store_location'),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
        if (store.hours != null) ...[
          const SizedBox(height: AppSpacing.sm),
          StoreHoursCard(key: const Key('shopStoreHours'), hours: store.hours!),
        ],
        const SizedBox(height: AppSpacing.md),
        if (store.openOrderId != null)
          _openOrderNotice(context, store.openOrderId!)
        else if (store.open) ...[
          ElevatedButton.icon(
            key: const Key('shopStoreOrderButton'),
            onPressed: _order,
            icon: const Icon(Icons.shopping_bag_outlined),
            label: Text(AppLocalization.get(context, 'shop_order_button')),
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(
            AppLocalization.get(context, 'shop_order_how'),
            key: const Key('shopStoreOrderNote'),
            style: theme.textTheme.bodySmall,
          ),
        ] else
          Card(
            child: ListTile(
              key: const Key('shopStoreOrderNote'),
              leading: Icon(Icons.schedule_outlined, color: scheme.primary),
              title: Text(
                AppLocalization.get(context, 'shop_store_closed_note'),
              ),
            ),
          ),
      ],
    );
  }
}

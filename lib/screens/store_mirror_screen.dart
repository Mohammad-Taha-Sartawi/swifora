import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import 'shop_store_screen.dart';

/// «شوف متجرك زي الزبون» (the owner, 2026-12-22): the store's own page as
/// customers see it (GET /api/stores/me/mirror), with a band on top that
/// says it is only to look at, and a note for the store alone of what
/// customers do not see there (hidden items, pictures in review). Nothing
/// in it orders anything.
class StoreMirrorScreen extends StatefulWidget {
  final String token;
  final StoreCatalogService? service;

  /// «قائمتي», from the note; null leaves the note without a tap.
  final VoidCallback? openCatalog;

  const StoreMirrorScreen({
    super.key,
    required this.token,
    this.service,
    this.openCatalog,
  });

  @override
  State<StoreMirrorScreen> createState() => _StoreMirrorScreenState();
}

/// What customers do not see on the page: hidden items (by the store or
/// the team) and pictures waiting for the team.
typedef StoreMirrorUnseen = ({int hidden, int review});

/// Counted from the store's own list.
StoreMirrorUnseen storeMirrorUnseen(StoreCatalog catalog) {
  var hidden = 0;
  var review = 0;
  for (final category in catalog.categories) {
    for (final item in category.items) {
      if (item.adminHidden || item.status == StoreItemStatus.hidden) {
        hidden++;
      }
      review += [
        item.image,
        ...item.moreImages,
      ].where((picture) => picture.pendingUrl.isNotEmpty).length;
    }
  }
  return (hidden: hidden, review: review);
}

class _StoreMirrorScreenState extends State<StoreMirrorScreen> {
  late final StoreCatalogService _service =
      widget.service ?? StoreCatalogService();
  StoreMirror? _first;
  StoreMirrorUnseen? _unseen;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final mirror = await _service.mirror(widget.token);
      if (!mounted) return;
      setState(() => _first = mirror);
      await _countUnseen();
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  /// The page read again (pulled, or the list changed): the note too.
  Future<StoreMirror> _reload() async {
    final mirror = await _service.mirror(widget.token);
    await _countUnseen();
    return mirror;
  }

  Future<void> _countUnseen() async {
    try {
      final catalog = await _service.catalog(widget.token);
      if (mounted) setState(() => _unseen = storeMirrorUnseen(catalog));
    } on StoreRequestException {
      // The note is a help only: the page shows without it.
    }
  }

  String t(String key) => AppLocalization.get(context, key);

  @override
  Widget build(BuildContext context) {
    final first = _first;
    if (first == null) {
      return Scaffold(
        appBar: AppBar(title: Text(t('store_mirror_title'))),
        body: SafeArea(
          child: _error != null
              ? AppErrorState(message: _error!, onRetry: _load)
              : const Center(child: CircularProgressIndicator()),
        ),
      );
    }
    return ShopStoreScreen(
      token: widget.token,
      store: first.store,
      catalogService: _service,
      mirror: _reload,
      mirrorFirst: first,
      mirrorNote: _note(),
    );
  }

  /// «مش ظاهرين هون: صنف مخفي واحد · صورتين بالمراجعة ›», for the store.
  Widget? _note() {
    final unseen = _unseen;
    if (unseen == null || (unseen.hidden == 0 && unseen.review == 0)) {
      return null;
    }
    final parts = [
      if (unseen.hidden > 0)
        t('store_mirror_hidden').replaceAll('{n}', '${unseen.hidden}'),
      if (unseen.review > 0)
        t('store_mirror_review').replaceAll('{n}', '${unseen.review}'),
    ];
    final tone = appToneStyle(context, AppTone.warning);
    final open = widget.openCatalog;
    return Material(
      color: tone.background,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(AppRadius.lg),
        side: BorderSide(color: tone.border),
      ),
      child: InkWell(
        key: const Key('storeMirrorNote'),
        borderRadius: BorderRadius.circular(AppRadius.lg),
        onTap: open,
        child: Padding(
          padding: const EdgeInsetsDirectional.all(AppSpacing.md),
          child: Row(
            children: [
              Icon(Icons.info_outline, color: tone.foreground),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  '${t('store_mirror_unseen')} ${parts.join(' · ')}',
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tone.foreground,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (open != null)
                Icon(Icons.chevron_right, color: tone.foreground),
            ],
          ),
        ),
      ),
    );
  }
}

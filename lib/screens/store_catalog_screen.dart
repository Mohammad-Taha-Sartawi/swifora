import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/store_catalog_service.dart';
import '../services/store_option_examples.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_deal_parts.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/sized_picture.dart';
import 'store_item_form_screen.dart';
import 'store_mirror_screen.dart';
import '../services/app_features.dart';
import '../widgets/ui/feature_on.dart';

/// Picks a picture from the camera or the gallery; null when cancelled.
typedef StoreImagePicker =
    Future<StorePickedImage?> Function(ImageSource source);

Future<StorePickedImage?> pickStoreImage(ImageSource source) async {
  // Scaled and compressed on the phone, well under the server's 3 MB.
  final file = await ImagePicker().pickImage(
    source: source,
    maxWidth: 1600,
    maxHeight: 1600,
    imageQuality: 80,
  );
  if (file == null) return null;
  return (bytes: await file.readAsBytes(), name: file.name);
}

/// "Where from?": the camera, the gallery, or (with [canRemove]) remove it.
/// Null when the store closed the sheet; 'remove' to remove the picture.
Future<Object?> askPictureSource(
  BuildContext context, {
  bool canRemove = false,
}) {
  String t(String key) => AppLocalization.get(context, key);
  return showModalBottomSheet<Object>(
    context: context,
    showDragHandle: true,
    builder: (sheet) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            key: const Key('storePictureCamera'),
            leading: const Icon(Icons.photo_camera_outlined),
            title: Text(t('store_catalog_picture_camera')),
            onTap: () => Navigator.pop(sheet, ImageSource.camera),
          ),
          ListTile(
            key: const Key('storePictureGallery'),
            leading: const Icon(Icons.photo_library_outlined),
            title: Text(t('store_catalog_picture_gallery')),
            onTap: () => Navigator.pop(sheet, ImageSource.gallery),
          ),
          if (canRemove)
            ListTile(
              key: const Key('storePictureRemove'),
              leading: Icon(
                Icons.delete_outline,
                color: Theme.of(sheet).colorScheme.error,
              ),
              title: Text(t('store_catalog_picture_remove')),
              onTap: () => Navigator.pop(sheet, 'remove'),
            ),
        ],
      ),
    ),
  );
}

/// A price as the store's list shows it: "4 ₪", "4.50 ₪".
String storeCatalogPrice(double price) => moneyText(price);

/// Where a picture stands with the team, in one line (or null when it is
/// simply shown): waiting for review, or not accepted and why.
String? storePictureNote(BuildContext context, StoreReviewedImage image) {
  if (image.pendingUrl.isNotEmpty) {
    return AppLocalization.get(context, 'store_catalog_picture_pending');
  }
  if (image.rejectReason.isNotEmpty) {
    return AppLocalization.get(
      context,
      'store_catalog_picture_rejected',
    ).replaceAll('{reason}', image.rejectReason);
  }
  return null;
}

/// Where an item's pictures (up to 3) stand with the team: the first one
/// waiting or refused says so (null when all are simply shown).
String? storeItemPicturesNote(BuildContext context, StoreCatalogItem item) {
  for (final picture in [item.image, ...item.moreImages]) {
    final note = storePictureNote(context, picture);
    if (note != null) return note;
  }
  return null;
}

/// A picture of the store's list, or a soft placeholder with [icon].
class StoreCatalogPicture extends StatelessWidget {
  final String url;
  final double size;
  final IconData icon;

  const StoreCatalogPicture({
    super.key,
    required this.url,
    this.size = 64,
    this.icon = Icons.fastfood_outlined,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final placeholder = Container(
      width: size,
      height: size,
      color: scheme.surfaceContainerHighest,
      alignment: Alignment.center,
      child: Icon(icon, color: scheme.onSurfaceVariant, size: size * 0.42),
    );
    return ClipRRect(
      borderRadius: BorderRadius.circular(AppRadius.lg),
      child: url.isEmpty
          ? placeholder
          : Image(
              image: sizedPicture(
                context,
                NetworkImage(url),
                width: size,
                height: size,
              ),
              width: size,
              height: size,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => placeholder,
            ),
    );
  }
}

/// The kinds of items «بدها انتباهك» counts (the owner, 2026-12-22).
enum _Need { soldOut, hidden, review, team, deals }

/// «قائمتي» (owner 2026-12-15): the store's sections and items, each with
/// متوفر / نفد / مخفي at one tap, its logo and cover, a new item, and «نفد
/// أو مخفي» to find what it took off. «نفد» stays until the store brings
/// the item back; pictures wait for the team's review.
class StoreCatalogScreen extends StatefulWidget {
  final String token;
  final StoreCatalogService? service;
  final StoreImagePicker? pickImage;

  /// The store's section: its add-item form (the server's word wins, it
  /// comes with the list: staff may have picked the form's kind).
  final String sectionName;

  /// The store's name, on the top card (empty: «صور صفحتك»).
  final String storeName;

  const StoreCatalogScreen({
    super.key,
    required this.token,
    this.service,
    this.pickImage,
    this.sectionName = '',
    this.storeName = '',
  });

  @override
  State<StoreCatalogScreen> createState() => _StoreCatalogScreenState();
}

class _StoreCatalogScreenState extends State<StoreCatalogScreen> {
  late final StoreCatalogService _service =
      widget.service ?? StoreCatalogService();
  StoreCatalog? _catalog;
  String? _error;
  String? _categoryId;

  /// The item (or 'logo' / 'cover') a change is being sent for.
  String? _busy;

  /// The pictures' card is open under their row.
  bool _picturesOpen = false;

  /// The «بدها انتباهك» tile shown instead of the sections; null for them.
  _Need? _need;

  /// Where the item's actions are, until closed once on this phone.
  bool _showHint = false;
  static const _hintSeenKey = 'store_catalog_hint_seen';

  String t(String key) => AppLocalization.get(context, key);

  @override
  void initState() {
    super.initState();
    _load();
    _readHint();
  }

  Future<void> _readHint() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool(_hintSeenKey) != true && mounted) {
        setState(() => _showHint = true);
      }
    } catch (_) {}
  }

  Future<void> _closeHint() async {
    setState(() => _showHint = false);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_hintSeenKey, true);
    } catch (_) {}
  }

  Future<void> _load() async {
    try {
      final catalog = await _service.catalog(widget.token);
      if (!mounted) return;
      setState(() {
        _catalog = catalog;
        _error = null;
        final ids = catalog.categories.map((category) => category.id);
        if (!ids.contains(_categoryId)) _categoryId = ids.firstOrNull;
        // Nothing left under the tile (all back in stock): the sections.
        if (_need != null && _needCount(catalog, _need!) == 0) _need = null;
      });
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _send(String busy, Future<void> Function() action) async {
    if (_busy != null) return;
    setState(() => _busy = busy);
    try {
      await action();
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = null);
      await _load();
    }
  }

  Future<void> _setStatus(StoreCatalogItem item, StoreItemStatus status) =>
      _send(item.id, () => _service.setStatus(widget.token, item.id, status));

  /// The add-item form of this store's section (the owner, 2026-12-18:
  /// «لكل قسم نموذج خاص فيه»).
  StoreOptionExamples get _examples {
    final catalog = _catalog;
    final name = (catalog?.sectionName ?? '').isNotEmpty
        ? catalog!.sectionName
        : widget.sectionName;
    return storeOptionExamplesFor(name, kind: catalog?.sectionKind ?? '');
  }

  Future<void> _addCategory() async {
    final arabic = AppLocalization.isArabic(context);
    final taken = {
      for (final category in _catalog?.categories ?? <StoreCatalogCategory>[])
        category.name,
    };
    final name = await showDialog<String>(
      context: context,
      builder: (_) => StoreNameDialog(
        title: t('store_catalog_category_new'),
        label: t('store_catalog_category_name'),
        maxLength: StoreCatalogService.maxCategoryNameLength,
        // Sections a store of its kind starts with («رجالي»، «نسائي»…).
        ideas: [
          for (final idea in _examples.categories)
            if (!taken.contains(storeExampleText(idea, arabic)))
              storeExampleText(idea, arabic),
        ],
      ),
    );
    if (name == null || !mounted) return;
    await _send('category', () async {
      await _service.addCategory(widget.token, name);
      // The new section is shown.
      final catalog = await _service.catalog(widget.token);
      _categoryId = catalog.categories.lastOrNull?.id ?? _categoryId;
    });
  }

  Future<void> _renameCategory(StoreCatalogCategory category) async {
    final name = await showDialog<String>(
      context: context,
      builder: (_) => StoreNameDialog(
        title: t('store_catalog_category_rename'),
        label: t('store_catalog_category_name'),
        initial: category.name,
        maxLength: StoreCatalogService.maxCategoryNameLength,
      ),
    );
    if (name == null || !mounted) return;
    await _send(
      'category',
      () => _service.renameCategory(widget.token, category.id, name),
    );
  }

  Future<void> _deleteCategory(StoreCatalogCategory category) async {
    if (category.items.isNotEmpty) {
      AppFeedback.error(context, t('store_catalog_category_not_empty'));
      return;
    }
    final sure = await showAppConfirmDialog(
      context,
      title: t('store_catalog_category_delete'),
      message: t(
        'store_catalog_category_delete_body',
      ).replaceAll('{name}', category.name),
      confirmLabel: t('delete'),
      destructive: true,
    );
    if (!sure || !mounted) return;
    await _send(
      'category',
      () => _service.deleteCategory(widget.token, category.id),
    );
  }

  Future<void> _openItem({StoreCatalogItem? item, String? categoryId}) async {
    final catalog = _catalog;
    if (catalog == null || catalog.categories.isEmpty) return;
    final changed = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => StoreItemFormScreen(
          token: widget.token,
          categories: catalog.categories,
          categoryId: item?.categoryId ?? categoryId ?? _categoryId,
          item: item,
          service: _service,
          pickImage: widget.pickImage,
          sectionName: catalog.sectionName.isNotEmpty
              ? catalog.sectionName
              : widget.sectionName,
          sectionKind: catalog.sectionKind,
        ),
      ),
    );
    if (changed == true) await _load();
  }

  Future<void> _openUnavailable() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreUnavailableItemsScreen(
          token: widget.token,
          service: _service,
          onOpen: (item) => _openItem(item: item),
        ),
      ),
    );
    await _load();
  }

  Future<void> _changeBrand(String kind, StoreReviewedImage image) async {
    final source = await askPictureSource(context, canRemove: !image.isEmpty);
    if (source == null || !mounted) return;
    if (source == 'remove') {
      await _send(kind, () => _service.removeBrandImage(widget.token, kind));
      return;
    }
    final picked = await (widget.pickImage ?? pickStoreImage)(
      source as ImageSource,
    );
    if (picked == null || !mounted) return;
    await _send(kind, () async {
      await _service.setBrandImage(widget.token, kind, picked);
      if (mounted) {
        AppFeedback.success(context, t('store_catalog_picture_sent'));
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final catalog = _catalog;
    return PopScope(
      canPop: _need == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) setState(() => _need = null);
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(t('store_catalog_title')),
          actions: [
            // «شوف متجرك زي الزبون» (the owner, 2026-12-22).
            IconButton(
              key: const Key('storeCatalogMirror'),
              tooltip: t('store_mirror_open'),
              icon: const Icon(Icons.visibility_outlined),
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (mirror) => StoreMirrorScreen(
                    token: widget.token,
                    service: widget.service,
                    openCatalog: () => Navigator.pop(mirror),
                  ),
                ),
              ),
            ),
            IconButton(
              key: const Key('storeCatalogSearch'),
              tooltip: t('store_catalog_unavailable'),
              onPressed: catalog == null ? null : _openUnavailable,
              icon: const Icon(Icons.search),
            ),
          ],
        ),
        body: SafeArea(
          child: catalog == null
              ? (_error != null
                    ? AppErrorState(message: _error!, onRetry: _load)
                    : const AppLoadingState())
              : RefreshIndicator(onRefresh: _load, child: _body(catalog)),
        ),
        // «صنف جديد» always at hand (the owner's approved look, 2026-12-22;
        // «+ قسم» sits after the sections' buttons).
        bottomNavigationBar: catalog == null || catalog.categories.isEmpty
            ? null
            : SafeArea(
                child: Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(
                    AppSpacing.lg,
                    AppSpacing.sm,
                    AppSpacing.lg,
                    AppSpacing.md,
                  ),
                  child: SizedBox(
                    height: 56,
                    child: ElevatedButton.icon(
                      key: const Key('storeCatalogNewItem'),
                      onPressed: _busy == null ? () => _openItem() : null,
                      icon: const Icon(Icons.add),
                      label: Text(t('store_catalog_new_item')),
                    ),
                  ),
                ),
              ),
      ),
    );
  }

  Widget _body(StoreCatalog catalog) {
    if (catalog.categories.isEmpty) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        children: [
          _header(catalog),
          if (_picturesOpen) ...[
            const SizedBox(height: AppSpacing.sm),
            _brandCard(catalog),
          ],
          const SizedBox(height: AppSpacing.xl),
          AppEmptyState(
            icon: Icons.menu_book_outlined,
            title: t('store_catalog_empty_title'),
            message: t('store_catalog_empty_body'),
          ),
          const SizedBox(height: AppSpacing.lg),
          SizedBox(
            height: 58,
            child: ElevatedButton.icon(
              key: const Key('storeCatalogFirstCategory'),
              onPressed: _busy == null ? _addCategory : null,
              icon: const Icon(Icons.add),
              label: Text(t('store_catalog_category_new')),
            ),
          ),
        ],
      );
    }
    // The approved look (the owner, 2026-12-22): the top card, «بدها
    // انتباهك», then one section at a time (or one tile's items).
    final need = _need != null && _needCount(catalog, _need!) > 0
        ? _need
        : null;
    final shown = catalog.categories.firstWhere(
      (category) => category.id == _categoryId,
      orElse: () => catalog.categories.first,
    );
    final anyNeed = _Need.values.any((n) => _needCount(catalog, n) > 0);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        AppSpacing.sm,
        AppSpacing.lg,
        AppSpacing.lg,
      ),
      children: [
        if (_showHint) ...[_hint(), const SizedBox(height: AppSpacing.md)],
        _header(catalog),
        if (_picturesOpen) ...[
          const SizedBox(height: AppSpacing.sm),
          _brandCard(catalog),
        ],
        if (anyNeed) ...[
          const SizedBox(height: AppSpacing.lg),
          _attention(catalog),
        ],
        const SizedBox(height: AppSpacing.lg),
        if (need != null)
          ..._needView(catalog, need)
        else ...[
          _tabs(catalog, shown),
          const SizedBox(height: AppSpacing.md),
          ..._section(catalog, shown),
        ],
      ],
    );
  }

  /// Shown until closed once on this phone: where the item's actions are.
  Widget _hint() {
    final tone = appToneStyle(context, AppTone.primary);
    return Container(
      key: const Key('storeCatalogHint'),
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.md,
        AppSpacing.sm,
        AppSpacing.xs,
        AppSpacing.sm,
      ),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.lg),
      ),
      child: Row(
        children: [
          Icon(Icons.info_outline, color: tone.foreground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              t('store_catalog_hint'),
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(color: tone.foreground),
            ),
          ),
          IconButton(
            key: const Key('storeCatalogHintClose'),
            tooltip: t('store_catalog_close'),
            onPressed: _closeHint,
            icon: Icon(Icons.close, color: tone.foreground),
          ),
        ],
      ),
    );
  }

  /// The top card (approved look, 2026-12-22): the store's cover and photo,
  /// its name, how many items and sections; it opens the pictures' card.
  Widget _header(StoreCatalog catalog) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final note =
        storePictureNote(context, catalog.logo) ??
        storePictureNote(context, catalog.cover);
    Widget shown(
      StoreReviewedImage image,
      IconData icon,
      double width,
      double height,
    ) => image.shown.isEmpty
        ? ColoredBox(
            color: scheme.surfaceContainerHighest,
            child: Icon(icon, size: 18, color: scheme.onSurfaceVariant),
          )
        : Image(
            image: sizedPicture(
              context,
              NetworkImage(image.shown),
              width: width,
              height: height,
            ),
            fit: BoxFit.cover,
            errorBuilder: (_, _, _) =>
                ColoredBox(color: scheme.surfaceContainerHighest),
          );
    final name = widget.storeName.trim();
    return SwiforaCard(
      key: const Key('storeCatalogBrandRow'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.sm),
      onTap: () => setState(() => _picturesOpen = !_picturesOpen),
      child: Row(
        children: [
          SizedBox(
            width: 88,
            height: 54,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Positioned.fill(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    child: shown(
                      catalog.cover,
                      Icons.panorama_outlined,
                      88,
                      54,
                    ),
                  ),
                ),
                PositionedDirectional(
                  end: -4,
                  bottom: -4,
                  child: Container(
                    padding: const EdgeInsets.all(2),
                    decoration: BoxDecoration(
                      color: theme.cardColor,
                      shape: BoxShape.circle,
                    ),
                    child: ClipOval(
                      child: SizedBox.square(
                        dimension: 30,
                        child: shown(
                          catalog.logo,
                          Icons.storefront_outlined,
                          30,
                          30,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  name.isEmpty ? t('store_catalog_pictures') : name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
                Text(
                  '${_countText('store_catalog_items', catalog.items.length)}'
                  ' · '
                  '${_countText('store_catalog_sections', catalog.categories.length)}',
                  key: const Key('storeCatalogCount'),
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
                if (note != null)
                  Text(
                    note,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodySmall,
                  ),
              ],
            ),
          ),
          Icon(
            _picturesOpen ? Icons.close : Icons.photo_camera_outlined,
            size: 18,
            color: scheme.primary,
          ),
          const SizedBox(width: AppSpacing.xxs),
          Text(
            t(
              _picturesOpen
                  ? 'store_catalog_close'
                  : 'store_catalog_pictures_short',
            ),
            style: theme.textTheme.labelLarge?.copyWith(color: scheme.primary),
          ),
          if (!_picturesOpen)
            Icon(Icons.chevron_right, size: 18, color: scheme.primary),
        ],
      ),
    );
  }

  /// «صنف واحد», «صنفين», «5 أصناف», «18 صنف» ([key] _one/_two/_few/_many).
  String _countText(String key, int n) {
    final form = switch (n) {
      1 => 'one',
      2 => 'two',
      _ when n >= 3 && n <= 10 => 'few',
      _ => 'many',
    };
    return t('${key}_$form').replaceAll('{n}', '$n');
  }

  /// How many items need [need].
  int _needCount(StoreCatalog catalog, _Need need) =>
      catalog.items.where((item) => _needs(item, need)).length;

  static bool _needs(StoreCatalogItem item, _Need need) {
    final pictures = [item.image, ...item.moreImages];
    return switch (need) {
      _Need.soldOut => item.status == StoreItemStatus.soldOut,
      _Need.hidden => item.status == StoreItemStatus.hidden,
      _Need.review => pictures.any((p) => p.pendingUrl.isNotEmpty),
      _Need.team =>
        item.adminHidden ||
            pictures.any(
              (p) => p.pendingUrl.isEmpty && p.rejectReason.isNotEmpty,
            ),
      _Need.deals => item.deal != null,
    };
  }

  static AppTone _needTone(_Need need) => switch (need) {
    _Need.soldOut => AppTone.warning,
    _Need.hidden => AppTone.neutral,
    _Need.review => AppTone.info,
    _Need.team => AppTone.danger,
    _Need.deals => AppTone.danger,
  };

  static IconData _needIcon(_Need need) => switch (need) {
    _Need.soldOut => Icons.inventory_2_outlined,
    _Need.hidden => Icons.visibility_off_outlined,
    _Need.review => Icons.photo_outlined,
    _Need.team => Icons.report_outlined,
    _Need.deals => Icons.local_offer_outlined,
  };

  /// «بدها انتباهك» (the owner, 2026-12-22): a coloured tile for each kind
  /// of item that needs a look (sold out, hidden, pictures waiting or
  /// refused, running offers), only those there are; a tap shows just them.
  Widget _attention(StoreCatalog catalog) {
    final theme = Theme.of(context);
    final needs = [
      for (final need in _Need.values)
        if (_needCount(catalog, need) > 0) need,
    ];
    if (needs.isEmpty) return const SizedBox.shrink();
    return Column(
      key: const Key('storeCatalogNeeds'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          t('store_catalog_needs'),
          style: theme.textTheme.titleSmall?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        LayoutBuilder(
          builder: (context, constraints) {
            // Up to 4 across the width; more scroll sideways.
            final across = needs.length > 4
                ? 4.3
                : (needs.length < 3 ? 3 : needs.length).toDouble();
            final width =
                (constraints.maxWidth - AppSpacing.sm * (across.ceil() - 1)) /
                across;
            return SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final (i, need) in needs.indexed) ...[
                    if (i > 0) const SizedBox(width: AppSpacing.sm),
                    SizedBox(width: width, child: _needTile(catalog, need)),
                  ],
                ],
              ),
            );
          },
        ),
      ],
    );
  }

  Widget _needTile(StoreCatalog catalog, _Need need) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, _needTone(need));
    final on = _need == need;
    final count = _needCount(catalog, need);
    final label = t('store_catalog_need_${need.name}');
    return Semantics(
      button: true,
      selected: on,
      label: '$label $count',
      excludeSemantics: true,
      child: Material(
        color: tone.background,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          side: BorderSide(
            color: on ? tone.foreground : tone.border,
            width: on ? 2 : 1,
          ),
        ),
        child: InkWell(
          key: Key('storeCatalogNeed-${need.name}'),
          borderRadius: BorderRadius.circular(AppRadius.lg),
          onTap: () => setState(() => _need = on ? null : need),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 76),
            child: Padding(
              padding: const EdgeInsetsDirectional.all(AppSpacing.sm),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(_needIcon(need), size: 18, color: tone.foreground),
                      const SizedBox(width: AppSpacing.xs),
                      Text(
                        '$count',
                        style: theme.textTheme.titleLarge?.copyWith(
                          color: tone.foreground,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: AppSpacing.xxs),
                  Text(
                    label,
                    maxLines: 2,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: tone.foreground,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// The items of one tile, from every section (which one, under each), and
  /// «× الكل» back. Sold out or hidden: «رجّعه متوفر» / «أظهره» at one tap.
  List<Widget> _needView(StoreCatalog catalog, _Need need) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, _needTone(need));
    final items = catalog.items.where((item) => _needs(item, need)).toList();
    final names = {
      for (final category in catalog.categories) category.id: category.name,
    };
    final quick = need == _Need.soldOut || need == _Need.hidden;
    return [
      Container(
        key: const Key('storeCatalogNeedBanner'),
        padding: const EdgeInsetsDirectional.fromSTEB(
          AppSpacing.md,
          AppSpacing.sm,
          AppSpacing.sm,
          AppSpacing.sm,
        ),
        decoration: BoxDecoration(
          color: tone.background,
          borderRadius: BorderRadius.circular(AppRadius.lg),
        ),
        child: Row(
          children: [
            Icon(_needIcon(need), color: tone.foreground),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${t('store_catalog_need_${need.name}_title')} · ${items.length}',
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: tone.foreground,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    t('store_catalog_need_${need.name}_body'),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: tone.foreground,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.xs),
            ActionChip(
              key: const Key('storeCatalogNeedClose'),
              avatar: const Icon(Icons.close, size: 16),
              label: Text(t('store_catalog_needs_all')),
              onPressed: () => setState(() => _need = null),
            ),
          ],
        ),
      ),
      const SizedBox(height: AppSpacing.md),
      for (final item in items) ...[
        StoreCatalogItemTile(
          item: item,
          busy: _busy == item.id,
          sectionName: names[item.categoryId] ?? '',
          onTap: () => _openItem(item: item),
          onMore: () => _itemSheet(catalog, item),
          quickLabel: quick
              ? t(
                  item.status == StoreItemStatus.hidden
                      ? 'store_catalog_show_again'
                      : 'store_catalog_available_again',
                )
              : null,
          onQuick: quick ? () => _bringBack(item) : null,
        ),
        const SizedBox(height: AppSpacing.sm),
      ],
    ];
  }

  /// A sold-out or hidden item back to متوفر, said so.
  Future<void> _bringBack(StoreCatalogItem item) async {
    var done = false;
    await _send(item.id, () async {
      await _service.setStatus(
        widget.token,
        item.id,
        StoreItemStatus.available,
      );
      done = true;
    });
    if (done && mounted) {
      AppFeedback.success(
        context,
        t('store_catalog_back_available').replaceAll('{name}', item.name),
      );
    }
  }

  /// The sections as buttons (one shown at a time, like the customer's
  /// page), and «+ قسم» after them.
  Widget _tabs(StoreCatalog catalog, StoreCatalogCategory shown) {
    final scheme = Theme.of(context).colorScheme;
    return SingleChildScrollView(
      key: const Key('storeCatalogTabs'),
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final category in catalog.categories) ...[
            ChoiceChip(
              key: Key('storeCatalogTab-${category.id}'),
              label: Text('${category.name}  ${category.items.length}'),
              selected: category.id == shown.id,
              onSelected: (_) => setState(() => _categoryId = category.id),
            ),
            const SizedBox(width: AppSpacing.sm),
          ],
          ActionChip(
            key: const Key('storeCatalogAddCategory'),
            avatar: Icon(
              Icons.add,
              size: AppSizes.iconSm,
              color: scheme.primary,
            ),
            label: Text(t('store_catalog_category_add')),
            side: BorderSide(color: scheme.primary),
            labelStyle: TextStyle(color: scheme.primary),
            onPressed: _busy == null ? _addCategory : null,
          ),
        ],
      ),
    );
  }

  /// The section shown: its name and how many, ⋮ for its name or deletion,
  /// its items, and «+ أضف صنف لـ«…»» under them.
  List<Widget> _section(StoreCatalog catalog, StoreCatalogCategory category) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return [
      Row(
        children: [
          Expanded(
            child: Text.rich(
              TextSpan(
                children: [
                  TextSpan(text: category.name),
                  TextSpan(
                    text:
                        '  ${_countText('store_catalog_items', category.items.length)}',
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: scheme.onSurfaceVariant,
                      fontWeight: FontWeight.w400,
                    ),
                  ),
                ],
              ),
              style: theme.textTheme.titleLarge?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          PopupMenuButton<String>(
            key: Key('storeCatalogCategoryMenu-${category.id}'),
            tooltip: t('store_catalog_category_menu'),
            icon: const Icon(Icons.more_vert),
            onSelected: (choice) => switch (choice) {
              'rename' => _renameCategory(category),
              'delete' => _deleteCategory(category),
              _ => null,
            },
            itemBuilder: (_) => [
              PopupMenuItem(
                value: 'rename',
                child: Text(t('store_catalog_category_rename')),
              ),
              PopupMenuItem(
                value: 'delete',
                child: Text(
                  t('store_catalog_category_delete'),
                  style: TextStyle(color: scheme.error),
                ),
              ),
            ],
          ),
        ],
      ),
      const SizedBox(height: AppSpacing.sm),
      Column(
        key: Key('storeCatalogSection-${category.id}'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (category.items.isEmpty)
            Padding(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: Text(
                t('store_catalog_category_empty'),
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ),
          for (final item in category.items) ...[
            StoreCatalogItemTile(
              item: item,
              busy: _busy == item.id,
              onTap: () => _openItem(item: item),
              onMore: () => _itemSheet(catalog, item),
            ),
            const SizedBox(height: AppSpacing.sm),
          ],
          SizedBox(
            height: 52,
            child: OutlinedButton.icon(
              key: Key('storeCatalogAddItem-${category.id}'),
              onPressed: _busy == null
                  ? () => _openItem(categoryId: category.id)
                  : null,
              icon: const Icon(Icons.add),
              label: Text(
                t(
                  'store_catalog_add_item_in',
                ).replaceAll('{name}', category.name),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ),
        ],
      ),
    ];
  }

  /// Everything an item can do, in one window (approved look, 2026-12-22):
  /// its state as three big buttons (متوفر / نفد / مخفي, what each means),
  /// then تعديل, the offer, نقل لقسم ثاني, and apart in red, حذف.
  Future<void> _itemSheet(StoreCatalog catalog, StoreCatalogItem item) async {
    final others = catalog.categories
        .where((category) => category.id != item.categoryId)
        .toList();
    final here = catalog.categories
        .where((category) => category.id == item.categoryId)
        .firstOrNull;
    final action = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) {
        final theme = Theme.of(sheet);
        final scheme = theme.colorScheme;
        final gold = appToneStyle(sheet, AppTone.accent).solid;
        return SafeArea(
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.lg,
                  ),
                  child: Row(
                    children: [
                      StoreCatalogPicture(url: item.image.shown, size: 56),
                      const SizedBox(width: AppSpacing.md),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              item.name,
                              style: theme.textTheme.titleMedium?.copyWith(
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            StoreDealPriceLine(
                              price: storeCatalogPrice(
                                item.deal?.price ?? item.price,
                              ),
                              deal: item.deal,
                              style: theme.textTheme.titleMedium?.copyWith(
                                color: gold,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(
                    AppSpacing.lg,
                    AppSpacing.md,
                    AppSpacing.lg,
                    AppSpacing.sm,
                  ),
                  child: Text(
                    t('store_catalog_status_title'),
                    style: theme.textTheme.titleSmall,
                  ),
                ),
                Padding(
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.lg,
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final (i, status)
                          in StoreItemStatus.values.indexed) ...[
                        if (i > 0) const SizedBox(width: AppSpacing.sm),
                        Expanded(
                          child: StoreItemStatusChoice(
                            item: item,
                            status: status,
                            onTap: () =>
                                Navigator.pop(sheet, 'status:${status.name}'),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
                ListTile(
                  key: const Key('storeItemAction-edit'),
                  leading: Icon(Icons.edit_outlined, color: scheme.primary),
                  title: Text(t('store_item_edit')),
                  subtitle: Text(t('store_catalog_edit_hint')),
                  onTap: () => Navigator.pop(sheet, 'edit'),
                ),
                if (!item.adminHidden && item.deal == null)
                  FeatureOn(
                    AppFeature.deals,
                    child: ListTile(
                      key: const Key('storeItemAction-deal'),
                      leading: Icon(
                        Icons.local_offer_outlined,
                        color: appToneStyle(sheet, AppTone.danger).solid,
                      ),
                      title: Text(t('store_deal_action')),
                      subtitle: Text(t('store_deal_action_hint')),
                      onTap: () => Navigator.pop(sheet, 'deal'),
                    ),
                  ),
                if (!item.adminHidden && item.deal != null) ...[
                  // All offers off for now: the store reads why customers
                  // see its own price.
                  FeatureOn(
                    AppFeature.deals,
                    whenOff: (context, message) => ListTile(
                      key: const Key('storeItemDealsOff'),
                      leading: const Icon(Icons.local_offer_outlined),
                      title: Text(message),
                    ),
                    child: ListTile(
                      key: const Key('storeItemAction-deal'),
                      leading: Icon(
                        Icons.local_offer_outlined,
                        color: appToneStyle(sheet, AppTone.danger).solid,
                      ),
                      title: Text(t('store_deal_edit')),
                      subtitle: Text(
                        '${storeCatalogPrice(item.deal!.price)} · ${storeDealLeftText(sheet, item.deal!)}',
                      ),
                      onTap: () => Navigator.pop(sheet, 'deal'),
                    ),
                  ),
                  ListTile(
                    key: const Key('storeItemAction-stopDeal'),
                    leading: const Icon(Icons.block_outlined),
                    title: Text(t('store_deal_stop')),
                    subtitle: Text(t('store_deal_stop_hint')),
                    onTap: () => Navigator.pop(sheet, 'stopDeal'),
                  ),
                ],
                if (others.isNotEmpty)
                  ListTile(
                    key: const Key('storeItemAction-move'),
                    leading: const Icon(Icons.drive_file_move_outline),
                    title: Text(t('store_catalog_move_item')),
                    subtitle: here == null
                        ? null
                        : Text(
                            t(
                              'store_catalog_in_section',
                            ).replaceAll('{name}', here.name),
                          ),
                    onTap: () => Navigator.pop(sheet, 'move'),
                  ),
                const Divider(),
                ListTile(
                  key: const Key('storeItemAction-delete'),
                  leading: Icon(Icons.delete_outline, color: scheme.error),
                  title: Text(
                    t('store_item_delete'),
                    style: TextStyle(color: scheme.error),
                  ),
                  subtitle: Text(t('store_catalog_delete_hint')),
                  onTap: () => Navigator.pop(sheet, 'delete'),
                ),
              ],
            ),
          ),
        );
      },
    );
    if (!mounted || action == null) return;
    if (action.startsWith('status:')) {
      final status = StoreItemStatus.values.byName(action.substring(7));
      if (status != item.status) await _setStatus(item, status);
      return;
    }
    switch (action) {
      case 'edit':
        await _openItem(item: item);
      case 'deal':
        await _putOnOffer(item);
      case 'stopDeal':
        await _stopDeal(item);
      case 'move':
        await _moveItem(item, others);
      case 'delete':
        await _deleteItem(item);
    }
  }

  /// «ضع في العروض» (the owner, 2026-12-17): it shows to customers at once.
  Future<void> _putOnOffer(StoreCatalogItem item) async {
    final choice = await showStoreDealSheet(context, item);
    if (choice == null || !mounted) return;
    var done = false;
    await _send(item.id, () async {
      await _service.setDeal(
        widget.token,
        item.id,
        price: choice.price,
        days: choice.days,
      );
      done = true;
    });
    if (done && mounted) {
      AppFeedback.success(context, t('store_deal_started'));
    }
  }

  Future<void> _stopDeal(StoreCatalogItem item) async {
    var done = false;
    await _send(item.id, () async {
      await _service.stopDeal(widget.token, item.id);
      done = true;
    });
    if (done && mounted) {
      AppFeedback.success(
        context,
        t('store_deal_stopped').replaceAll('{name}', item.name),
      );
    }
  }

  Widget _sheetTitle(BuildContext sheet, StoreCatalogItem item, String what) {
    final theme = Theme.of(sheet);
    return Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        0,
        AppSpacing.lg,
        AppSpacing.sm,
      ),
      child: Row(
        children: [
          StoreCatalogPicture(url: item.image.shown, size: 44),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(item.name, style: theme.textTheme.titleMedium),
                Text(
                  what,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _moveItem(
    StoreCatalogItem item,
    List<StoreCatalogCategory> others,
  ) async {
    final target = await showModalBottomSheet<StoreCatalogCategory>(
      context: context,
      showDragHandle: true,
      builder: (sheet) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _sheetTitle(sheet, item, t('store_catalog_move_to')),
            for (final category in others)
              ListTile(
                key: Key('storeItemMove-${category.id}'),
                leading: const Icon(Icons.folder_outlined),
                title: Text(category.name),
                onTap: () => Navigator.pop(sheet, category),
              ),
          ],
        ),
      ),
    );
    if (target == null || !mounted) return;
    await _send(
      item.id,
      () => _service.editItem(
        widget.token,
        item.id,
        StoreItemDraft(
          categoryId: target.id,
          name: item.name,
          description: item.description,
          price: item.price,
          unit: item.unit,
          optionGroups: item.optionGroups,
        ),
      ),
    );
  }

  Future<void> _deleteItem(StoreCatalogItem item) async {
    final sure = await showAppConfirmDialog(
      context,
      title: t('store_item_delete'),
      message:
          '${t('store_item_delete_body').replaceAll('{name}', item.name)}\n'
          '${t('store_catalog_delete_tip')}',
      confirmLabel: t('delete'),
      destructive: true,
    );
    if (!sure || !mounted) return;
    await _send(item.id, () => _service.deleteItem(widget.token, item.id));
  }

  /// The store's profile photo and cover, laid out as customers see its
  /// page (like a Facebook page, the owner 2026-12-16), with the usual
  /// sizes. Each waits for the team before customers see it.
  Widget _brandCard(StoreCatalog catalog) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    const logoRadius = 36.0;
    const ring = 3.0;

    Widget busy(String kind, Widget child) => _busy == kind
        ? Container(
            color: scheme.surfaceContainerHighest,
            alignment: Alignment.center,
            child: const CircularProgressIndicator(),
          )
        : child;

    Widget placeholder(IconData icon, String size) => Container(
      color: scheme.surfaceContainerHighest,
      alignment: Alignment.center,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, color: scheme.onSurfaceVariant),
          Text(
            size,
            textDirection: TextDirection.ltr,
            style: theme.textTheme.labelSmall?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );

    Widget picture(String kind, StoreReviewedImage image, Widget empty) => busy(
      kind,
      image.shown.isEmpty
          ? empty
          : LayoutBuilder(
              builder: (context, box) => Image(
                image: sizedPicture(
                  context,
                  NetworkImage(image.shown),
                  width: box.maxWidth,
                  height: box.maxHeight,
                ),
                fit: BoxFit.cover,
                gaplessPlayback: true,
                errorBuilder: (_, _, _) => empty,
              ),
            ),
    );

    Widget line(String kind, StoreReviewedImage image, String size) {
      final note =
          storePictureNote(context, image) ??
          t(
            image.isEmpty
                ? 'store_catalog_picture_add'
                : 'store_catalog_picture_change',
          );
      return InkWell(
        key: Key('storeCatalogBrand-$kind'),
        borderRadius: BorderRadius.circular(AppRadius.md),
        onTap: _busy == null ? () => _changeBrand(kind, image) : null,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(text: t('store_catalog_$kind')),
                          TextSpan(
                            text: '  $size',
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: scheme.onSurfaceVariant,
                            ),
                          ),
                        ],
                      ),
                      style: theme.textTheme.titleSmall,
                    ),
                    Text(
                      note,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
              Icon(Icons.edit_outlined, color: scheme.primary),
            ],
          ),
        ),
      );
    }

    const logoSize = '$storeLogoSize×$storeLogoSize';
    const coverSize = '$storeCoverWidth×$storeCoverHeight';
    return SwiforaCard(
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            t('store_catalog_brand_title'),
            style: theme.textTheme.titleSmall,
          ),
          const SizedBox(height: AppSpacing.sm),
          LayoutBuilder(
            builder: (context, constraints) {
              final coverHeight = constraints.maxWidth / storeCoverAspectRatio;
              return SizedBox(
                height: coverHeight + logoRadius + ring,
                child: Stack(
                  children: [
                    PositionedDirectional(
                      top: 0,
                      start: 0,
                      end: 0,
                      height: coverHeight,
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(AppRadius.lg),
                        child: GestureDetector(
                          key: const Key('storeCatalogBrandPreview-cover'),
                          onTap: _busy == null
                              ? () => _changeBrand('cover', catalog.cover)
                              : null,
                          child: picture(
                            'cover',
                            catalog.cover,
                            placeholder(Icons.panorama_outlined, coverSize),
                          ),
                        ),
                      ),
                    ),
                    PositionedDirectional(
                      bottom: 0,
                      start: AppSpacing.md,
                      child: Container(
                        padding: const EdgeInsets.all(ring),
                        decoration: BoxDecoration(
                          color: theme.cardColor,
                          shape: BoxShape.circle,
                        ),
                        child: GestureDetector(
                          key: const Key('storeCatalogBrandPreview-logo'),
                          onTap: _busy == null
                              ? () => _changeBrand('logo', catalog.logo)
                              : null,
                          child: ClipOval(
                            child: SizedBox.square(
                              dimension: logoRadius * 2,
                              child: picture(
                                'logo',
                                catalog.logo,
                                placeholder(Icons.storefront_outlined, ''),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
          const SizedBox(height: AppSpacing.sm),
          line('logo', catalog.logo, logoSize),
          line('cover', catalog.cover, coverSize),
          const SizedBox(height: AppSpacing.xs),
          Text(
            t('store_catalog_brand_hint'),
            style: theme.textTheme.bodySmall?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }
}

/// An item in «قائمتي»: its picture, name and price, where its picture
/// stands, and متوفر / نفد / مخفي at one tap.
class StoreCatalogItemCard extends StatelessWidget {
  final StoreCatalogItem item;
  final bool busy;
  final VoidCallback onTap;
  final ValueChanged<StoreItemStatus> onStatus;

  const StoreCatalogItemCard({
    super.key,
    required this.item,
    required this.onTap,
    required this.onStatus,
    this.busy = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final note = storeItemPicturesNote(context, item);
    final price = appToneStyle(context, AppTone.accent).solid;
    return SwiforaCard(
      key: Key('storeCatalogItem-${item.id}'),
      onTap: onTap,
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Opacity(
                opacity: item.status == StoreItemStatus.available ? 1 : 0.5,
                child: StoreCatalogPicture(url: item.image.shown),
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
                    const SizedBox(height: AppSpacing.xxs),
                    StoreDealPriceLine(
                      price: [
                        storeCatalogPrice(item.deal?.price ?? item.price),
                        if (item.unit.isNotEmpty) item.unit,
                      ].join(' / '),
                      deal: item.deal,
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: price,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (item.deal != null) StoreDealChip(deal: item.deal!),
                    if (note != null)
                      Text(
                        note,
                        key: Key('storeCatalogPictureNote-${item.id}'),
                        style: theme.textTheme.bodySmall,
                      ),
                  ],
                ),
              ),
              Icon(
                Icons.chevron_right,
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ],
          ),
          if (item.adminHidden) ...[
            const SizedBox(height: AppSpacing.sm),
            Text(
              t(
                'store_catalog_admin_hidden',
              ).replaceAll('{reason}', item.adminHiddenReason),
              key: Key('storeCatalogAdminHidden-${item.id}'),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
          ],
          const SizedBox(height: AppSpacing.sm),
          SegmentedButton<StoreItemStatus>(
            key: Key('storeCatalogStatus-${item.id}'),
            showSelectedIcon: false,
            segments: [
              for (final status in StoreItemStatus.values)
                ButtonSegment(
                  value: status,
                  label: Text(
                    t('store_item_${storeItemStatusName(status)}'),
                    key: Key('storeCatalogStatus-${item.id}-${status.name}'),
                  ),
                ),
            ],
            selected: {item.status},
            onSelectionChanged: busy
                ? null
                : (chosen) {
                    if (chosen.first != item.status) onStatus(chosen.first);
                  },
          ),
        ],
      ),
    );
  }
}

/// The tone of an item's state: متوفر green, نفد amber, مخفي grey.
AppTone storeItemStatusTone(StoreItemStatus status) => switch (status) {
  StoreItemStatus.available => AppTone.success,
  StoreItemStatus.soldOut => AppTone.warning,
  StoreItemStatus.hidden => AppTone.neutral,
};

/// One state in the item's window: a big button with its icon, name and
/// what it means to customers; the current one coloured.
class StoreItemStatusChoice extends StatelessWidget {
  final StoreCatalogItem item;
  final StoreItemStatus status;
  final VoidCallback onTap;

  const StoreItemStatusChoice({
    super.key,
    required this.item,
    required this.status,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final tone = appToneStyle(context, storeItemStatusTone(status));
    final current = status == item.status;
    final name = storeItemStatusName(status);
    return Semantics(
      button: true,
      selected: current,
      child: Material(
        color: current ? tone.background : Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          side: BorderSide(
            color: current ? tone.foreground : theme.dividerColor,
            width: current ? 2 : 1,
          ),
        ),
        child: InkWell(
          key: Key('storeCatalogStatus-${item.id}-${status.name}'),
          borderRadius: BorderRadius.circular(AppRadius.lg),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 76),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.xs,
                vertical: AppSpacing.sm,
              ),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(storeItemStatusIcon(status), color: tone.foreground),
                  const SizedBox(height: AppSpacing.xxs),
                  Text(
                    t('store_item_$name'),
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: tone.foreground,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    t('store_catalog_status_${name}_short'),
                    textAlign: TextAlign.center,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The icon of an item's state.
IconData storeItemStatusIcon(StoreItemStatus status) => switch (status) {
  StoreItemStatus.available => Icons.check_circle_outline,
  StoreItemStatus.soldOut => Icons.inventory_2_outlined,
  StoreItemStatus.hidden => Icons.visibility_off_outlined,
};

/// An item in «قائمتي» (approved look, 2026-12-22): a bigger picture (with
/// «-19%» on offer), its name and price, small coloured tags under them
/// (its state, the offer, where its picture stands), and one ⋮ for all it
/// can do; a tap edits it. In a tile's list: which section it is in, and
/// [quickLabel] («رجّعه متوفر» / «أظهره») instead of ⋮.
class StoreCatalogItemTile extends StatelessWidget {
  final StoreCatalogItem item;
  final bool busy;
  final VoidCallback onTap;
  final VoidCallback onMore;
  final String sectionName;
  final String? quickLabel;
  final VoidCallback? onQuick;

  const StoreCatalogItemTile({
    super.key,
    required this.item,
    required this.onTap,
    required this.onMore,
    this.busy = false,
    this.sectionName = '',
    this.quickLabel,
    this.onQuick,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final note = storeItemPicturesNote(context, item);
    final waiting = [
      item.image,
      ...item.moreImages,
    ].any((picture) => picture.pendingUrl.isNotEmpty);
    final gold = appToneStyle(context, AppTone.accent).solid;
    final off = item.status != StoreItemStatus.available;
    final deal = item.deal;
    final name = storeItemStatusName(item.status);
    return SwiforaCard(
      key: Key('storeCatalogItem-${item.id}'),
      onTap: onTap,
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.sm,
        AppSpacing.sm,
        AppSpacing.xxs,
        AppSpacing.sm,
      ),
      child: Row(
        children: [
          Opacity(
            opacity: off ? 0.5 : 1,
            child: Stack(
              children: [
                StoreCatalogPicture(url: item.image.shown, size: 72),
                if (deal != null)
                  PositionedDirectional(
                    top: AppSpacing.xxs,
                    start: AppSpacing.xxs,
                    child: StoreDealPercentBadge(percent: deal.percent),
                  ),
              ],
            ),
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
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: off ? theme.colorScheme.onSurfaceVariant : null,
                  ),
                ),
                StoreDealPriceLine(
                  price: [
                    storeCatalogPrice(deal?.price ?? item.price),
                    if (item.unit.isNotEmpty) item.unit,
                  ].join(' / '),
                  deal: deal,
                  style: theme.textTheme.titleMedium?.copyWith(
                    color: off ? gold.withValues(alpha: 0.6) : gold,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (sectionName.isNotEmpty)
                  Text(
                    t(
                      'store_catalog_in_section',
                    ).replaceAll('{name}', sectionName),
                    style: theme.textTheme.bodySmall,
                  ),
                const SizedBox(height: AppSpacing.xs),
                Wrap(
                  spacing: AppSpacing.xs,
                  runSpacing: AppSpacing.xs,
                  children: [
                    InkWell(
                      key: Key('storeCatalogStatusButton-${item.id}'),
                      customBorder: const StadiumBorder(),
                      onTap: busy ? null : onMore,
                      child: AppStatusChip(
                        label: t('store_item_$name'),
                        tone: storeItemStatusTone(item.status),
                        icon: storeItemStatusIcon(item.status),
                      ),
                    ),
                    if (deal != null)
                      StoreDealChip(
                        key: Key('storeCatalogDeal-${item.id}'),
                        deal: deal,
                      ),
                    if (note != null)
                      AppStatusChip(
                        key: Key('storeCatalogPictureNote-${item.id}'),
                        label: note,
                        tone: waiting ? AppTone.info : AppTone.danger,
                        icon: Icons.photo_outlined,
                      ),
                  ],
                ),
                if (item.adminHidden) ...[
                  const SizedBox(height: AppSpacing.xxs),
                  Text(
                    t(
                      'store_catalog_admin_hidden',
                    ).replaceAll('{reason}', item.adminHiddenReason),
                    key: Key('storeCatalogAdminHidden-${item.id}'),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.error,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: AppSpacing.xs),
          if (busy)
            const Padding(
              padding: EdgeInsetsDirectional.all(AppSpacing.sm),
              child: SizedBox.square(
                dimension: 24,
                child: CircularProgressIndicator(strokeWidth: 2.5),
              ),
            )
          else if (quickLabel != null)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: AppSpacing.xs),
              child: FilledButton.tonalIcon(
                key: Key('storeCatalogQuick-${item.id}'),
                onPressed: onQuick,
                icon: const Icon(Icons.check, size: 18),
                label: Text(quickLabel!),
              ),
            )
          else
            IconButton(
              key: Key('storeCatalogItemMenu-${item.id}'),
              tooltip: t('store_catalog_item_actions'),
              onPressed: onMore,
              icon: const Icon(Icons.more_vert),
            ),
        ],
      ),
    );
  }
}

/// «نفد أو مخفي»: what the store took off (owner 2026-12-15: «نفد» stays
/// until the store brings it back), found by a part of its name, back to
/// متوفر at one tap.
class StoreUnavailableItemsScreen extends StatefulWidget {
  final String token;
  final StoreCatalogService service;

  /// Opens an item to edit it.
  final Future<void> Function(StoreCatalogItem item) onOpen;

  const StoreUnavailableItemsScreen({
    super.key,
    required this.token,
    required this.service,
    required this.onOpen,
  });

  @override
  State<StoreUnavailableItemsScreen> createState() =>
      _StoreUnavailableItemsScreenState();
}

class _StoreUnavailableItemsScreenState
    extends State<StoreUnavailableItemsScreen> {
  final _search = TextEditingController();
  List<StoreCatalogItem>? _items;
  String? _error;
  String? _busy;
  int _loads = 0;

  String t(String key) => AppLocalization.get(context, key);

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final load = ++_loads;
    try {
      final items = await widget.service.findItems(
        widget.token,
        unavailable: true,
        query: _search.text,
      );
      // An older search that answered late is not shown.
      if (!mounted || load != _loads) return;
      setState(() {
        _items = items;
        _error = null;
      });
    } on StoreRequestException catch (e) {
      if (mounted && load == _loads) setState(() => _error = e.message);
    }
  }

  Future<void> _setStatus(StoreCatalogItem item, StoreItemStatus status) async {
    if (_busy != null) return;
    setState(() => _busy = item.id);
    try {
      await widget.service.setStatus(widget.token, item.id, status);
      if (mounted && status == StoreItemStatus.available) {
        AppFeedback.success(
          context,
          t('store_catalog_back_available').replaceAll('{name}', item.name),
        );
      }
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = null);
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    return Scaffold(
      appBar: AppBar(title: Text(t('store_catalog_unavailable'))),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              child: TextField(
                key: const Key('storeUnavailableSearch'),
                controller: _search,
                textInputAction: TextInputAction.search,
                maxLength: StoreCatalogService.maxItemNameLength,
                decoration: InputDecoration(
                  counterText: '',
                  prefixIcon: const Icon(Icons.search),
                  hintText: t('store_catalog_search_hint'),
                ),
                onChanged: (_) => _load(),
              ),
            ),
            Expanded(
              child: items == null
                  ? (_error != null
                        ? AppErrorState(message: _error!, onRetry: _load)
                        : const AppLoadingState())
                  : items.isEmpty
                  ? AppEmptyState(
                      icon: Icons.check_circle_outline,
                      title: t(
                        _search.text.trim().isEmpty
                            ? 'store_catalog_unavailable_none'
                            : 'store_catalog_search_none',
                      ),
                    )
                  : ListView(
                      padding: const EdgeInsetsDirectional.symmetric(
                        horizontal: AppSpacing.lg,
                      ),
                      children: [
                        for (final item in items) ...[
                          StoreCatalogItemCard(
                            item: item,
                            busy: _busy == item.id,
                            onTap: () async {
                              await widget.onOpen(item);
                              await _load();
                            },
                            onStatus: (status) => _setStatus(item, status),
                          ),
                          const SizedBox(height: AppSpacing.md),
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

/// A name to write (a section's): [initial] to change, empty for a new one.
class StoreNameDialog extends StatefulWidget {
  final String title;
  final String label;
  final String initial;
  final int maxLength;

  /// Names to pick with one tap (a new section of a perfume store:
  /// «رجالي»، «نسائي»…).
  final List<String> ideas;

  const StoreNameDialog({
    super.key,
    required this.title,
    required this.label,
    required this.maxLength,
    this.initial = '',
    this.ideas = const [],
  });

  @override
  State<StoreNameDialog> createState() => _StoreNameDialogState();
}

class _StoreNameDialogState extends State<StoreNameDialog> {
  late final _name = TextEditingController(text: widget.initial);

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _save() {
    final name = _name.text.trim();
    if (name.isEmpty) return;
    Navigator.pop(context, name);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextField(
            key: const Key('storeNameField'),
            controller: _name,
            autofocus: true,
            maxLength: widget.maxLength,
            textInputAction: TextInputAction.done,
            decoration: InputDecoration(labelText: widget.label),
            onSubmitted: (_) => _save(),
          ),
          if (widget.ideas.isNotEmpty) ...[
            Text(
              AppLocalization.get(context, 'store_catalog_category_ideas'),
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: AppSpacing.xs),
            Wrap(
              spacing: AppSpacing.xs,
              runSpacing: AppSpacing.xs,
              children: [
                for (final (i, idea) in widget.ideas.indexed)
                  ActionChip(
                    key: Key('storeNameIdea-$i'),
                    label: Text(idea),
                    onPressed: () => setState(() {
                      _name.text = idea;
                      _name.selection = TextSelection.collapsed(
                        offset: idea.length,
                      );
                    }),
                  ),
              ],
            ),
          ],
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(AppLocalization.get(context, 'cancel')),
        ),
        ElevatedButton(
          key: const Key('storeNameSave'),
          onPressed: _save,
          child: Text(AppLocalization.get(context, 'save')),
        ),
      ],
    );
  }
}

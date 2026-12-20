import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../services/localization_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_option_examples.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_deal_parts.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import 'store_item_form_screen.dart';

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
String storeCatalogPrice(double price) => '${storeOrderPrice(price)} ₪';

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
          : Image.network(
              url,
              width: size,
              height: size,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => placeholder,
            ),
    );
  }
}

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

  const StoreCatalogScreen({
    super.key,
    required this.token,
    this.service,
    this.pickImage,
    this.sectionName = '',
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
    return Scaffold(
      appBar: AppBar(
        title: Text(t('store_catalog_title')),
        actions: [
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
      // «صنف جديد» and «قسم» always at hand (the owner, 2026-12-17, layout
      // «أ»).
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
                child: Row(
                  children: [
                    Expanded(
                      flex: 2,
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
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: SizedBox(
                        height: 56,
                        child: OutlinedButton.icon(
                          key: const Key('storeCatalogAddCategory'),
                          onPressed: _busy == null ? _addCategory : null,
                          icon: const Icon(Icons.create_new_folder_outlined),
                          label: Text(t('store_catalog_category_add')),
                        ),
                      ),
                    ),
                  ],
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
          _brandRow(catalog),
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
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        if (_showHint) ...[_hint(), const SizedBox(height: AppSpacing.md)],
        _brandRow(catalog),
        if (_picturesOpen) ...[
          const SizedBox(height: AppSpacing.sm),
          _brandCard(catalog),
        ],
        const SizedBox(height: AppSpacing.md),
        _stats(catalog),
        for (final category in catalog.categories) ...[
          const SizedBox(height: AppSpacing.lg),
          _sectionCard(catalog, category),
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

  /// The store's pictures in one row; it opens their card below it.
  Widget _brandRow(StoreCatalog catalog) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final note =
        storePictureNote(context, catalog.logo) ??
        storePictureNote(context, catalog.cover) ??
        t('store_catalog_pictures_body');
    Widget shown(StoreReviewedImage image, IconData icon) => image.shown.isEmpty
        ? ColoredBox(
            color: scheme.surfaceContainerHighest,
            child: Icon(icon, size: 18, color: scheme.onSurfaceVariant),
          )
        : Image.network(
            image.shown,
            fit: BoxFit.cover,
            errorBuilder: (_, _, _) =>
                ColoredBox(color: scheme.surfaceContainerHighest),
          );
    return SwiforaCard(
      key: const Key('storeCatalogBrandRow'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.sm),
      onTap: () => setState(() => _picturesOpen = !_picturesOpen),
      child: Row(
        children: [
          SizedBox(
            width: 96,
            height: 56,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Positioned.fill(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    child: shown(catalog.cover, Icons.panorama_outlined),
                  ),
                ),
                PositionedDirectional(
                  end: -6,
                  bottom: -8,
                  child: Container(
                    padding: const EdgeInsets.all(2),
                    decoration: BoxDecoration(
                      color: theme.cardColor,
                      shape: BoxShape.circle,
                    ),
                    child: ClipOval(
                      child: SizedBox.square(
                        dimension: 32,
                        child: shown(catalog.logo, Icons.storefront_outlined),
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
                  t('store_catalog_pictures'),
                  style: theme.textTheme.titleSmall,
                ),
                Text(
                  note,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
          Text(
            t(
              _picturesOpen
                  ? 'store_catalog_close'
                  : 'store_catalog_pictures_change',
            ),
            style: theme.textTheme.labelLarge?.copyWith(color: scheme.primary),
          ),
          Icon(
            _picturesOpen ? Icons.expand_less : Icons.expand_more,
            color: scheme.primary,
          ),
        ],
      ),
    );
  }

  /// How many items and sections, and what is off the list.
  Widget _stats(StoreCatalog catalog) {
    final theme = Theme.of(context);
    final off = catalog.items
        .where((item) => item.status != StoreItemStatus.available)
        .length;
    Widget tile(String value, String label, {Key? key, VoidCallback? onTap}) {
      final warn = onTap != null;
      final tone = appToneStyle(
        context,
        warn ? AppTone.warning : AppTone.neutral,
      );
      return Expanded(
        child: Material(
          color: warn ? tone.background : theme.cardColor,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.lg),
            side: BorderSide(color: warn ? tone.border : theme.dividerColor),
          ),
          child: InkWell(
            key: key,
            borderRadius: BorderRadius.circular(AppRadius.lg),
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(
                vertical: AppSpacing.sm,
                horizontal: AppSpacing.xs,
              ),
              child: Column(
                children: [
                  Text(
                    value,
                    style: theme.textTheme.titleLarge?.copyWith(
                      fontWeight: FontWeight.w800,
                      color: warn ? tone.foreground : null,
                    ),
                  ),
                  Text(
                    label,
                    textAlign: TextAlign.center,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: warn
                          ? tone.foreground
                          : theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    return Row(
      key: const Key('storeCatalogCount'),
      children: [
        tile('${catalog.items.length}', t('store_catalog_items_label')),
        const SizedBox(width: AppSpacing.sm),
        tile('${catalog.categories.length}', t('store_catalog_sections_label')),
        if (off > 0) ...[
          const SizedBox(width: AppSpacing.sm),
          tile(
            '$off',
            t('store_catalog_unavailable'),
            key: const Key('storeCatalogUnavailableRow'),
            onTap: _openUnavailable,
          ),
        ],
      ],
    );
  }

  /// A section with its items, «+ صنف» in it, and its name or deletion
  /// under ⋮.
  Widget _sectionCard(StoreCatalog catalog, StoreCatalogCategory category) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return SwiforaCard(
      key: Key('storeCatalogSection-${category.id}'),
      padding: EdgeInsets.zero,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              AppSpacing.md,
              AppSpacing.xs,
              AppSpacing.xxs,
              AppSpacing.xs,
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(text: category.name),
                        TextSpan(
                          text: '  · ${category.items.length}',
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                      ],
                    ),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                ActionChip(
                  key: Key('storeCatalogAddItem-${category.id}'),
                  avatar: Icon(
                    Icons.add,
                    size: AppSizes.iconSm,
                    color: scheme.primary,
                  ),
                  label: Text(t('store_catalog_add_item_short')),
                  onPressed: _busy == null
                      ? () => _openItem(categoryId: category.id)
                      : null,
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
          ),
          Divider(height: 1, color: theme.dividerColor),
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
          for (final (index, item) in category.items.indexed) ...[
            if (index > 0) Divider(height: 1, color: theme.dividerColor),
            StoreCatalogItemRow(
              item: item,
              busy: _busy == item.id,
              onTap: () => _openItem(item: item),
              onStatus: () => _chooseStatus(item),
              onMore: () => _itemActions(catalog, item),
            ),
          ],
        ],
      ),
    );
  }

  /// متوفر / نفد / مخفي, each with what it means.
  Future<void> _chooseStatus(StoreCatalogItem item) async {
    final chosen = await showStoreItemStatusSheet(context, item);
    if (chosen != null && chosen != item.status && mounted) {
      await _setStatus(item, chosen);
    }
  }

  /// تعديل, نقل لقسم آخر, and apart in red, حذف.
  Future<void> _itemActions(StoreCatalog catalog, StoreCatalogItem item) async {
    final others = catalog.categories
        .where((category) => category.id != item.categoryId)
        .toList();
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (sheet) {
        final scheme = Theme.of(sheet).colorScheme;
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              _sheetTitle(sheet, item, t('store_catalog_item_actions')),
              ListTile(
                key: const Key('storeItemAction-edit'),
                leading: Icon(Icons.edit_outlined, color: scheme.primary),
                title: Text(t('store_item_edit')),
                subtitle: Text(t('store_catalog_edit_hint')),
                onTap: () => Navigator.pop(sheet, 'edit'),
              ),
              if (!item.adminHidden && item.deal == null)
                ListTile(
                  key: const Key('storeItemAction-deal'),
                  leading: Icon(
                    Icons.local_offer_outlined,
                    color: appToneStyle(sheet, AppTone.danger).solid,
                  ),
                  title: Text(t('store_deal_action')),
                  subtitle: Text(t('store_deal_action_hint')),
                  onTap: () => Navigator.pop(sheet, 'deal'),
                ),
              if (!item.adminHidden && item.deal != null) ...[
                ListTile(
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
        );
      },
    );
    if (!mounted) return;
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
          : Image.network(
              image.shown,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => empty,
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

/// متوفر / نفد / مخفي with what each means; the current one ticked. Null
/// when closed.
Future<StoreItemStatus?> showStoreItemStatusSheet(
  BuildContext context,
  StoreCatalogItem item,
) {
  String t(String key) => AppLocalization.get(context, key);
  return showModalBottomSheet<StoreItemStatus>(
    context: context,
    showDragHandle: true,
    builder: (sheet) {
      final theme = Theme.of(sheet);
      return SafeArea(
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(
            AppSpacing.md,
            0,
            AppSpacing.md,
            AppSpacing.md,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(
                  AppSpacing.sm,
                  0,
                  AppSpacing.sm,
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
                            t('store_catalog_status_title'),
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: theme.colorScheme.onSurfaceVariant,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              for (final status in StoreItemStatus.values)
                Builder(
                  builder: (context) {
                    final tone = appToneStyle(
                      context,
                      storeItemStatusTone(status),
                    );
                    final current = status == item.status;
                    final name = storeItemStatusName(status);
                    return Padding(
                      padding: const EdgeInsets.only(bottom: AppSpacing.xs),
                      child: Material(
                        color: current ? tone.background : Colors.transparent,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(AppRadius.lg),
                          side: BorderSide(
                            color: current
                                ? tone.foreground
                                : Colors.transparent,
                            width: 1.5,
                          ),
                        ),
                        child: ListTile(
                          key: Key(
                            'storeCatalogStatus-${item.id}-${status.name}',
                          ),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(AppRadius.lg),
                          ),
                          leading: CircleAvatar(
                            backgroundColor: tone.background,
                            foregroundColor: tone.foreground,
                            child: Icon(switch (status) {
                              StoreItemStatus.available =>
                                Icons.check_circle_outline,
                              StoreItemStatus.soldOut =>
                                Icons.pause_circle_outline,
                              StoreItemStatus.hidden =>
                                Icons.visibility_off_outlined,
                            }),
                          ),
                          title: Text(
                            t('store_item_$name'),
                            style: TextStyle(
                              color: tone.foreground,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          subtitle: Text(t('store_item_${name}_hint')),
                          trailing: current
                              ? Icon(Icons.check, color: tone.foreground)
                              : null,
                          onTap: () => Navigator.pop(sheet, status),
                        ),
                      ),
                    );
                  },
                ),
            ],
          ),
        ),
      );
    },
  );
}

/// An item in «قائمتي» (the owner, 2026-12-17, layout «أ»): its picture,
/// name and price, where its picture stands, and two buttons in sight: its
/// state with an arrow (متوفر ▾) and ⋮ for تعديل, نقل and حذف.
class StoreCatalogItemRow extends StatelessWidget {
  final StoreCatalogItem item;
  final bool busy;
  final VoidCallback onTap;
  final VoidCallback onStatus;
  final VoidCallback onMore;

  const StoreCatalogItemRow({
    super.key,
    required this.item,
    required this.onTap,
    required this.onStatus,
    required this.onMore,
    this.busy = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final note = storeItemPicturesNote(context, item);
    final price = appToneStyle(context, AppTone.accent).solid;
    final tone = appToneStyle(context, storeItemStatusTone(item.status));
    final off = item.status != StoreItemStatus.available;
    return InkWell(
      key: Key('storeCatalogItem-${item.id}'),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(
          AppSpacing.md,
          AppSpacing.sm,
          AppSpacing.xs,
          AppSpacing.sm,
        ),
        child: Row(
          children: [
            Opacity(
              opacity: off ? 0.5 : 1,
              child: StoreCatalogPicture(url: item.image.shown, size: 52),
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
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: off ? theme.colorScheme.onSurfaceVariant : null,
                    ),
                  ),
                  StoreDealPriceLine(
                    price: [
                      storeCatalogPrice(item.deal?.price ?? item.price),
                      if (item.unit.isNotEmpty) item.unit,
                    ].join(' / '),
                    deal: item.deal,
                    style: theme.textTheme.bodyLarge?.copyWith(
                      color: price,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  if (item.deal != null)
                    Padding(
                      padding: const EdgeInsetsDirectional.only(
                        top: AppSpacing.xxs,
                      ),
                      child: StoreDealChip(
                        key: Key('storeCatalogDeal-${item.id}'),
                        deal: item.deal!,
                      ),
                    ),
                  if (note != null)
                    Text(
                      note,
                      key: Key('storeCatalogPictureNote-${item.id}'),
                      style: theme.textTheme.bodySmall,
                    ),
                  if (item.adminHidden)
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
              ),
            ),
            const SizedBox(width: AppSpacing.xs),
            busy
                ? const SizedBox.square(
                    dimension: 24,
                    child: CircularProgressIndicator(strokeWidth: 2.5),
                  )
                : Semantics(
                    button: true,
                    label: t('store_catalog_status_title'),
                    child: Material(
                      color: tone.background,
                      shape: StadiumBorder(
                        side: BorderSide(color: tone.border),
                      ),
                      child: InkWell(
                        key: Key('storeCatalogStatusButton-${item.id}'),
                        customBorder: const StadiumBorder(),
                        onTap: onStatus,
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 40),
                          child: Padding(
                            padding: const EdgeInsetsDirectional.fromSTEB(
                              AppSpacing.sm,
                              0,
                              AppSpacing.xs,
                              0,
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  t(
                                    'store_item_${storeItemStatusName(item.status)}',
                                  ),
                                  style: theme.textTheme.labelLarge?.copyWith(
                                    color: tone.foreground,
                                  ),
                                ),
                                Icon(
                                  Icons.keyboard_arrow_down,
                                  size: 18,
                                  color: tone.foreground,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
            IconButton(
              key: Key('storeCatalogItemMenu-${item.id}'),
              tooltip: t('store_catalog_item_actions'),
              onPressed: busy ? null : onMore,
              icon: const Icon(Icons.more_vert),
            ),
          ],
        ),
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

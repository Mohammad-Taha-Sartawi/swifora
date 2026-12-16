import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../services/localization_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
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

  const StoreCatalogScreen({
    super.key,
    required this.token,
    this.service,
    this.pickImage,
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

  String t(String key) => AppLocalization.get(context, key);

  @override
  void initState() {
    super.initState();
    _load();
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

  Future<void> _addCategory() async {
    final name = await showDialog<String>(
      context: context,
      builder: (_) => StoreNameDialog(
        title: t('store_catalog_category_new'),
        label: t('store_catalog_category_name'),
        maxLength: StoreCatalogService.maxCategoryNameLength,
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

  Future<void> _openItem({StoreCatalogItem? item}) async {
    final catalog = _catalog;
    if (catalog == null || catalog.categories.isEmpty) return;
    final changed = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => StoreItemFormScreen(
          token: widget.token,
          categories: catalog.categories,
          categoryId: item?.categoryId ?? _categoryId,
          item: item,
          service: _service,
          pickImage: widget.pickImage,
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
                  height: 58,
                  child: ElevatedButton.icon(
                    key: const Key('storeCatalogNewItem'),
                    onPressed: _busy == null ? () => _openItem() : null,
                    icon: const Icon(Icons.add),
                    label: Text(t('store_catalog_new_item')),
                  ),
                ),
              ),
            ),
    );
  }

  Widget _body(StoreCatalog catalog) {
    final theme = Theme.of(context);
    final count = catalog.items.length;
    final unavailable = catalog.items
        .where((item) => item.status != StoreItemStatus.available)
        .length;
    if (catalog.categories.isEmpty) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        children: [
          _brandCard(catalog),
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
    final category = catalog.categories.firstWhere(
      (entry) => entry.id == _categoryId,
      orElse: () => catalog.categories.first,
    );
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        Text(
          t('store_catalog_count').replaceAll('{n}', '$count'),
          key: const Key('storeCatalogCount'),
          style: theme.textTheme.bodyLarge?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        _brandCard(catalog),
        if (unavailable > 0) ...[
          const SizedBox(height: AppSpacing.md),
          SwiforaActionRow(
            tapKey: const Key('storeCatalogUnavailableRow'),
            icon: Icons.visibility_off_outlined,
            tone: AppTone.neutral,
            title: t('store_catalog_unavailable'),
            subtitle: t('store_catalog_unavailable_body'),
            count: unavailable,
            onTap: _openUnavailable,
          ),
        ],
        const SizedBox(height: AppSpacing.lg),
        _categoryChips(catalog, category),
        const SizedBox(height: AppSpacing.md),
        if (category.items.isEmpty)
          Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              vertical: AppSpacing.xl,
            ),
            child: Text(
              t('store_catalog_category_empty'),
              textAlign: TextAlign.center,
              style: theme.textTheme.bodyLarge,
            ),
          ),
        for (final item in category.items) ...[
          StoreCatalogItemCard(
            item: item,
            busy: _busy == item.id,
            onTap: () => _openItem(item: item),
            onStatus: (status) => _setStatus(item, status),
          ),
          const SizedBox(height: AppSpacing.md),
        ],
      ],
    );
  }

  /// The sections as chips; the shown one can be renamed or deleted, and a
  /// "+" chip adds one.
  Widget _categoryChips(StoreCatalog catalog, StoreCatalogCategory shown) {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final category in catalog.categories) ...[
            ChoiceChip(
              key: Key('storeCatalogCategory-${category.id}'),
              label: Text(category.name),
              selected: category.id == shown.id,
              onSelected: (_) => setState(() => _categoryId = category.id),
            ),
            const SizedBox(width: AppSpacing.sm),
          ],
          PopupMenuButton<String>(
            key: const Key('storeCatalogCategoryMenu'),
            tooltip: t('store_catalog_category_menu'),
            icon: const Icon(Icons.more_horiz),
            onSelected: (choice) => switch (choice) {
              'rename' => _renameCategory(shown),
              'delete' => _deleteCategory(shown),
              _ => null,
            },
            itemBuilder: (_) => [
              PopupMenuItem(
                value: 'rename',
                child: Text(t('store_catalog_category_rename')),
              ),
              PopupMenuItem(
                value: 'delete',
                child: Text(t('store_catalog_category_delete')),
              ),
            ],
          ),
          ActionChip(
            key: const Key('storeCatalogAddCategory'),
            avatar: const Icon(Icons.add, size: AppSizes.iconSm),
            label: Text(t('store_catalog_category_add')),
            onPressed: _busy == null ? _addCategory : null,
          ),
        ],
      ),
    );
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
    final note = storePictureNote(context, item.image);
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
                    Text(
                      [
                        storeCatalogPrice(item.price),
                        if (item.unit.isNotEmpty) item.unit,
                      ].join(' / '),
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: price,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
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

  const StoreNameDialog({
    super.key,
    required this.title,
    required this.label,
    required this.maxLength,
    this.initial = '',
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
      content: TextField(
        key: const Key('storeNameField'),
        controller: _name,
        autofocus: true,
        maxLength: widget.maxLength,
        textInputAction: TextInputAction.done,
        decoration: InputDecoration(labelText: widget.label),
        onSubmitted: (_) => _save(),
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

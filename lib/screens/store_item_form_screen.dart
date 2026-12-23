import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../services/localization_service.dart';
import '../services/store_catalog_service.dart';
import '../services/store_option_examples.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/leave_guard.dart';
import '../widgets/ui/sized_picture.dart';
import 'store_catalog_screen.dart';

/// «صنف جديد» and changing an item (owner 2026-12-15): its picture (waits
/// for the team's review), name, price, unit, section, a description, and
/// its choices ("الحجم": must choose one; "إضافات": up to 3). Pops true
/// once something was saved or the item was deleted.
class StoreItemFormScreen extends StatefulWidget {
  final String token;
  final List<StoreCatalogCategory> categories;

  /// The section a new item goes in.
  final String? categoryId;

  /// The item to change; null for a new one.
  final StoreCatalogItem? item;
  final StoreCatalogService service;
  final StoreImagePicker? pickImage;

  /// The store's section («حلويات») and its kind as the server sent it
  /// ('sweets'): the form of its kind (the owner, 2026-12-18: «لكل قسم
  /// نموذج خاص فيه»), its examples and ready questions, and «بالوزن» for
  /// food sold by the kilo only.
  final String sectionName;
  final String sectionKind;

  const StoreItemFormScreen({
    super.key,
    required this.token,
    required this.categories,
    required this.service,
    this.categoryId,
    this.item,
    this.pickImage,
    this.sectionName = '',
    this.sectionKind = '',
  });

  @override
  State<StoreItemFormScreen> createState() => _StoreItemFormScreenState();
}

/// An option being written.
class _OptionEdit {
  final TextEditingController name;
  final TextEditingController price;

  _OptionEdit({String name = '', double price = 0})
    : name = TextEditingController(text: name),
      price = TextEditingController(text: price == 0 ? '' : _numberText(price));

  void dispose() {
    name.dispose();
    price.dispose();
  }
}

/// A question named like extras («إضافات», «زيادات», «صوصات»): it starts
/// on «أكثر من واحد».
final _extrasName = RegExp(r'[إاأ]ضاف|زياد|صوص|اضافة');

/// A group of options being written.
class _GroupEdit {
  final TextEditingController name;

  /// «أكثر من واحد»: the customer may take any of its answers; else one
  /// (the owner, 2026-12-18: two plain choices, no counting).
  bool many;

  /// The store pressed one of the two: its name no longer decides.
  bool manyChosen;
  final List<_OptionEdit> options;

  /// The ready question it came from: its examples stand in its boxes,
  /// and its switch shows it (a saved one is matched by its name).
  StoreOptionPreset? preset;

  _GroupEdit({
    String name = '',
    this.many = false,
    this.manyChosen = false,
    this.preset,
    List<_OptionEdit>? options,
  }) : name = TextEditingController(text: name),
       options = options ?? [_OptionEdit(), _OptionEdit()];

  void dispose() {
    name.dispose();
    for (final option in options) {
      option.dispose();
    }
  }
}

String _numberText(double value) => value == value.roundToDouble()
    ? value.toInt().toString()
    : value.toStringAsFixed(2);

/// A price written in the form: a number with up to two decimals.
double? _priceOf(String text) {
  final value = double.tryParse(text.trim().replaceAll(',', '.'));
  if (value == null || !value.isFinite) return null;
  return (value * 100).roundToDouble() / 100;
}

final _priceInput = [
  FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]')),
  LengthLimitingTextInputFormatter(8),
];

class _StoreItemFormScreenState extends State<StoreItemFormScreen> {
  final _form = GlobalKey<FormState>();
  StoreCatalogItem? get _item => widget.item;
  late final _name = TextEditingController(text: _item?.name ?? '');
  late final _description = TextEditingController(
    text: _item?.description ?? '',
  );
  late final _price = TextEditingController(
    text: widget.item == null ? '' : _numberText(widget.item!.price),
  );
  late final _unit = TextEditingController(text: _item?.unit ?? '');
  late String _categoryId = _initialCategory();
  late final List<_GroupEdit> _groups = [
    for (final group in _item?.optionGroups ?? const <StoreOptionGroup>[])
      _GroupEdit(
        name: group.name,
        many: group.max > 1,
        manyChosen: true,
        options: [
          for (final option in group.options)
            _OptionEdit(name: option.name, price: option.price),
        ],
      ),
  ];

  /// The pictures as the store arranges them (the main one first): saved
  /// ones and ones picked to send on save. Sent to the server on save.
  late final List<_Photo> _photos = [
    for (final picture in _item?.pictures ?? const <StoreReviewedImage>[])
      _Photo(saved: picture),
  ];

  /// Why the team refused the main picture, when the item has none now.
  String get _mainRejectReason =>
      (_item?.image.isEmpty ?? false) ? _item!.image.rejectReason : '';
  bool _saving = false;

  /// What the form holds, to know whether anything was changed.
  String _written() => jsonEncode([
    _name.text,
    _description.text,
    _price.text,
    _unit.text,
    _categoryId,
    _byWeight,
    for (final photo in _photos) identityHashCode(photo),
    for (final group in _groups)
      [
        group.name.text,
        group.many,
        for (final option in group.options)
          [option.name.text, option.price.text],
      ],
  ]);

  late final String _opened;

  List<Listenable> get _fields => [
    _name,
    _description,
    _price,
    _unit,
    for (final group in _groups) ...[
      group.name,
      for (final option in group.options) ...[option.name, option.price],
    ],
  ];

  String t(String key) => AppLocalization.get(context, key);

  late final _examples = storeOptionExamplesFor(
    widget.sectionName,
    kind: widget.sectionKind,
  );

  /// Sold by the kilo: a new item of a butcher's starts so; an item saved
  /// so keeps it, even if its section's kind changed since.
  late bool _byWeight =
      _item?.byWeight ?? (_examples.weight && _examples.startsByWeight);

  /// «كيف بتبيعه؟» is asked only where food is sold by the kilo.
  bool get _asksHowSold => _examples.weight || (_item?.byWeight ?? false);

  /// A saved question named like one of the ready ones goes under its
  /// switch.
  bool _linked = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_linked) return;
    _linked = true;
    for (final group in _groups) {
      final name = group.name.text.trim();
      group.preset ??= _examples.presets
          .where(
            (preset) =>
                _ex(preset.question) == name &&
                !_groups.any((other) => identical(other.preset, preset)),
          )
          .firstOrNull;
    }
    _opened = _written();
  }

  String _initialCategory() {
    final ids = widget.categories.map((category) => category.id).toList();
    final wanted = widget.item?.categoryId ?? widget.categoryId;
    return ids.contains(wanted) ? wanted! : ids.first;
  }

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    _price.dispose();
    _unit.dispose();
    for (final group in _groups) {
      group.dispose();
    }
    super.dispose();
  }

  Future<void> _addPhoto() async {
    if (_photos.length >= StoreCatalogService.maxItemPictures) return;
    final source = await askPictureSource(context);
    if (source is! ImageSource || !mounted) return;
    final picked = await (widget.pickImage ?? pickStoreImage)(source);
    if (picked == null || !mounted) return;
    setState(() => _photos.add(_Photo(picked: picked)));
  }

  void _removePhoto(int index) => setState(() => _photos.removeAt(index));

  /// «خليها الرئيسية»: swaps places with the main one (as the server does).
  void _makeMain(int index) => setState(() {
    final main = _photos[0];
    _photos[0] = _photos[index];
    _photos[index] = main;
  });

  /// Brings the item's pictures on the server to [_photos]: removes the
  /// ones taken off, sends the new ones, then puts them in order (each
  /// move swaps with the main one). True when a new picture was sent.
  Future<bool> _sendPhotos(String id) async {
    final service = widget.service;
    final token = widget.token;
    // What the server holds, by what each shows.
    final server = [for (final p in _item?.pictures ?? const []) p.shown];
    final kept = {
      for (final photo in _photos)
        if (photo.saved != null) photo.saved!.shown,
    };
    for (var i = server.length - 1; i >= 0; i--) {
      if (kept.contains(server[i])) continue;
      await service.removeItemImage(token, id, slot: i);
      server.removeAt(i);
    }
    final wanted = <String>[];
    var sent = false;
    for (final photo in _photos) {
      final picked = photo.picked;
      if (picked == null) {
        wanted.add(photo.saved!.shown);
        continue;
      }
      final item = await service.setItemImage(
        token,
        id,
        picked,
        slot: server.length,
      );
      final pictures = item.pictures;
      if (pictures.length <= server.length) continue;
      server.add(pictures[server.length].shown);
      wanted.add(server.last);
      sent = true;
    }
    void swap(int slot) {
      final main = server[0];
      server[0] = server[slot];
      server[slot] = main;
    }

    for (var place = wanted.length - 1; place >= 1; place--) {
      if (place >= server.length || server[place] == wanted[place]) continue;
      final at = server.indexOf(wanted[place]);
      if (at < 0) continue;
      if (at != 0) {
        await service.makeMainItemImage(token, id, at);
        swap(at);
      }
      await service.makeMainItemImage(token, id, place);
      swap(place);
    }
    return sent;
  }

  /// The choices as the server takes them, or null after telling the store
  /// what to fix.
  List<StoreOptionGroup>? _optionGroups() {
    final groups = <StoreOptionGroup>[];
    for (final group in _groups) {
      final name = group.name.text.trim();
      if (name.isEmpty) {
        AppFeedback.error(context, t('store_item_group_name_required'));
        return null;
      }
      final options = <StoreItemOption>[];
      for (final option in group.options) {
        final optionName = option.name.text.trim();
        if (optionName.isEmpty) continue;
        final price = option.price.text.trim().isEmpty
            ? 0.0
            : _priceOf(option.price.text);
        if (price == null ||
            price < 0 ||
            price > StoreCatalogService.maxOptionPrice) {
          AppFeedback.error(
            context,
            t(
              'store_item_option_price_invalid',
            ).replaceAll('{name}', optionName),
          );
          return null;
        }
        options.add(StoreItemOption(name: optionName, price: price));
      }
      if (options.isEmpty) {
        AppFeedback.error(
          context,
          t('store_item_group_needs_option').replaceAll('{name}', name),
        );
        return null;
      }
      if (options.map((option) => option.name).toSet().length !=
          options.length) {
        AppFeedback.error(
          context,
          t('store_item_option_duplicate').replaceAll('{name}', name),
        );
        return null;
      }
      // «أكثر من واحد»: any of its answers.
      final max = group.many ? options.length : 1;
      groups.add(
        StoreOptionGroup(
          name: name,
          // Never required (the owner, 2026-12-17).
          min: 0,
          max: max,
          options: options,
        ),
      );
    }
    return groups;
  }

  Future<void> _save() async {
    if (_saving || !(_form.currentState?.validate() ?? false)) return;
    final groups = _optionGroups();
    if (groups == null) return;
    final draft = StoreItemDraft(
      categoryId: _categoryId,
      name: _name.text.trim(),
      description: _description.text.trim(),
      price: _priceOf(_price.text)!,
      // By the kilo the server writes «كيلو».
      unit: _byWeight ? '' : _unit.text.trim(),
      byWeight: _byWeight,
      optionGroups: groups,
    );
    setState(() => _saving = true);
    try {
      final item = _item;
      final saved = item == null
          ? await widget.service.addItem(widget.token, draft)
          : await widget.service.editItem(widget.token, item.id, draft);
      final sent = await _sendPhotos(saved.id);
      if (!mounted) return;
      AppFeedback.success(
        context,
        t(sent ? 'store_item_saved_picture' : 'store_item_saved'),
      );
      Navigator.pop(context, true);
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _delete() async {
    final item = _item;
    if (item == null || _saving) return;
    final sure = await showAppConfirmDialog(
      context,
      title: t('store_item_delete'),
      message: t('store_item_delete_body').replaceAll('{name}', item.name),
      confirmLabel: t('delete'),
      destructive: true,
    );
    if (!sure || !mounted) return;
    setState(() => _saving = true);
    try {
      await widget.service.deleteItem(widget.token, item.id);
      if (mounted) Navigator.pop(context, true);
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return LeaveGuard(
      changed: () => _written() != _opened,
      fields: _fields,
      child: _page(context),
    );
  }

  Widget _page(BuildContext context) {
    final item = _item;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          t(item == null ? 'store_catalog_new_item' : 'store_item_edit'),
        ),
        actions: [
          if (item != null)
            IconButton(
              key: const Key('storeItemDelete'),
              tooltip: t('store_item_delete'),
              onPressed: _saving ? null : _delete,
              icon: Icon(
                Icons.delete_outline,
                color: Theme.of(context).colorScheme.error,
              ),
            ),
        ],
      ),
      // «صفحة وحدة مرتّبة» (the owner's choice «ب», 2026-12-22): how the
      // customer sees it on top, then numbered cards: الصور، الاسم
      // والسعر، وين بدك تحطه؟، الزبون بيختار إشي؟ (each ✓ once done),
      // and «حفظ الصنف» always at hand below.
      body: SafeArea(
        child: Form(
          key: _form,
          child: ListView(
            padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
            children: [
              _livePreview(),
              const SizedBox(height: AppSpacing.md),
              _step(
                key: const Key('storeItemStep-pictures'),
                number: 1,
                done: _photos.isNotEmpty,
                title: t('store_item_pictures'),
                note: t(
                  'store_item_pictures_max',
                ).replaceAll('{n}', '${StoreCatalogService.maxItemPictures}'),
                child: _pictures(),
              ),
              const SizedBox(height: AppSpacing.md),
              _step(
                key: const Key('storeItemStep-namePrice'),
                number: 2,
                done: _namePriceDone,
                title: t('store_item_step_name_price'),
                child: _namePrice(),
              ),
              const SizedBox(height: AppSpacing.md),
              _step(
                key: const Key('storeItemStep-section'),
                number: 3,
                done: false,
                title: t('store_item_category'),
                child: _sections(),
              ),
              const SizedBox(height: AppSpacing.md),
              _step(
                key: const Key('storeItemStep-choices'),
                number: 4,
                done: false,
                title: t('store_item_step_choices'),
                note: t('store_item_optional'),
                child: _choices(),
              ),
            ],
          ),
        ),
      ),
      bottomNavigationBar: SafeArea(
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
              key: const Key('storeItemSave'),
              onPressed: _saving ? null : _save,
              icon: _saving
                  ? const SizedBox(
                      width: 24,
                      height: 24,
                      child: CircularProgressIndicator(strokeWidth: 2.5),
                    )
                  : const Icon(Icons.check),
              label: Text(t('store_item_save')),
            ),
          ),
        ),
      ),
    );
  }

  /// The name and the price both written: the second card's ✓.
  bool get _namePriceDone {
    final price = _priceOf(_price.text);
    return _name.text.trim().isNotEmpty &&
        price != null &&
        price > 0 &&
        price <= StoreCatalogService.maxPrice;
  }

  void _typed(String _) => setState(() {});

  /// A numbered card: its number (✓ once done), its title, a small note.
  Widget _step({
    required Key key,
    required int number,
    required bool done,
    required String title,
    String? note,
    required Widget child,
  }) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final success = appToneStyle(context, AppTone.success);
    return SwiforaCard(
      key: key,
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 28,
                height: 28,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: done ? success.solid : scheme.primary,
                ),
                child: done
                    ? Icon(Icons.check, size: 18, color: success.onSolid)
                    : Text(
                        '$number',
                        style: theme.textTheme.labelLarge?.copyWith(
                          color: scheme.onPrimary,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Flexible(
                child: Text(
                  title,
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              if (note != null) ...[
                const SizedBox(width: AppSpacing.xs),
                Text(
                  note,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: AppSpacing.md),
          child,
        ],
      ),
    );
  }

  /// «هيك بيشوفه الزبون»: the first picture, the name and the price as
  /// they are being written («من» when a choice adds to it).
  Widget _livePreview() {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final gold = appToneStyle(context, AppTone.accent).solid;
    final name = _name.text.trim();
    final price = _priceOf(_price.text);
    final priced = price != null && price > 0;
    final adds = _groups.any(
      (group) =>
          group.options.any((option) => (_priceOf(option.price.text) ?? 0) > 0),
    );
    var priceText = priced ? storeCatalogPrice(price) : '— ₪';
    if (priced && adds) {
      priceText = t('store_item_price_from').replaceAll('{price}', priceText);
    }
    final unit = _byWeight ? t('store_item_kilo') : _unit.text.trim();
    if (unit.isNotEmpty) priceText = '$priceText / $unit';
    const size = 64.0;
    final first = _photos.firstOrNull;
    final picture = first?.picked != null
        ? ClipRRect(
            borderRadius: BorderRadius.circular(AppRadius.md),
            child: Image(
              image: sizedPicture(
                context,
                MemoryImage(first!.picked!.bytes),
                width: size,
                height: size,
              ),
              width: size,
              height: size,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) =>
                  const StoreCatalogPicture(url: '', size: size),
            ),
          )
        : StoreCatalogPicture(url: first?.saved?.shown ?? '', size: size);
    return Container(
      key: const Key('storeItemLivePreview'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.sm),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Row(
        children: [
          picture,
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(
                      Icons.visibility_outlined,
                      size: 16,
                      color: scheme.primary,
                    ),
                    const SizedBox(width: AppSpacing.xxs),
                    Text(
                      t('store_item_live_preview'),
                      style: theme.textTheme.labelMedium?.copyWith(
                        color: scheme.primary,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
                Text(
                  name.isEmpty ? t('store_item_live_name') : name,
                  key: const Key('storeItemLiveName'),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: name.isEmpty ? scheme.onSurfaceVariant : null,
                  ),
                ),
                Text(
                  priceText,
                  key: const Key('storeItemLivePrice'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    color: gold,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  /// The second card: اسمه، بالحبة ولا بالوزن؟، السعر وبتبيعه بـ، and a
  /// sentence about it.
  Widget _namePrice() {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextFormField(
          key: const Key('storeItemName'),
          controller: _name,
          maxLength: StoreCatalogService.maxItemNameLength,
          textInputAction: TextInputAction.next,
          onChanged: _typed,
          decoration: InputDecoration(
            labelText: t('store_item_name'),
            hintText: _hint(_ex(_examples.itemName)),
          ),
          validator: (value) => (value ?? '').trim().isEmpty
              ? t('store_item_name_required')
              : null,
        ),
        const SizedBox(height: AppSpacing.sm),
        if (_asksHowSold) ...[
          _howSold(),
          const SizedBox(height: AppSpacing.md),
        ],
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: TextFormField(
                key: const Key('storeItemPrice'),
                controller: _price,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                inputFormatters: _priceInput,
                onChanged: _typed,
                decoration: InputDecoration(
                  labelText: t(
                    _byWeight ? 'store_item_price_kilo' : 'store_item_price',
                  ),
                  suffixText: '₪',
                ),
                validator: (value) {
                  final price = _priceOf(value ?? '');
                  return price == null ||
                          price <= 0 ||
                          price > StoreCatalogService.maxPrice
                      ? t('store_item_price_invalid')
                      : null;
                },
              ),
            ),
            // By the kilo there is no unit to write: «كيلو».
            if (!_byWeight) ...[
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: TextFormField(
                  key: const Key('storeItemUnit'),
                  controller: _unit,
                  maxLength: StoreCatalogService.maxUnitLength,
                  onChanged: _typed,
                  decoration: InputDecoration(
                    labelText: t('store_item_unit'),
                    hintText: _hint(_ex(_examples.unit)),
                    counterText: '',
                  ),
                ),
              ),
            ],
          ],
        ),
        if (_byWeight)
          Padding(
            key: const Key('storeItemWeightNote'),
            padding: const EdgeInsetsDirectional.only(top: AppSpacing.xs),
            child: Text(
              t('store_item_weight_note'),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        const SizedBox(height: AppSpacing.md),
        TextFormField(
          key: const Key('storeItemDescription'),
          controller: _description,
          maxLength: StoreCatalogService.maxItemDescriptionLength,
          minLines: 2,
          maxLines: 4,
          decoration: InputDecoration(
            labelText: t('store_item_description'),
            hintText: _hint(_ex(_examples.description)),
          ),
        ),
      ],
    );
  }

  /// «وين بدك تحطه؟»: the store's sections as buttons, all in sight.
  Widget _sections() => Wrap(
    key: const Key('storeItemCategory'),
    spacing: AppSpacing.sm,
    runSpacing: AppSpacing.sm,
    children: [
      for (final category in widget.categories)
        ChoiceChip(
          key: Key('storeItemCategory-${category.id}'),
          label: Text(category.name),
          selected: category.id == _categoryId,
          onSelected: (_) => setState(() => _categoryId = category.id),
        ),
    ],
  );

  /// The picture: the one chosen, or the item's (its review note), or
  /// «صور المنتج (لحد 3)» (the owner, 2026-12-20): up to 3 boxes in the
  /// app's own colours; the first is «الرئيسية» (the list's picture), a tap
  /// on another makes it the main one, ✕ removes one, and the empty box
  /// adds one. Each new picture waits for the team when the item is saved.
  Widget _pictures() {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final photos = _photos;
    final notes = <String>[
      if (photos.any((photo) => photo.picked != null))
        t('store_item_picture_on_save'),
      for (final photo in photos)
        if (photo.saved != null &&
            photo.saved!.pendingUrl.isEmpty &&
            photo.saved!.rejectReason.isNotEmpty)
          storePictureNote(context, photo.saved!)!,
      if (photos.isEmpty && _mainRejectReason.isNotEmpty)
        t(
          'store_catalog_picture_rejected',
        ).replaceAll('{reason}', _mainRejectReason),
    ];
    return Column(
      key: const Key('storeItemPicture'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          t('store_item_pictures_main_hint'),
          style: theme.textTheme.bodySmall?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        Wrap(
          spacing: AppSpacing.sm,
          runSpacing: AppSpacing.sm,
          children: [
            for (var i = 0; i < photos.length; i++) _photoBox(i),
            if (photos.length < StoreCatalogService.maxItemPictures)
              _addPhotoBox(),
          ],
        ),
        if (photos.length > 1) ...[
          const SizedBox(height: AppSpacing.xs),
          Text(
            t('store_item_pictures_count')
                .replaceAll('{n}', '${photos.length}')
                .replaceAll('{max}', '${StoreCatalogService.maxItemPictures}'),
            key: const Key('storeItemPicturesCount'),
            style: theme.textTheme.bodySmall?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
        for (final note in notes)
          Padding(
            padding: const EdgeInsetsDirectional.only(top: AppSpacing.xxs),
            child: Text(
              note,
              key: const Key('storeItemPictureNote'),
              style: theme.textTheme.bodySmall,
            ),
          ),
      ],
    );
  }

  static const double _photoSize = 92;

  /// One picture: «الرئيسية» on the first, «بالمراجعة» while it waits, «مرفوضة»
  /// when the team refused its replacement; a tap makes it the main one.
  Widget _photoBox(int index) {
    final scheme = Theme.of(context).colorScheme;
    final photo = _photos[index];
    final saved = photo.saved;
    final picked = photo.picked;
    final (String? label, AppTone tone) = index == 0
        ? (t('store_item_picture_main'), AppTone.primary)
        : picked != null || (saved?.pendingUrl.isNotEmpty ?? false)
        ? (t('store_item_picture_waiting'), AppTone.warning)
        : (saved?.rejectReason.isNotEmpty ?? false)
        ? (t('store_item_picture_refused'), AppTone.danger)
        : (null, AppTone.neutral);
    final style = appToneStyle(context, tone);
    final picture = picked != null
        ? ClipRRect(
            borderRadius: BorderRadius.circular(AppRadius.lg),
            child: Image(
              image: sizedPicture(
                context,
                MemoryImage(picked.bytes),
                width: _photoSize,
                height: _photoSize,
              ),
              width: _photoSize,
              height: _photoSize,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) =>
                  const StoreCatalogPicture(url: '', size: _photoSize),
            ),
          )
        : StoreCatalogPicture(url: saved?.shown ?? '', size: _photoSize);
    return SizedBox(
      width: _photoSize + 8,
      height: _photoSize + 8,
      child: Stack(
        children: [
          PositionedDirectional(
            top: 8,
            end: 8,
            child: InkWell(
              key: Key('storeItemPhoto:$index'),
              borderRadius: BorderRadius.circular(AppRadius.lg),
              onTap: _saving || index == 0 ? null : () => _makeMain(index),
              child: DecoratedBox(
                position: DecorationPosition.foreground,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(AppRadius.lg),
                  border: index == 0
                      ? Border.all(color: scheme.primary, width: 2)
                      : null,
                ),
                child: picture,
              ),
            ),
          ),
          if (label != null)
            PositionedDirectional(
              bottom: 4,
              end: 12,
              child: Container(
                key: index == 0 ? const Key('storeItemPhotoMain') : null,
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                decoration: BoxDecoration(
                  color: style.solid,
                  borderRadius: BorderRadius.circular(AppRadius.sm),
                ),
                child: Text(
                  label,
                  style: TextStyle(
                    color: style.onSolid,
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
          PositionedDirectional(
            top: 0,
            start: 0,
            child: Material(
              color: scheme.surface,
              shape: CircleBorder(
                side: BorderSide(color: scheme.outlineVariant),
              ),
              child: InkWell(
                key: Key('storeItemPhotoRemove:$index'),
                customBorder: const CircleBorder(),
                onTap: _saving ? null : () => _removePhoto(index),
                child: Padding(
                  padding: const EdgeInsets.all(3),
                  child: Icon(Icons.close, size: 16, color: scheme.onSurface),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// The empty box: «أضف صورة».
  Widget _addPhotoBox() {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: 8, end: 8),
      child: InkWell(
        key: const Key('storeItemPhotoAdd'),
        borderRadius: BorderRadius.circular(AppRadius.lg),
        onTap: _saving ? null : _addPhoto,
        child: Container(
          width: _photoSize,
          height: _photoSize,
          decoration: BoxDecoration(
            color: scheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(AppRadius.lg),
            border: Border.all(color: scheme.outline, width: 1.2),
          ),
          alignment: Alignment.center,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.add_a_photo_outlined, color: scheme.primary),
              const SizedBox(height: 2),
              Text(
                t('store_catalog_picture_add'),
                style: theme.textTheme.labelSmall?.copyWith(
                  color: scheme.primary,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// A group of choices: its name, whether the customer must choose, how
  /// many they may choose, and its options with their extra price.
  /// The examples' language: the app's.
  String _ex(StoreExampleText text) =>
      storeExampleText(text, AppLocalization.isArabic(context));

  String _hint(String text) => t('store_item_example').replaceAll('{x}', text);

  /// «كيف بتبيعه؟ بالحبة / بالوزن (كيلو)» (the owner, 2026-12-18): by
  /// the kilo, the price is for one kilo and the customer picks ربع، نص،
  /// كيلو or any quarter.
  Widget _howSold() {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(t('store_item_sell_by'), style: theme.textTheme.titleSmall),
        const SizedBox(height: AppSpacing.xs),
        SegmentedButton<bool>(
          key: const Key('storeItemSellBy'),
          showSelectedIcon: false,
          segments: [
            ButtonSegment(
              value: false,
              icon: const Icon(Icons.inventory_2_outlined, size: 18),
              label: Text(
                t('store_item_by_piece'),
                key: const Key('storeItemByPiece'),
              ),
            ),
            ButtonSegment(
              value: true,
              icon: const Icon(Icons.scale_outlined, size: 18),
              label: Text(
                t('store_item_by_weight'),
                key: const Key('storeItemByWeight'),
              ),
            ),
          ],
          selected: {_byWeight},
          onSelectionChanged: (value) =>
              setState(() => _byWeight = value.first),
        ),
      ],
    );
  }

  /// «الزبون بيختار إشي؟»: what it means by this store's examples, the
  /// store's ready ones as switches (on: its card right under it), the
  /// others' cards, and «+ إشي ثاني».
  Widget _choices() {
    final theme = Theme.of(context);
    final presets = _examples.presets;
    // Each ready one shows its own card under its switch.
    final underSwitch = <int>{};
    final presetAt = <int, int>{};
    for (final (i, preset) in presets.indexed) {
      final at = _groups.indexWhere((group) => identical(group.preset, preset));
      if (at >= 0) {
        presetAt[i] = at;
        underSwitch.add(at);
      }
    }
    final room = _groups.length < StoreCatalogService.maxOptionGroups;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          _ex(_examples.intro),
          key: const Key('storeItemOptionsHelp'),
          style: theme.textTheme.bodyMedium?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
        for (final (i, preset) in presets.indexed) ...[
          _presetSwitch(i, preset, presetAt[i], room),
          if (presetAt[i] != null) ...[
            _groupCard(presetAt[i]!, _groups[presetAt[i]!]),
            const SizedBox(height: AppSpacing.sm),
          ],
        ],
        for (final (index, group) in _groups.indexed)
          if (!underSwitch.contains(index)) ...[
            const SizedBox(height: AppSpacing.sm),
            _groupCard(index, group),
          ],
        if (room)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton.icon(
              key: const Key('storeItemAddGroup'),
              onPressed: () => _addGroup(null),
              icon: const Icon(Icons.add),
              label: Text(t('store_item_options_other')),
            ),
          ),
      ],
    );
  }

  /// A ready one («أحجام», «تغليف هدية»): on, its card opens with its
  /// examples; off, it goes.
  Widget _presetSwitch(int i, StoreOptionPreset preset, int? at, bool room) {
    final theme = Theme.of(context);
    final examples = preset.answers
        .take(3)
        .map((answer) => _ex(answer.name))
        .join(' · ');
    return SwitchListTile(
      key: Key('storeItemAddPreset-$i'),
      contentPadding: EdgeInsets.zero,
      value: at != null,
      title: Text(
        _ex(preset.button),
        style: theme.textTheme.titleSmall?.copyWith(
          fontWeight: FontWeight.w800,
        ),
      ),
      subtitle: examples.isEmpty ? null : Text(_hint(examples)),
      onChanged: at == null && !room
          ? null
          : (on) {
              if (on) {
                _addGroup(preset);
              } else {
                setState(() => _groups.removeAt(at!).dispose());
              }
            },
    );
  }

  /// A ready question comes with its name and settings, and as many empty
  /// answers as its examples (they stand grey inside).
  void _addGroup(StoreOptionPreset? preset) => setState(() {
    if (preset == null) {
      _groups.add(_GroupEdit());
      return;
    }
    final rows = preset.answers.length.clamp(2, StoreCatalogService.maxOptions);
    _groups.add(
      _GroupEdit(
        name: _ex(preset.question),
        many: preset.max > 1,
        preset: preset,
        options: [for (var i = 0; i < rows; i++) _OptionEdit()],
      ),
    );
  });

  Widget _groupCard(int index, _GroupEdit group) {
    final theme = Theme.of(context);
    final example = group.preset ?? _examples.sample;
    final count = group.options.length;
    // How the customer's preview shows it: one, or any of them.
    final max = group.many ? (count < 1 ? 1 : count) : 1;
    void changed(String _) => setState(() {});
    void named(String value) => setState(() {
      if (!group.manyChosen && _extrasName.hasMatch(value)) group.many = true;
    });
    return SwiforaCard(
      key: Key('storeItemGroup-$index'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  key: Key('storeItemGroupName-$index'),
                  controller: group.name,
                  maxLength: StoreCatalogService.maxOptionNameLength,
                  onChanged: named,
                  decoration: InputDecoration(
                    labelText: t('store_item_group_name'),
                    floatingLabelBehavior: FloatingLabelBehavior.always,
                    hintText: _hint(_ex(example.question)),
                    counterText: '',
                  ),
                ),
              ),
              IconButton(
                key: Key('storeItemGroupRemove-$index'),
                tooltip: t('store_item_group_remove'),
                onPressed: () => setState(() {
                  _groups.removeAt(index).dispose();
                }),
                icon: Icon(Icons.close, color: theme.colorScheme.error),
              ),
            ],
          ),
          // Every question is optional (the owner, 2026-12-17): the
          // customer may order without answering it.
          Padding(
            key: Key('storeItemGroupOptionalNote-$index'),
            padding: const EdgeInsetsDirectional.symmetric(
              vertical: AppSpacing.sm,
            ),
            child: Row(
              children: [
                Icon(
                  Icons.info_outline,
                  size: 20,
                  color: theme.colorScheme.onSurfaceVariant,
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    t('store_item_group_optional_note'),
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
              ],
            ),
          ),
          // One answer or several: two plain choices (the owner,
          // 2026-12-18).
          Text(
            t('store_item_group_max_title'),
            style: theme.textTheme.titleSmall,
          ),
          const SizedBox(height: AppSpacing.xs),
          SizedBox(
            width: double.infinity,
            child: SegmentedButton<bool>(
              key: Key('storeItemGroupHowMany-$index'),
              showSelectedIcon: false,
              segments: [
                ButtonSegment(
                  value: false,
                  icon: Icon(
                    group.many
                        ? Icons.radio_button_unchecked
                        : Icons.radio_button_checked,
                    size: 18,
                  ),
                  label: Text(
                    t('store_item_group_max_one'),
                    key: Key('storeItemGroupOne-$index'),
                  ),
                ),
                ButtonSegment(
                  value: true,
                  icon: Icon(
                    group.many
                        ? Icons.check_box_outlined
                        : Icons.check_box_outline_blank,
                    size: 18,
                  ),
                  label: Text(
                    t('store_item_group_max_many'),
                    key: Key('storeItemGroupMany-$index'),
                  ),
                ),
              ],
              selected: {group.many},
              onSelectionChanged: (value) => setState(() {
                group.many = value.first;
                group.manyChosen = true;
              }),
            ),
          ),
          for (final (row, option) in group.options.indexed)
            Padding(
              padding: const EdgeInsetsDirectional.only(top: AppSpacing.sm),
              child: Row(
                children: [
                  Expanded(
                    flex: 3,
                    child: TextField(
                      key: Key('storeItemOptionName-$index-$row'),
                      controller: option.name,
                      maxLength: StoreCatalogService.maxOptionNameLength,
                      onChanged: changed,
                      decoration: InputDecoration(
                        labelText: t('store_item_option_name'),
                        floatingLabelBehavior: FloatingLabelBehavior.always,
                        hintText: row < example.answers.length
                            ? _hint(_ex(example.answers[row].name))
                            : null,
                        counterText: '',
                      ),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    flex: 2,
                    child: TextField(
                      key: Key('storeItemOptionPrice-$index-$row'),
                      controller: option.price,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      inputFormatters: _priceInput,
                      onChanged: changed,
                      decoration: InputDecoration(
                        labelText: t('store_item_option_price'),
                        floatingLabelBehavior: FloatingLabelBehavior.always,
                        hintText:
                            row < example.answers.length &&
                                example.answers[row].price > 0
                            ? _numberText(example.answers[row].price)
                            : '0',
                        prefixText: '+',
                        suffixText: '₪',
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: t('store_item_option_remove'),
                    onPressed: count > 1
                        ? () => setState(() {
                            group.options.removeAt(row).dispose();
                          })
                        : null,
                    icon: const Icon(Icons.remove_circle_outline),
                  ),
                ],
              ),
            ),
          if (count < StoreCatalogService.maxOptions)
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                key: Key('storeItemAddOption-$index'),
                onPressed: () =>
                    setState(() => group.options.add(_OptionEdit())),
                icon: const Icon(Icons.add),
                label: Text(t('store_item_add_option')),
              ),
            ),
          _groupPreview(index, group, example, max),
        ],
      ),
    );
  }

  /// The question as the customer sees it: what was written, or this
  /// store's examples until an answer is.
  Widget _groupPreview(
    int index,
    _GroupEdit group,
    StoreOptionPreset example,
    int max,
  ) {
    final theme = Theme.of(context);
    final muted = theme.colorScheme.onSurfaceVariant;
    final written = [
      for (final option in group.options)
        if (option.name.text.trim().isNotEmpty)
          (
            name: option.name.text.trim(),
            price: _priceOf(option.price.text) ?? 0,
          ),
    ];
    final isExample = written.isEmpty;
    final answers = isExample
        ? [
            for (final answer in example.answers)
              (name: _ex(answer.name), price: answer.price),
          ]
        : written;
    final typed = group.name.text.trim();
    final name = typed.isEmpty ? _ex(example.question) : typed;
    final tone = appToneStyle(context, AppTone.neutral);
    // The same words the customer sees above the question.
    final rule = max == 1
        ? t('store_menu_optional')
        : t('store_menu_optional_many');
    return Container(
      key: Key('storeItemGroupPreview-$index'),
      margin: const EdgeInsetsDirectional.only(top: AppSpacing.sm),
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest.withValues(alpha: 0.5),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            t(
              isExample
                  ? 'store_item_preview_example'
                  : 'store_item_preview_title',
            ),
            style: theme.textTheme.labelMedium?.copyWith(color: muted),
          ),
          const SizedBox(height: AppSpacing.xs),
          Row(
            children: [
              Expanded(
                child: Text(
                  name,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Container(
                padding: const EdgeInsetsDirectional.symmetric(
                  horizontal: AppSpacing.sm,
                  vertical: 2,
                ),
                decoration: BoxDecoration(
                  color: tone.background,
                  borderRadius: BorderRadius.circular(AppRadius.pill),
                ),
                child: Text(
                  rule,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: tone.foreground,
                  ),
                ),
              ),
            ],
          ),
          for (final answer in answers)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(
                children: [
                  Icon(
                    max == 1
                        ? Icons.radio_button_unchecked
                        : Icons.check_box_outline_blank,
                    size: 18,
                    color: muted,
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(child: Text(answer.name)),
                  Text(
                    answer.price > 0
                        ? '+ ${storeCatalogPrice(answer.price)}'
                        : t('store_item_preview_free'),
                    style: theme.textTheme.bodySmall?.copyWith(color: muted),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// One of an item's pictures on the form: saved on the server, or picked
/// to send on save.
class _Photo {
  final StoreReviewedImage? saved;
  final StorePickedImage? picked;

  const _Photo({this.saved, this.picked});
}

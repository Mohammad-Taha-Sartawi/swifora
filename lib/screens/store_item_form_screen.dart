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

  /// The ready question it came from: its examples stand in its boxes.
  final StoreOptionPreset? preset;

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

  /// A picture chosen to send on save, or the item's picture to remove.
  StorePickedImage? _picked;
  bool _removePicture = false;
  bool _saving = false;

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

  Future<void> _choosePicture() async {
    final hasPicture =
        _picked != null || (!_removePicture && !(_item?.image.isEmpty ?? true));
    final source = await askPictureSource(context, canRemove: hasPicture);
    if (source == null || !mounted) return;
    if (source == 'remove') {
      setState(() {
        _picked = null;
        _removePicture = true;
      });
      return;
    }
    final picked = await (widget.pickImage ?? pickStoreImage)(
      source as ImageSource,
    );
    if (picked == null || !mounted) return;
    setState(() {
      _picked = picked;
      _removePicture = false;
    });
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
      final picked = _picked;
      if (picked != null) {
        await widget.service.setItemImage(widget.token, saved.id, picked);
      } else if (_removePicture && !(item?.image.isEmpty ?? true)) {
        await widget.service.removeItemImage(widget.token, saved.id);
      }
      if (!mounted) return;
      AppFeedback.success(
        context,
        t(picked != null ? 'store_item_saved_picture' : 'store_item_saved'),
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
      body: SafeArea(
        child: Form(
          key: _form,
          child: ListView(
            padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
            children: [
              _picture(),
              const SizedBox(height: AppSpacing.lg),
              TextFormField(
                key: const Key('storeItemName'),
                controller: _name,
                maxLength: StoreCatalogService.maxItemNameLength,
                textInputAction: TextInputAction.next,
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
                      decoration: InputDecoration(
                        labelText: t(
                          _byWeight
                              ? 'store_item_price_kilo'
                              : 'store_item_price',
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
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
              const SizedBox(height: AppSpacing.md),
              DropdownButtonFormField<String>(
                key: const Key('storeItemCategory'),
                initialValue: _categoryId,
                decoration: InputDecoration(
                  labelText: t('store_item_category'),
                ),
                items: [
                  for (final category in widget.categories)
                    DropdownMenuItem(
                      value: category.id,
                      child: Text(category.name),
                    ),
                ],
                onChanged: (value) {
                  if (value != null) setState(() => _categoryId = value);
                },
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
              const SizedBox(height: AppSpacing.md),
              _optionsHelp(),
              const SizedBox(height: AppSpacing.md),
              for (final (index, group) in _groups.indexed) ...[
                _groupCard(index, group),
                const SizedBox(height: AppSpacing.md),
              ],
              if (_groups.length < StoreCatalogService.maxOptionGroups)
                _readyButtons(),
              const SizedBox(height: AppSpacing.xl),
              SizedBox(
                height: 58,
                child: ElevatedButton(
                  key: const Key('storeItemSave'),
                  onPressed: _saving ? null : _save,
                  child: _saving
                      ? const SizedBox(
                          width: 24,
                          height: 24,
                          child: CircularProgressIndicator(strokeWidth: 2.5),
                        )
                      : Text(t('store_item_save')),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// The picture: the one chosen, or the item's (its review note), or
  /// "أضف صورة".
  Widget _picture() {
    final theme = Theme.of(context);
    final item = _item;
    final picked = _picked;
    final current = _removePicture ? '' : item?.image.shown ?? '';
    final note = picked != null
        ? t('store_item_picture_on_save')
        : _removePicture || item == null
        ? null
        : storePictureNote(context, item.image);
    return Center(
      child: InkWell(
        key: const Key('storeItemPicture'),
        borderRadius: BorderRadius.circular(AppRadius.lg),
        onTap: _saving ? null : _choosePicture,
        child: Padding(
          padding: const EdgeInsetsDirectional.all(AppSpacing.xs),
          child: Column(
            children: [
              picked != null
                  ? ClipRRect(
                      borderRadius: BorderRadius.circular(AppRadius.lg),
                      child: Image.memory(
                        picked.bytes,
                        width: 120,
                        height: 120,
                        fit: BoxFit.cover,
                        errorBuilder: (_, _, _) =>
                            const StoreCatalogPicture(url: '', size: 120),
                      ),
                    )
                  : StoreCatalogPicture(
                      url: current,
                      size: 120,
                      icon: Icons.add_a_photo_outlined,
                    ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                t(
                  picked == null && current.isEmpty
                      ? 'store_catalog_picture_add'
                      : 'store_catalog_picture_change',
                ),
                style: theme.textTheme.titleSmall,
              ),
              if (note != null)
                Text(
                  note,
                  key: const Key('storeItemPictureNote'),
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodySmall,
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

  /// «شو هي الخيارات؟», its example from what this store sells.
  Widget _optionsHelp() {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.primary);
    return Container(
      key: const Key('storeItemOptionsHelp'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(color: tone.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.help_outline, color: tone.foreground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  t('store_item_options_help_title'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    color: tone.foreground,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: AppSpacing.xs),
                Text(
                  _ex(_examples.intro),
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: tone.foreground,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  /// The ready questions for this store («+ مقاسات», «+ ألوان»...) and
  /// «+ سؤال آخر» (an empty one).
  Widget _readyButtons() {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          t('store_item_options_ready'),
          style: theme.textTheme.bodyMedium?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        Wrap(
          spacing: AppSpacing.sm,
          runSpacing: AppSpacing.sm,
          children: [
            for (final (i, preset) in _examples.presets.indexed)
              OutlinedButton.icon(
                key: Key('storeItemAddPreset-$i'),
                onPressed: () => _addGroup(preset),
                icon: const Icon(Icons.add),
                label: Text(_ex(preset.button)),
              ),
            OutlinedButton.icon(
              key: const Key('storeItemAddGroup'),
              onPressed: () => _addGroup(null),
              icon: const Icon(Icons.add),
              label: Text(t('store_item_options_other')),
            ),
          ],
        ),
      ],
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

import 'package:flutter/material.dart';

import '../../services/localization_service.dart';
import '../../services/location_catalog.dart';
import '../../services/theme_service.dart';

/// One choice of the city/village field: the stored [value] and the shown
/// [label].
@immutable
class AreaChoice {
  const AreaChoice(this.value, this.label);

  final String value;
  final String label;
}

/// Folds the spellings people type either way, so «اريحا» finds «أريحا»,
/// «بيره» finds «البيرة» and «deir» finds «Deir al-Balah».
String normalizeAreaSearch(String text) => text
    .toLowerCase()
    .replaceAll(RegExp('[ً-ْٰـ]'), '')
    .replaceAll(RegExp('[أإآٱ]'), 'ا')
    .replaceAll('ة', 'ه')
    .replaceAll('ى', 'ي')
    .replaceAll('ؤ', 'و')
    .replaceAll('ئ', 'ي')
    .replaceAll(RegExp(r"[\s\-'`’ʼ_.,()/&]+"), '');

/// The choices whose label or stored value contains [query].
List<AreaChoice> filterAreaChoices(List<AreaChoice> choices, String query) {
  final q = normalizeAreaSearch(query);
  if (q.isEmpty) return choices;
  return choices
      .where(
        (c) =>
            normalizeAreaSearch(c.label).contains(q) ||
            normalizeAreaSearch(c.value).contains(q),
      )
      .toList();
}

/// The city/village field: a tap opens the whole list with a search box on
/// top (a governorate has up to ~210 places, too many for a plain dropdown).
class AreaPickerField extends FormField<String> {
  AreaPickerField({
    super.key,
    super.initialValue,
    required this.choices,
    required this.onChanged,
    required InputDecoration decoration,
    super.validator,
  }) : super(
         enabled: onChanged != null,
         builder: (field) {
           final state = field as _AreaPickerFieldState;
           final context = state.context;
           final value = state.value;
           String? label;
           for (final c in choices) {
             if (c.value == value) label = c.label;
           }
           final enabled = onChanged != null;
           final effective = decoration
               .applyDefaults(Theme.of(context).inputDecorationTheme)
               .copyWith(
                 errorText: field.errorText,
                 enabled: enabled,
                 suffixIcon: const Icon(Icons.arrow_drop_down),
               );
           return Semantics(
             button: true,
             enabled: enabled,
             child: InkWell(
               key: const Key('areaPickerOpen'),
               onTap: enabled ? () => state.pick() : null,
               borderRadius: BorderRadius.circular(AppRadius.md),
               child: InputDecorator(
                 decoration: effective,
                 isEmpty: label == null,
                 child: Text(
                   label ?? '',
                   maxLines: 1,
                   overflow: TextOverflow.ellipsis,
                 ),
               ),
             ),
           );
         },
       );

  final List<AreaChoice> choices;
  final ValueChanged<String?>? onChanged;

  @override
  FormFieldState<String> createState() => _AreaPickerFieldState();
}

class _AreaPickerFieldState extends FormFieldState<String> {
  AreaPickerField get _field => widget as AreaPickerField;

  @override
  void didUpdateWidget(covariant AreaPickerField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialValue != widget.initialValue &&
        widget.initialValue != value) {
      setValue(widget.initialValue);
    }
  }

  Future<void> pick() async {
    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) =>
          _AreaPickerSheet(choices: _field.choices, selected: value),
    );
    if (picked == null || !mounted) return;
    didChange(picked);
  }

  /// Like the dropdown it replaces, every change reaches [onChanged].
  @override
  void didChange(String? value) {
    super.didChange(value);
    _field.onChanged?.call(value);
  }
}

class _AreaPickerSheet extends StatefulWidget {
  const _AreaPickerSheet({required this.choices, required this.selected});

  final List<AreaChoice> choices;
  final String? selected;

  @override
  State<_AreaPickerSheet> createState() => _AreaPickerSheetState();
}

class _AreaPickerSheetState extends State<_AreaPickerSheet> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final shown = filterAreaChoices(widget.choices, _query);
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.8,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpacing.lg,
                0,
                AppSpacing.lg,
                AppSpacing.sm,
              ),
              child: TextField(
                key: const Key('areaPickerSearch'),
                textInputAction: TextInputAction.search,
                decoration: InputDecoration(
                  hintText: AppLocalization.get(context, 'area_search_hint'),
                  prefixIcon: const Icon(Icons.search),
                ),
                onChanged: (text) => setState(() => _query = text),
              ),
            ),
            Expanded(
              child: shown.isEmpty
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(AppSpacing.xl),
                        child: Text(
                          AppLocalization.get(context, 'area_search_empty'),
                          key: const Key('areaPickerEmpty'),
                          textAlign: TextAlign.center,
                        ),
                      ),
                    )
                  : ListView.builder(
                      itemCount: shown.length,
                      itemBuilder: (context, i) {
                        final choice = shown[i];
                        final selected = choice.value == widget.selected;
                        return ListTile(
                          key: Key('areaPickerOption:${choice.value}'),
                          title: Text(choice.label),
                          selected: selected,
                          trailing: selected
                              ? Icon(Icons.check, color: scheme.primary)
                              : null,
                          onTap: () => Navigator.of(context).pop(choice.value),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The city/village choices of [governorate]: the governorate itself first
/// (shown as [wholeLabel]), then its places in alphabetical order.
List<AreaChoice> governorateAreaChoices(
  GovernorateOption governorate, {
  required bool arabic,
  required String wholeLabel,
}) => [
  AreaChoice(governorate.areaValue, wholeLabel),
  ...governorate
      .citiesSortedFor(arabic: arabic)
      .map(
        (city) => AreaChoice(city, governorate.cityLabel(city, arabic: arabic)),
      ),
];

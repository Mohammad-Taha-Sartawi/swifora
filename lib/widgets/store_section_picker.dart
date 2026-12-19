import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import 'store_section_visual.dart';
import 'ui/app_tone.dart';

/// The sections a store picks its own from when it signs up: every
/// section, each with its icon, and a search by name. Returns the section
/// tapped, or null when the sheet is closed.
Future<StoreSection?> showStoreSectionPicker(
  BuildContext context, {
  required List<StoreSection> sections,
  String? selectedId,
}) {
  return showModalBottomSheet<StoreSection>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    builder: (_) =>
        _StoreSectionPicker(sections: sections, selectedId: selectedId),
  );
}

class _StoreSectionPicker extends StatefulWidget {
  final List<StoreSection> sections;
  final String? selectedId;

  const _StoreSectionPicker({required this.sections, this.selectedId});

  @override
  State<_StoreSectionPicker> createState() => _StoreSectionPickerState();
}

class _StoreSectionPickerState extends State<_StoreSectionPicker> {
  String _search = '';

  List<StoreSection> get _shown {
    final words = StoreSectionVisual.fold(_search.trim());
    if (words.isEmpty) return widget.sections;
    return widget.sections
        .where(
          (section) => StoreSectionVisual.fold(section.name).contains(words),
        )
        .toList();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final shown = _shown;
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.8,
      child: Padding(
        padding: EdgeInsetsDirectional.only(
          start: AppSpacing.lg,
          end: AppSpacing.lg,
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              AppLocalization.get(context, 'store_section_pick_title'),
              style: theme.textTheme.titleMedium,
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              AppLocalization.get(context, 'store_section_pick_hint'),
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            TextField(
              key: const Key('storeSectionSearch'),
              onChanged: (value) => setState(() => _search = value),
              decoration: InputDecoration(
                prefixIcon: const Icon(Icons.search),
                hintText: AppLocalization.get(context, 'store_section_search'),
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            Expanded(
              child: shown.isEmpty
                  ? Center(
                      child: Text(
                        AppLocalization.get(context, 'store_section_no_match'),
                        key: const Key('storeSectionNoMatch'),
                        textAlign: TextAlign.center,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                    )
                  : GridView.builder(
                      padding: const EdgeInsetsDirectional.only(
                        bottom: AppSpacing.lg,
                      ),
                      gridDelegate:
                          const SliverGridDelegateWithMaxCrossAxisExtent(
                            maxCrossAxisExtent: 130,
                            mainAxisExtent: 112,
                            crossAxisSpacing: AppSpacing.sm,
                            mainAxisSpacing: AppSpacing.sm,
                          ),
                      itemCount: shown.length,
                      itemBuilder: (context, index) => _SectionOption(
                        section: shown[index],
                        selected: shown[index].id == widget.selectedId,
                      ),
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SectionOption extends StatelessWidget {
  final StoreSection section;
  final bool selected;

  const _SectionOption({required this.section, required this.selected});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final visual = StoreSectionVisual.forName(section.name);
    final tone = appToneStyle(context, visual.tone);
    final radius = BorderRadius.circular(AppRadius.lg);
    return Semantics(
      button: true,
      selected: selected,
      label: section.name,
      excludeSemantics: true,
      child: Material(
        color: selected ? scheme.primaryContainer : scheme.surface,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(
            color: selected ? scheme.primary : scheme.outlineVariant,
            width: selected ? 2 : 1,
          ),
        ),
        child: InkWell(
          key: Key('storeSectionOption:${section.id}'),
          borderRadius: radius,
          onTap: () => Navigator.pop(context, section),
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.sm),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    color: tone.background,
                    shape: BoxShape.circle,
                    border: Border.all(color: tone.border),
                  ),
                  child: Icon(visual.icon, size: 26, color: tone.foreground),
                ),
                const SizedBox(height: AppSpacing.xs),
                Text(
                  section.name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodySmall?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';

import '../services/localization_service.dart';
import '../services/saved_dropoff_places.dart';
import '../services/theme_service.dart';

/// «أماكن سابقة» under the map card of a new order: the last places the
/// customer sent orders to (kept on this phone only). A tap sets the pin
/// there; the x forgets one. Nothing shows while there are none.
class SavedDropoffPlacesBar extends StatefulWidget {
  /// The signed-in account: each account has its own places.
  final String userId;

  /// The pin set now, to show which place is chosen.
  final LatLng? value;
  final ValueChanged<LatLng> onChoose;

  const SavedDropoffPlacesBar({
    super.key,
    required this.userId,
    required this.value,
    required this.onChoose,
  });

  @override
  State<SavedDropoffPlacesBar> createState() => _SavedDropoffPlacesBarState();
}

class _SavedDropoffPlacesBarState extends State<SavedDropoffPlacesBar> {
  List<SavedDropoffPlace> _places = const [];

  @override
  void initState() {
    super.initState();
    SavedDropoffPlaces.load(widget.userId).then((places) {
      if (mounted) setState(() => _places = places);
    });
  }

  Future<void> _remove(SavedDropoffPlace place) async {
    setState(() => _places = [..._places]..remove(place));
    final left = await SavedDropoffPlaces.remove(widget.userId, place);
    if (mounted) setState(() => _places = left);
  }

  String _label(BuildContext context, SavedDropoffPlace place) {
    if (place.label.trim().isNotEmpty) return place.label;
    final date = place.savedAt;
    return AppLocalization.get(
      context,
      'dropoff_saved_on_map',
    ).replaceAll('{date}', '${date.day}/${date.month}');
  }

  @override
  Widget build(BuildContext context) {
    if (_places.isEmpty) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final value = widget.value;
    return Padding(
      key: const Key('savedDropoffPlaces'),
      padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.history, size: 18, color: scheme.onSurfaceVariant),
              const SizedBox(width: AppSpacing.xs),
              Text(
                AppLocalization.get(context, 'dropoff_saved_title'),
                style: theme.textTheme.labelLarge?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.xs),
          Wrap(
            spacing: AppSpacing.sm,
            runSpacing: AppSpacing.xs,
            children: [
              for (final (index, place) in _places.indexed)
                _chip(
                  context,
                  index,
                  place,
                  value != null &&
                      SavedDropoffPlaces.samePlace(value, place.point),
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _chip(
    BuildContext context,
    int index,
    SavedDropoffPlace place,
    bool chosen,
  ) {
    final label = _label(context, place);
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 260),
      child: Semantics(
        label: AppLocalization.get(
          context,
          'dropoff_saved_choose',
        ).replaceAll('{place}', label),
        child: InputChip(
          key: Key('savedDropoff:$index'),
          avatar: Icon(
            chosen ? Icons.where_to_vote_rounded : Icons.place_outlined,
            size: 18,
          ),
          label: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
          selected: chosen,
          showCheckmark: false,
          onPressed: () => widget.onChoose(place.point),
          deleteIcon: Icon(
            Icons.close,
            key: Key('savedDropoffRemove:$index'),
            size: 18,
          ),
          deleteButtonTooltipMessage: AppLocalization.get(
            context,
            'dropoff_saved_remove',
          ),
          onDeleted: () => _remove(place),
        ),
      ),
    );
  }
}

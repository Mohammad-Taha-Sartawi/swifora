import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';

import '../screens/store_location_picker_screen.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'ui/app_tone.dart';

/// Under the delivery address of a new order: asks the customer for the
/// exact place on the map, so the driver gets there quickly and without
/// searching (the owner, 2026-12-10). Optional: the address alone still
/// sends the order. The driver sees the point only after their offer is
/// accepted.
class DropoffPinCard extends StatelessWidget {
  final LatLng? value;
  final ValueChanged<LatLng?> onChanged;

  const DropoffPinCard({
    super.key,
    required this.value,
    required this.onChanged,
  });

  /// The point as the server takes it.
  static Map<String, double>? toJson(LatLng? point) =>
      point == null ? null : {'lat': point.latitude, 'lng': point.longitude};

  Future<void> _pick(BuildContext context) async {
    final chosen = await Navigator.push<LatLng>(
      context,
      MaterialPageRoute(
        builder: (_) => StoreLocationPickerScreen.forDelivery(initial: value),
      ),
    );
    if (chosen != null) onChanged(chosen);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final set = value != null;
    final tone = set ? AppTone.success : AppTone.info;
    final colors = appToneStyle(context, tone);
    return Container(
      key: const Key('dropoffPinCard'),
      margin: const EdgeInsets.only(top: AppSpacing.xs, bottom: AppSpacing.sm),
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: colors.background,
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: colors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                set ? Icons.where_to_vote_rounded : Icons.my_location_rounded,
                color: colors.solid,
              ),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      AppLocalization.get(
                        context,
                        set ? 'dropoff_set_title' : 'dropoff_ask_title',
                      ),
                      style: theme.textTheme.titleSmall?.copyWith(
                        color: colors.foreground,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      AppLocalization.get(
                        context,
                        set ? 'dropoff_set_body' : 'dropoff_ask_body',
                      ),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: colors.foreground,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  key: const Key('dropoffPick'),
                  onPressed: () => _pick(context),
                  icon: Icon(
                    set ? Icons.edit_location_alt_outlined : Icons.map_outlined,
                    size: 18,
                  ),
                  label: Text(
                    AppLocalization.get(
                      context,
                      set ? 'dropoff_change' : 'dropoff_pick',
                    ),
                  ),
                ),
              ),
              if (set) ...[
                const SizedBox(width: AppSpacing.sm),
                TextButton(
                  key: const Key('dropoffClear'),
                  onPressed: () => onChanged(null),
                  child: Text(AppLocalization.get(context, 'dropoff_clear')),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}

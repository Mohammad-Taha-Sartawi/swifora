import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/theme_service.dart';
import 'store_identity.dart';
import 'ui/app_phone_link.dart';
import 'ui/directions_button.dart';

/// Who to call on a store order (docs/stores/requirements.md, "Phones on a
/// store order"): the store, for its driver (pick the goods up there), and
/// the driver, for the store (hand the goods over). Its name, its number
/// (tap to call) and a call button.
class StoreContactCard extends StatelessWidget {
  final IconData icon;
  final String title;
  final String name;
  final String subtitle;
  final String phone;
  final String callLabel;

  /// The store's ID and blue badge (the driver's card).
  final String publicId;
  final bool verified;

  /// The store's "lat,lng" (the driver's card): "الطريق للمتجر".
  final String? destination;

  const StoreContactCard({
    super.key,
    required this.icon,
    required this.title,
    required this.name,
    required this.phone,
    required this.callLabel,
    this.subtitle = '',
    this.publicId = '',
    this.verified = false,
    this.destination,
  });

  /// The store of a delivery order as the server sends it to drivers
  /// (`order['store']`: name, phone, area), or null for an order that is
  /// not from a store.
  static Widget? forDriver(BuildContext context, Map<String, dynamic> order) {
    final store = order['store'];
    if (store is! Map) return null;
    final name = (store['name'] ?? '').toString();
    final phone = (store['phone'] ?? '').toString();
    if (name.isEmpty && phone.isEmpty) return null;
    final publicId = (store['publicId'] ?? '').toString();
    final verified = store['verified'] == true;
    final place = [
      LocationCatalog.localize(
        context,
        (store['governorate'] ?? '').toString(),
      ),
      LocationCatalog.localize(context, (store['area'] ?? '').toString()),
    ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');
    return StoreContactCard(
      key: Key('storeContact:${order['_id'] ?? ''}'),
      icon: Icons.storefront_outlined,
      title: AppLocalization.get(context, 'store_contact_pickup'),
      name: name,
      subtitle: place,
      phone: phone,
      callLabel: AppLocalization.get(context, 'store_contact_call_store'),
      publicId: publicId,
      verified: verified,
      destination: DirectionsButton.coordinatesOf(store['location']),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final canCall = AppPhoneLink.telUri(phone) != null;
    return Container(
      width: double.infinity,
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: scheme.primaryContainer.withValues(alpha: 0.35),
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: scheme.primary.withValues(alpha: 0.25)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(icon, color: scheme.primary),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: theme.textTheme.labelMedium?.copyWith(
                        color: scheme.onSurfaceVariant,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    if (name.isNotEmpty)
                      StoreNameWithBadge(
                        name: name,
                        verified: verified,
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    if (publicId.isNotEmpty) StoreIdText(publicId: publicId),
                    if (subtitle.isNotEmpty)
                      Text(subtitle, style: theme.textTheme.bodySmall),
                  ],
                ),
              ),
            ],
          ),
          if (phone.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.xs),
            Row(
              children: [
                Expanded(
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: AppPhoneLink(phone: phone),
                  ),
                ),
                if (canCall)
                  FilledButton.tonalIcon(
                    key: const Key('storeContactCall'),
                    onPressed: () => AppPhoneLink.call(context, phone),
                    icon: const Icon(Icons.call, size: 18),
                    label: Text(callLabel),
                  ),
              ],
            ),
          ],
          if (destination case final place?)
            DirectionsButton.toStore(destination: place),
        ],
      ),
    );
  }
}

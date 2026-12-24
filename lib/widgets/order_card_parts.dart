import 'package:flutter/material.dart';

import '../screens/shop_store_screen.dart' show ShopStoreLogo;
import '../services/api_config.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/money.dart';
import '../services/theme_service.dart';
import 'store_identity.dart';
import 'ui/app_phone_link.dart';
import 'ui/app_tone.dart';
import 'ui/copyable_id.dart';
import 'ui/directions_button.dart';
import 'ui/verified_badge.dart';

/// The pieces every order card is made of (the owner, 2026-12-08): what it
/// is, the way from pick-up to delivery, what was asked for, the goods
/// price to collect, and the person. Driver and customer cards share them
/// so an order reads the same everywhere.
abstract final class OrderCardParts {
  /// An order a store handed to drivers ("جاهز للتسليم").
  static bool isStoreOrder(Map<String, dynamic> order) =>
      (order['storeOrderId'] ?? '').toString().isNotEmpty ||
      order['store'] is Map;

  static IconData iconOf(Map<String, dynamic> order) {
    if (isStoreOrder(order)) return Icons.storefront_outlined;
    return switch (order['type']) {
      'product' => Icons.inventory_2_outlined,
      'people' => Icons.groups_outlined,
      _ => Icons.local_shipping_outlined,
    };
  }

  static String titleOf(BuildContext context, Map<String, dynamic> order) {
    if (isStoreOrder(order)) {
      return AppLocalization.get(context, 'order_from_store');
    }
    final type = (order['type'] ?? '').toString();
    return switch (type) {
      'product' || 'people' || 'goods' => AppLocalization.get(context, type),
      _ => type,
    };
  }

  /// What was asked for: the customer's own words for a store order (the
  /// description also names the store and its price), else the description.
  static String itemsOf(Map<String, dynamic> order) {
    final items = (order['storeItems'] ?? '').toString().trim();
    if (items.isNotEmpty) return items;
    // The new form (2026-12-18): the customer's own words; the rest of its
    // answers are shown apart ([factsOf], the way).
    final details = order['details'];
    if (details is String && !isStoreOrder(order)) return details.trim();
    final description = (order['description'] ?? '').toString().trim();
    if (!isStoreOrder(order)) return description;
    // A store order from before 2026-12-08 keeps it all in the text: the
    // store's line, the goods price and its map link are shown apart.
    final lines = description.split('\n');
    final own = [
      for (final (index, line) in lines.indexed)
        if (!(index == 0 && line.startsWith('طلبية من متجر')) &&
            !line.startsWith('ثمن البضاعة') &&
            !line.startsWith('موقع المتجر:'))
          line,
    ].join('\n').trim();
    return own.isNotEmpty ? own : description;
  }

  /// What the new form asked besides the words (2026-12-18): how many ride,
  /// the goods' size, loading help, the shop.
  static List<String> factsOf(
    BuildContext context,
    Map<String, dynamic> order,
  ) {
    String say(String key) => AppLocalization.get(context, key);
    final passengers = order['passengers'];
    final vehicleKind = (order['vehicleKind'] ?? '').toString();
    final size = (order['goodsSize'] ?? '').toString();
    final shop = (order['shopName'] ?? '').toString().trim();
    return [
      if (passengers is num)
        say('order_fact_passengers').replaceAll(
          '{n}',
          passengers >= 4
              ? say('order_fact_four_plus')
              : '${passengers.toInt()}',
        ),
      // A ride's required car (the owner, 2026-12-21).
      if (const {'public', 'private', 'any'}.contains(vehicleKind))
        say('order_fact_vehicle_kind').replaceAll(
          '{kind}',
          switch (vehicleKind) {
            'public' => say('vehicle_kind_public'),
            'private' => say('vehicle_kind_private'),
            _ => say('vehicle_kind_any_fact'),
          },
        ),
      if (const {'small', 'medium', 'large'}.contains(size))
        say('order_fact_size').replaceAll('{size}', switch (size) {
          'small' => say('goods_size_small'),
          'medium' => say('goods_size_medium'),
          _ => say('goods_size_large'),
        }),
      if (order['loadingHelp'] == true) say('order_fact_loading_help'),
      if (shop.isNotEmpty) say('order_fact_shop').replaceAll('{shop}', shop),
    ];
  }

  /// The goods price of a store order, or null.
  static double? goodsPriceOf(Map<String, dynamic> order) {
    if (!isStoreOrder(order)) return null;
    final price = order['goodsPrice'];
    return price is num && price > 0 ? price.toDouble() : null;
  }

  static double _amount(Object? value) =>
      value is num && value > 0 ? value.toDouble() : 0;

  /// The order insurance (the owner, 2026-12-13): on the driver's price, on
  /// the store's goods, and a part of an earlier debt paid with this order.
  static double insuranceFeeOf(Map<String, dynamic> order) =>
      _amount(order['insuranceFee']);
  static double storeInsuranceFeeOf(Map<String, dynamic> order) =>
      _amount(order['storeInsuranceFee']);
  static double debtChargeOf(Map<String, dynamic> order) =>
      _amount(order['debtCharge']);

  /// What the driver collects for the platform: the insurance and the part
  /// of a debt (the store's insurance he pays to the store).
  static double forPlatformOf(Map<String, dynamic> order) =>
      insuranceFeeOf(order) + debtChargeOf(order);
}

/// Icon, title ("طلبية من متجر" or the order's type), a quiet line under
/// it and the status at the end.
class OrderCardHeader extends StatelessWidget {
  final Map<String, dynamic> order;
  final String subtitle;
  final Widget? trailing;

  const OrderCardHeader({
    super.key,
    required this.order,
    this.subtitle = '',
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final header = Row(
      children: [
        Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(
            color: scheme.primaryContainer,
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Icon(
            OrderCardParts.iconOf(order),
            color: scheme.onPrimaryContainer,
            size: 22,
          ),
        ),
        const SizedBox(width: AppSpacing.md),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                OrderCardParts.titleOf(context, order),
                style: Theme.of(
                  context,
                ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
              ),
              if (subtitle.isNotEmpty)
                Text(subtitle, style: Theme.of(context).textTheme.bodyMedium),
            ],
          ),
        ),
        ?trailing,
      ],
    );
    final byStore = order['byStore'];
    if (byStore is! Map) return header;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        header,
        const SizedBox(height: AppSpacing.sm),
        OrderFromStore(order: order),
      ],
    );
  }
}

/// A store ordering a driver for itself (the owner, 2026-12-17): its photo,
/// name with «متجر», section and stars, where a customer's order shows
/// nothing more.
class OrderFromStore extends StatelessWidget {
  final Map<String, dynamic> order;

  const OrderFromStore({super.key, required this.order});

  @override
  Widget build(BuildContext context) {
    final byStore = order['byStore'];
    if (byStore is! Map) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final name = (byStore['name'] ?? '').toString();
    final section = (byStore['sectionName'] ?? '').toString();
    final logo = ApiConfig.resolveMediaUrl(
      (byStore['logoUrl'] ?? '').toString(),
    );
    final rating = byStore['rating'];
    final count = rating is Map ? (rating['count'] as num?)?.toInt() ?? 0 : 0;
    final average = rating is Map
        ? (rating['average'] as num?)?.toDouble() ?? 0
        : 0.0;
    final tone = appToneStyle(context, AppTone.primary);
    return Container(
      key: Key('orderFromStore:${order['_id'] ?? ''}'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.sm),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest.withValues(alpha: 0.5),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Row(
        children: [
          ShopStoreLogo(sectionName: section, url: logo, radius: 20),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.xs),
                    Container(
                      padding: const EdgeInsetsDirectional.symmetric(
                        horizontal: AppSpacing.sm,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: tone.background,
                        borderRadius: BorderRadius.circular(AppRadius.pill),
                        border: Border.all(color: tone.border),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            Icons.storefront_outlined,
                            size: 14,
                            color: tone.foreground,
                          ),
                          const SizedBox(width: 2),
                          Text(
                            AppLocalization.get(
                              context,
                              'order_from_store_badge',
                            ),
                            style: theme.textTheme.labelSmall?.copyWith(
                              color: tone.foreground,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                Text(
                  [
                    if (section.isNotEmpty) section,
                    if (count > 0) '★ ${average.toStringAsFixed(1)}',
                  ].join(' · '),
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
}

/// The way of the order: "الاستلام من" the store (with "اتصل" and
/// "الطريق للمتجر" for its driver), then "التوصيل إلى" the area and the
/// place the customer wrote. An order not from a store shows the delivery
/// stop alone.
class OrderRoute extends StatelessWidget {
  final Map<String, dynamic> order;

  /// The store's call and way buttons (its driver only).
  final bool storeActions;

  /// Under the delivery stop (the driver's "الاتجاهات", the phone).
  final List<Widget> deliveryExtras;

  /// Whether the place the customer wrote is shown (the area always is).
  final bool showPlace;

  const OrderRoute({
    super.key,
    required this.order,
    this.storeActions = false,
    this.deliveryExtras = const [],
    this.showPlace = true,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final id = (order['_id'] ?? '').toString();
    final area = LocationCatalog.localize(
      context,
      (order['area'] ?? '').toString(),
    );
    final place = showPlace ? (order['location'] ?? '').toString().trim() : '';
    final pickup = OrderCardParts.isStoreOrder(order)
        ? _pickup(context)
        : _tripPickup(context);

    final delivery = _Stop(
      marker: _Marker.end,
      last: true,
      label: AppLocalization.get(context, 'route_deliver_to'),
      children: [
        if (area.isNotEmpty)
          Text(area, style: Theme.of(context).textTheme.titleSmall),
        if (place.isNotEmpty)
          Text(
            place,
            key: Key('pendingLocation:$id'),
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(color: scheme.onSurface),
          ),
        ...deliveryExtras,
      ],
    );

    return Container(
      key: Key('orderRoute:$id'),
      width: double.infinity,
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(children: [?pickup, delivery]),
    );
  }

  /// Where a ride starts or goods are loaded (the new form, 2026-12-18),
  /// with the way there for the driver once the point is theirs to see.
  Widget? _tripPickup(BuildContext context) {
    final place = (order['pickup'] ?? '').toString().trim();
    if (place.isEmpty) return null;
    final point = DirectionsButton.coordinatesOf(order['pickupPoint']);
    return _Stop(
      key: Key('orderPickup:${order['_id'] ?? ''}'),
      marker: _Marker.start,
      label: AppLocalization.get(context, 'route_pickup_from'),
      children: [
        Text(
          place,
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
            color: Theme.of(context).colorScheme.onSurface,
          ),
        ),
        if (storeActions && point != null)
          Padding(
            padding: const EdgeInsets.only(top: AppSpacing.sm),
            child: DirectionsButton.toPickup(destination: point),
          ),
      ],
    );
  }

  Widget? _pickup(BuildContext context) {
    final store = order['store'];
    final Map info = store is Map ? store : const {};
    final name = (info['name'] ?? order['storeName'] ?? '').toString().trim();
    final phone = (info['phone'] ?? '').toString();
    final publicId = (info['publicId'] ?? '').toString();
    final place = [
      LocationCatalog.localize(context, (info['governorate'] ?? '').toString()),
      LocationCatalog.localize(context, (info['area'] ?? '').toString()),
    ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');
    final destination = DirectionsButton.coordinatesOf(info['location']);
    final canCall = storeActions && AppPhoneLink.telUri(phone) != null;
    return _Stop(
      key: Key('storeContact:${order['_id'] ?? ''}'),
      marker: _Marker.start,
      label: AppLocalization.get(context, 'route_pickup_from'),
      children: [
        if (name.isNotEmpty)
          StoreNameWithBadge(
            name: name,
            verified: info['verified'] == true,
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
          ),
        if (place.isNotEmpty)
          Text(place, style: Theme.of(context).textTheme.bodySmall),
        if (storeActions && publicId.isNotEmpty)
          StoreIdText(publicId: publicId),
        if (canCall || (storeActions && destination != null))
          Row(
            children: [
              if (canCall)
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.only(top: AppSpacing.sm),
                    child: OutlinedButton.icon(
                      key: const Key('storeContactCall'),
                      onPressed: () => AppPhoneLink.call(context, phone),
                      icon: const Icon(Icons.call, size: 18),
                      label: Text(
                        AppLocalization.get(context, 'route_call_store'),
                      ),
                    ),
                  ),
                ),
              if (canCall && storeActions && destination != null)
                const SizedBox(width: AppSpacing.sm),
              if (storeActions && destination != null)
                Expanded(
                  child: DirectionsButton.toStore(destination: destination),
                ),
            ],
          ),
      ],
    );
  }
}

enum _Marker { start, end }

/// One stop of the way: its dot (a line down to the next stop), its label
/// and what is there.
class _Stop extends StatelessWidget {
  final _Marker marker;
  final bool last;
  final String label;
  final List<Widget> children;

  const _Stop({
    super.key,
    required this.marker,
    required this.label,
    required this.children,
    this.last = false,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final success = appToneStyle(context, AppTone.success).solid;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 18,
            child: Column(
              children: [
                const SizedBox(height: 5),
                Container(
                  width: 11,
                  height: 11,
                  decoration: BoxDecoration(
                    color: marker == _Marker.start ? scheme.primary : success,
                    shape: marker == _Marker.start
                        ? BoxShape.circle
                        : BoxShape.rectangle,
                    borderRadius: marker == _Marker.start
                        ? null
                        : BorderRadius.circular(2),
                  ),
                ),
                if (!last)
                  Expanded(
                    child: Container(
                      width: 2,
                      margin: const EdgeInsets.symmetric(vertical: 4),
                      color: scheme.outlineVariant,
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Padding(
              padding: EdgeInsets.only(bottom: last ? 0 : AppSpacing.md),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
                  ...children,
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// "الطلبية": what was asked for, on a quiet surface.
class OrderItemsBox extends StatelessWidget {
  final Map<String, dynamic> order;
  final int? maxLines;

  const OrderItemsBox({super.key, required this.order, this.maxLines});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = OrderCardParts.itemsOf(order);
    final facts = OrderCardParts.factsOf(context, order);
    if (text.isEmpty && facts.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          AppLocalization.get(
            context,
            OrderCardParts.isStoreOrder(order) ? 'order_items' : 'description',
          ),
          style: Theme.of(
            context,
          ).textTheme.labelMedium?.copyWith(color: scheme.onSurfaceVariant),
        ),
        const SizedBox(height: AppSpacing.xs),
        Container(
          key: Key('orderItems:${order['_id'] ?? ''}'),
          width: double.infinity,
          padding: const EdgeInsetsDirectional.symmetric(
            horizontal: AppSpacing.md,
            vertical: AppSpacing.sm + 2,
          ),
          decoration: BoxDecoration(
            // A light quiet surface (approved «واضح وكبير», 2026-12-15).
            color: scheme.surfaceContainer,
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (facts.isNotEmpty)
                Wrap(
                  key: Key('orderFacts:${order['_id'] ?? ''}'),
                  spacing: AppSpacing.xs,
                  runSpacing: AppSpacing.xs,
                  children: [
                    for (final fact in facts)
                      Container(
                        padding: const EdgeInsetsDirectional.symmetric(
                          horizontal: AppSpacing.sm,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: scheme.primaryContainer,
                          borderRadius: BorderRadius.circular(AppRadius.sm),
                        ),
                        child: Text(
                          fact,
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(
                                color: scheme.onPrimaryContainer,
                                fontWeight: FontWeight.w700,
                              ),
                        ),
                      ),
                  ],
                ),
              if (facts.isNotEmpty && text.isNotEmpty)
                const SizedBox(height: AppSpacing.xs),
              if (text.isNotEmpty)
                Text(
                  text,
                  maxLines: maxLines,
                  overflow: maxLines == null ? null : TextOverflow.ellipsis,
                  style: Theme.of(
                    context,
                  ).textTheme.bodyLarge?.copyWith(color: scheme.onSurface),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

/// The goods price of a store order, plain to see: the driver pays it to
/// the store and takes it from the customer; the customer pays it to the
/// driver with the delivery price.
class GoodsPriceStrip extends StatelessWidget {
  final Map<String, dynamic> order;
  final bool forDriver;

  const GoodsPriceStrip({
    super.key,
    required this.order,
    required this.forDriver,
  });

  @override
  Widget build(BuildContext context) {
    final goods = OrderCardParts.goodsPriceOf(order);
    if (goods == null) return const SizedBox.shrink();
    // With the insurance on the goods, paid to the store with them.
    final storeFee = OrderCardParts.storeInsuranceFeeOf(order);
    final price = goods + storeFee;
    final tone = appToneStyle(context, AppTone.warning);
    return Container(
      key: Key('goodsPrice:${order['_id'] ?? ''}'),
      width: double.infinity,
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.sm + 2,
      ),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: tone.border),
      ),
      child: Row(
        children: [
          Icon(Icons.payments_outlined, color: tone.foreground),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  AppLocalization.get(
                    context,
                    'goods_price_amount',
                  ).replaceFirst('%s', moneyNumber(price)),
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                    color: tone.foreground,
                  ),
                ),
                if (storeFee > 0)
                  Text(
                    AppLocalization.get(context, 'insurance_goods_breakdown')
                        .replaceFirst('%s', moneyNumber(goods))
                        .replaceFirst('%s', moneyNumber(storeFee)),
                    key: Key('goodsInsurance:${order['_id'] ?? ''}'),
                    style: TextStyle(fontSize: 13, color: tone.foreground),
                  ),
                Text(
                  AppLocalization.get(
                    context,
                    forDriver
                        ? 'goods_price_driver_hint'
                        : 'goods_price_customer_hint',
                  ),
                  style: TextStyle(fontSize: 13, color: tone.foreground),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// For the driver: what to collect from the customer and whose it is (the
/// owner, 2026-12-13): his price, the store's goods, and for the platform
/// the insurance and any part of an earlier debt. An order left out of the
/// insurance says so (the owner, 2026-12-24). Nothing while there is no
/// insurance on the order.
class InsuranceCollectStrip extends StatelessWidget {
  final Map<String, dynamic> order;

  const InsuranceCollectStrip({super.key, required this.order});

  @override
  Widget build(BuildContext context) {
    final fee = OrderCardParts.insuranceFeeOf(order);
    final debt = OrderCardParts.debtChargeOf(order);
    final goods = OrderCardParts.goodsPriceOf(order) ?? 0;
    // A store order shows it even without insurance (the owner,
    // 2026-12-18): what to collect in all, and the store's part.
    final collects = fee + debt > 0 || goods > 0;
    final storeFee = OrderCardParts.storeInsuranceFeeOf(order);
    // A store order priced before its account was left out keeps the store's
    // shekel, so it is still insured.
    final exempt =
        order['insuranceExempt'] == true && fee <= 0 && storeFee <= 0;
    if (!collects && !exempt) return const SizedBox.shrink();
    final price = (order['price'] as num?)?.toDouble() ?? 0;
    final total = price + fee + debt + goods + storeFee;
    final tone = appToneStyle(context, AppTone.info);
    String t(String key) => AppLocalization.get(context, key);
    String money(double value) => moneyText(value);
    final rows = <(String, String)>[
      (t('insurance_collect_yours'), money(price)),
      if (goods > 0) (t('insurance_collect_store'), money(goods + storeFee)),
      if (fee + debt > 0)
        (
          t('insurance_collect_platform'),
          debt > 0
              ? t('insurance_collect_platform_detail')
                    .replaceFirst('%s', money(fee + debt))
                    .replaceFirst('%s', moneyNumber(fee))
                    .replaceFirst('%s', moneyNumber(debt))
              : money(fee),
        ),
    ];
    return Container(
      key: Key('insuranceCollect:${order['_id'] ?? ''}'),
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: tone.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (collects) ...[
            Text(
              t('insurance_collect_total').replaceFirst('%s', money(total)),
              style: TextStyle(
                fontWeight: FontWeight.bold,
                fontSize: 15,
                color: tone.foreground,
              ),
            ),
            const SizedBox(height: 4),
            for (final (label, value) in rows)
              Text(
                '$label: $value',
                style: TextStyle(fontSize: 13, color: tone.foreground),
              ),
          ],
          if (exempt)
            Text(
              t('insurance_exempt_order'),
              key: const Key('insuranceExemptOrder'),
              style: TextStyle(fontSize: 13, color: tone.foreground),
            ),
        ],
      ),
    );
  }
}

/// For the customer, once a driver took the order (the owner, 2026-12-18):
/// all they pay the driver, line by line: the delivery with its insurance,
/// a store's goods with theirs, and a part of an earlier debt they agreed
/// to pay. Only when there is more than the delivery price alone.
class CustomerPayStrip extends StatelessWidget {
  final Map<String, dynamic> order;

  const CustomerPayStrip({super.key, required this.order});

  @override
  Widget build(BuildContext context) {
    final price = OrderCardParts._amount(order['price']);
    final fee = OrderCardParts.insuranceFeeOf(order);
    final goods = OrderCardParts.goodsPriceOf(order) ?? 0;
    final storeFee = OrderCardParts.storeInsuranceFeeOf(order);
    final debt = OrderCardParts.debtChargeOf(order);
    if (price <= 0 || (goods <= 0 && debt <= 0)) {
      return const SizedBox.shrink();
    }
    final total = price + fee + goods + storeFee + debt;
    final insurance = fee + storeFee;
    final tone = appToneStyle(context, AppTone.info);
    String t(String key) => AppLocalization.get(context, key);
    String money(double value) => moneyText(value);
    String withFee(double base, double extra, String breakdown) => extra > 0
        ? '${money(base + extra)} (${t(breakdown).replaceFirst('%s', moneyNumber(base)).replaceFirst('%s', moneyNumber(extra))})'
        : money(base);
    final rows = <(String, String)>[
      (
        t('customer_pay_delivery'),
        withFee(price, fee, 'customer_pay_breakdown'),
      ),
      if (goods > 0)
        (
          t('customer_pay_goods'),
          withFee(goods, storeFee, 'customer_pay_breakdown'),
        ),
      if (debt > 0) (t('customer_pay_debt'), money(debt)),
    ];
    return Container(
      key: Key('customerPay:${order['_id'] ?? ''}'),
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: tone.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            t('customer_pay_total').replaceFirst('%s', money(total)),
            style: TextStyle(
              fontWeight: FontWeight.bold,
              fontSize: 15,
              color: tone.foreground,
            ),
          ),
          const SizedBox(height: 4),
          for (final (label, value) in rows)
            Text(
              '$label: $value',
              style: TextStyle(fontSize: 13, color: tone.foreground),
            ),
          if (insurance > 0) ...[
            const SizedBox(height: 4),
            Text(
              t(
                'customer_pay_credit_note',
              ).replaceFirst('%s', moneyNumber(insurance)),
              style: TextStyle(fontSize: 12, color: tone.foreground),
            ),
          ],
        ],
      ),
    );
  }
}

/// A person on the order (the customer for drivers): initial, name with
/// the blue badge and ID, their number under it, then their rating, and
/// something short at the end (the price).
class OrderPersonRow extends StatelessWidget {
  final String name;
  final bool verified;
  final String publicId;
  final Widget? contact;
  final Widget? below;
  final Widget? trailing;

  const OrderPersonRow({
    super.key,
    required this.name,
    this.verified = false,
    this.publicId = '',
    this.contact,
    this.below,
    this.trailing,
  });

  /// The customer's name on [order] as the server sends it to drivers, or
  /// '' when it has none.
  static String customerNameOf(Map<String, dynamic> order) {
    final customer = order['customerId'];
    return customer is Map
        ? (customer['fullName'] ?? '').toString().trim()
        : '';
  }

  /// The customer of [order] as the server sends it to drivers.
  factory OrderPersonRow.customerOf(
    BuildContext context,
    Map<String, dynamic> order, {
    Key? key,
    Widget? contact,
    Widget? below,
    Widget? trailing,
  }) {
    final customer = order['customerId'];
    final name = customerNameOf(order);
    return OrderPersonRow(
      key: key,
      name: name.isNotEmpty ? name : AppLocalization.get(context, 'unknown'),
      verified: customer is Map && customer['accountVerified'] == true,
      publicId: customer is Map ? (customer['publicId'] ?? '').toString() : '',
      contact: contact,
      below: below,
      trailing: trailing,
    );
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final initial = name.isEmpty ? '?' : name.characters.first.toUpperCase();
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CircleAvatar(
          radius: 18,
          backgroundColor: scheme.secondaryContainer,
          child: Text(
            initial,
            style: TextStyle(
              fontWeight: FontWeight.bold,
              color: scheme.onSecondaryContainer,
            ),
          ),
        ),
        const SizedBox(width: AppSpacing.md),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: AppSpacing.xs,
                runSpacing: AppSpacing.xxs,
                children: [
                  Text(
                    name,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  if (verified) const VerifiedBadge(size: 16),
                  if (publicId.isNotEmpty)
                    CopyableId(
                      id: publicId,
                      child: Text(
                        'ID $publicId',
                        textDirection: TextDirection.ltr,
                        style: TextStyle(
                          fontSize: 12,
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ),
                ],
              ),
              ?contact,
              if (below != null) ...[
                const SizedBox(height: AppSpacing.xs),
                below!,
              ],
            ],
          ),
        ),
        if (trailing != null) ...[
          const SizedBox(width: AppSpacing.sm),
          trailing!,
        ],
      ],
    );
  }
}

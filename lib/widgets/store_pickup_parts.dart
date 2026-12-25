import 'dart:async';

import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/money.dart';
import '../services/store_order_service.dart';
import '../services/theme_service.dart';
import 'ui/app_tone.dart';
import 'ui/directions_button.dart';

// «استلام من المحل» (the owner, 2026-12-22): the customer collects the order
// at the store and pays the store; no driver. The parts the customer's
// order form and order page and the store's order card are made of.

/// «كيف بدك تستلم طلبك؟»: delivery or pick-up at the store, on the order
/// form of a store that offers pickup (the form shows nothing otherwise).
class StorePickupChoice extends StatelessWidget {
  const StorePickupChoice({
    super.key,
    required this.value,
    required this.onChanged,
  });

  /// The way chosen: 'delivery' or 'pickup', as the server names them.
  final String value;

  /// The customer chose the other way; null while the order is being sent.
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final onChanged = this.onChanged;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsetsDirectional.only(
            top: AppSpacing.lg,
            bottom: AppSpacing.sm,
          ),
          child: Text(
            t('store_pickup_choice_label'),
            style: Theme.of(
              context,
            ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
          ),
        ),
        SegmentedButton<String>(
          key: const Key('storeOrderFulfillment'),
          showSelectedIcon: false,
          // The whole width, each way at least a touch target high.
          expandedInsets: EdgeInsets.zero,
          style: SegmentedButton.styleFrom(
            minimumSize: const Size(0, AppSizes.minTouchTarget),
            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
          ),
          segments: [
            ButtonSegment(
              value: 'delivery',
              icon: const Icon(Icons.delivery_dining_outlined, size: 18),
              label: Text(
                t('store_pickup_option_delivery'),
                key: const Key('storeOrderFulfillmentDelivery'),
              ),
            ),
            ButtonSegment(
              value: 'pickup',
              icon: const Icon(Icons.storefront_outlined, size: 18),
              label: Text(
                t('store_pickup_option_pickup'),
                key: const Key('storeOrderFulfillmentPickup'),
              ),
            ),
          ],
          selected: {value == 'pickup' ? 'pickup' : 'delivery'},
          onSelectionChanged: onChanged == null
              ? null
              : (chosen) => onChanged(chosen.first),
        ),
      ],
    );
  }
}

/// On the order form once the customer chose pickup, in place of the
/// address: they come to the store and pay it, where the store is, and the
/// way there when the store has a place on the map.
class StorePickupFormInfo extends StatelessWidget {
  const StorePickupFormInfo({
    super.key,
    required this.storeName,
    this.place = '',
    this.lat,
    this.lng,
  });

  final String storeName;

  /// The store's governorate and area, as its page writes them.
  final String place;
  final double? lat;
  final double? lng;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.info);
    final lat = this.lat;
    final lng = this.lng;
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: AppSpacing.lg),
      child: Container(
        key: const Key('storeOrderPickupInfo'),
        padding: const EdgeInsetsDirectional.all(AppSpacing.md),
        decoration: BoxDecoration(
          color: tone.background,
          border: Border.all(color: tone.border),
          borderRadius: BorderRadius.circular(AppRadius.md),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.storefront_outlined, color: tone.foreground),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        AppLocalization.get(
                          context,
                          'store_pickup_form_info',
                        ).replaceAll('{store}', storeName),
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: tone.foreground,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (place.trim().isNotEmpty) ...[
                        const SizedBox(height: AppSpacing.xs),
                        Text(
                          place,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: tone.foreground,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
            if (lat != null && lng != null)
              DirectionsButton.toStore(destination: '$lat,$lng'),
          ],
        ),
      ),
    );
  }
}

/// On the customer's order page while a pickup waits for them: what they
/// pay the store at the counter (goods, insurance, an earlier debt part on
/// its own row, the total), the store and the way to it.
class StorePickupReadyBox extends StatelessWidget {
  const StorePickupReadyBox({super.key, required this.order});

  final StoreOrderItem order;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    String money(double amount) => moneyText(amount);
    final goods = order.goodsPrice;
    // The governorate and the town, as the store's page writes them.
    final place = [
      LocationCatalog.localize(context, order.storeGovernorate),
      LocationCatalog.localize(context, order.storeArea),
    ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');
    // «بوصّلها أنا»: the store brings it; paid to it at the door.
    final own = order.isStoreDelivery;
    final lat = own ? null : order.storeLat;
    final lng = own ? null : order.storeLng;
    Widget row(String label, String value, {Key? key, bool total = false}) =>
        Padding(
          padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.xs),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  style: total
                      ? theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        )
                      : theme.textTheme.bodyLarge,
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Text(
                value,
                key: key,
                // Prices in gold, large (approved «واضح وكبير», 2026-12-15).
                style: total
                    ? theme.textTheme.headlineSmall?.copyWith(
                        color: appToneStyle(
                          context,
                          AppTone.warning,
                        ).foreground,
                        fontWeight: FontWeight.w800,
                      )
                    : theme.textTheme.bodyLarge,
              ),
            ],
          ),
        );
    return Card(
      key: const Key('storeOrderPickupBox'),
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(Icons.payments_outlined, color: theme.colorScheme.primary),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    t(own ? 'store_own_pay_title' : 'store_pickup_pay_title'),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.md),
            if (goods != null) row(t('store_order_goods_price'), money(goods)),
            if (own)
              row(
                t('store_own_fee_label'),
                money(order.storeDeliveryFee ?? 0),
                key: const Key('storeOrderOwnFee'),
              ),
            if (order.insuranceFee > 0)
              row(t('store_cart_insurance'), money(order.insuranceFee)),
            // The earlier debt the customer agreed to pay when ordering:
            // its own row, paid to the store with the goods.
            if (order.debtCharge > 0)
              row(
                t('insurance_order_debt_title'),
                money(order.debtCharge),
                key: const Key('storeOrderPickupDebt'),
              ),
            const Divider(),
            row(
              t('store_pickup_pay_total'),
              money(order.pickupTotal),
              key: const Key('storeOrderPickupTotal'),
              total: true,
            ),
            const SizedBox(height: AppSpacing.xs),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.storefront_outlined,
                  size: AppSizes.iconMd,
                  color: theme.colorScheme.onSurfaceVariant,
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        order.storeName,
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      if (place.isNotEmpty)
                        Text(
                          place,
                          key: const Key('storeOrderPickupPlace'),
                          style: theme.textTheme.bodySmall,
                        ),
                    ],
                  ),
                ),
              ],
            ),
            if (lat != null && lng != null)
              DirectionsButton.toStore(destination: '$lat,$lng'),
          ],
        ),
      ),
    );
  }
}

/// On the store's card of a pickup order, under the goods price: what it
/// collects from the customer besides the goods, each on its own line (the
/// order insurance, an earlier insurance debt of the customer), and the
/// total. A delivery keeps its own insurance note.
class StorePickupCollectLines extends StatelessWidget {
  const StorePickupCollectLines({super.key, required this.order});

  final StoreOrderItem order;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final warning = appToneStyle(context, AppTone.warning);
    String line(String key, double amount) => AppLocalization.get(
      context,
      key,
    ).replaceAll('{amount}', moneyNumber(amount));
    return Container(
      key: Key('storeOrderPickupCollect-${order.id}'),
      width: double.infinity,
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLow,
        border: Border.all(color: scheme.outlineVariant),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (order.isStoreDelivery) ...[
            Text(
              line('store_own_collect_fee', order.storeDeliveryFee ?? 0),
              key: Key('storeOrderOwnFee-${order.id}'),
              style: theme.textTheme.bodyMedium,
            ),
            const SizedBox(height: AppSpacing.xs),
          ],
          if (order.insuranceFee > 0) ...[
            Text(
              line('store_pickup_collect_insurance', order.insuranceFee),
              key: Key('storeOrderPickupInsurance-${order.id}'),
              style: theme.textTheme.bodyMedium,
            ),
            const SizedBox(height: AppSpacing.xs),
          ],
          if (order.debtCharge > 0) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.shield_outlined,
                  size: AppSizes.iconSm,
                  color: warning.foreground,
                ),
                const SizedBox(width: AppSpacing.xs),
                Expanded(
                  child: Text(
                    line('store_pickup_collect_debt', order.debtCharge),
                    key: Key('storeOrderPickupDebt-${order.id}'),
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: warning.foreground,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.xs),
          ],
          Text(
            line('store_pickup_collect_total', order.pickupTotal),
            key: Key('storeOrderPickupTotal-${order.id}'),
            style: theme.textTheme.titleSmall?.copyWith(
              fontWeight: FontWeight.w800,
            ),
          ),
        ],
      ),
    );
  }
}

/// «الزبون ما إجا» on the store's card of a waiting pickup. Until
/// [allowedAt] (an hour after ready) only a line saying when the button
/// appears, counting down each second; from then the button, by itself,
/// without a refresh. The hour is the server's: [allowedAt] is its time, so
/// the gate counts on the phone's clock moved by [serverAhead], and a phone
/// whose clock is wrong still gets the button at the server's hour. The
/// server stays the authority on the hour.
class StorePickupNoShowGate extends StatefulWidget {
  const StorePickupNoShowGate({
    super.key,
    required this.allowedAt,
    required this.onPressed,
    this.serverAhead = Duration.zero,
    this.labelKey = 'store_pickup_no_show_button',
  });

  /// The button's words: «الزبون ما إجا», or «الزبون ما استلم» for the
  /// store's own delivery.
  final String labelKey;

  /// From when the store may press it; null when the server did not say
  /// (then the button never shows).
  final DateTime? allowedAt;

  /// How far the server's clock is ahead of this phone's (negative when
  /// behind), as [serverAheadOf] read it when the server's answer arrived;
  /// zero when the server's time is not known.
  final Duration serverAhead;

  /// Null while the card is busy.
  final VoidCallback? onPressed;

  /// The time the gate goes by. Tests replace it and put it back
  /// (`addTearDown(() => StorePickupNoShowGate.clock = DateTime.now)`).
  @visibleForTesting
  static DateTime Function() clock = DateTime.now;

  /// How far [serverNow] (the server's time in an answer that just
  /// arrived) is ahead of this phone's clock.
  static Duration serverAheadOf(DateTime serverNow) =>
      serverNow.difference(clock());

  @override
  State<StorePickupNoShowGate> createState() => _StorePickupNoShowGateState();
}

class _StorePickupNoShowGateState extends State<StorePickupNoShowGate> {
  Timer? _timer;

  /// What is left until the button, or null when there is no time to wait
  /// for (the server gave none).
  Duration? get _left => widget.allowedAt?.difference(
    StorePickupNoShowGate.clock().add(widget.serverAhead),
  );

  /// Still before [StorePickupNoShowGate.allowedAt].
  bool get _counting {
    final left = _left;
    return left != null && left > Duration.zero;
  }

  /// Counts down each second while the hour has not passed, then stops.
  void _restart() {
    _timer?.cancel();
    _timer = null;
    if (!_counting) return;
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return;
      setState(() {});
      if (!_counting) {
        timer.cancel();
        _timer = null;
      }
    });
  }

  @override
  void initState() {
    super.initState();
    _restart();
  }

  @override
  void didUpdateWidget(StorePickupNoShowGate oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.allowedAt != widget.allowedAt ||
        oldWidget.serverAhead != widget.serverAhead) {
      _restart();
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final left = _left;
    if (left == null || left > Duration.zero) {
      var text = t('store_pickup_no_show_wait');
      if (left != null) {
        final minutes = left.inMinutes;
        final seconds = (left.inSeconds % 60).toString().padLeft(2, '0');
        text = '$text $minutes:$seconds';
      }
      return Text(
        text,
        key: const Key('storeOrderNoShowWait'),
        textAlign: TextAlign.center,
        style: theme.textTheme.bodySmall,
      );
    }
    return OutlinedButton.icon(
      key: const Key('storeOrderNoShow'),
      style: OutlinedButton.styleFrom(
        foregroundColor: theme.colorScheme.error,
        minimumSize: const Size(
          AppSizes.minTouchTarget,
          AppSizes.minTouchTarget,
        ),
      ),
      onPressed: widget.onPressed,
      icon: const Icon(Icons.person_off_outlined, size: AppSizes.iconSm),
      label: Text(t(widget.labelKey)),
    );
  }
}

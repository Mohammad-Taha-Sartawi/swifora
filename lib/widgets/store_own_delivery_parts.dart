import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/localization_service.dart';
import '../services/money.dart';
import '../services/store_order_service.dart';
import '../services/theme_service.dart';
import 'ui/directions_button.dart';

/// «بوصّلها أنا» (the owner, 2026-12-25): when it prices an order, the
/// store picks who takes it to the customer, a Swifora driver or itself,
/// and then writes its own delivery price. The platform charges it a
/// driver's commission on it (1 ₪ + VAT, unless the team changed it;
/// nothing in its free month).

/// [commission] in words: «2 ₪ + ضريبة», «10% من سعر التوصيل». An older
/// server does not say it: the amount it began with.
String ownDeliveryCommissionText(
  BuildContext context,
  OwnDeliveryCommission? commission,
) {
  String t(String key) => AppLocalization.get(context, key);
  final rate = commission ?? const OwnDeliveryCommission(value: 1);
  final value = plainNumber(rate.value);
  final amount = rate.percent
      ? t('store_own_delivery_percent').replaceAll('{n}', value)
      : '$value ₪';
  return rate.vat && rate.value > 0
      ? '$amount${t('store_own_delivery_plus_vat')}'
      : amount;
}

/// The delivery price as typed (Arabic digits and a comma too), 0 allowed
/// and no top (the owner, 2026-12-25: the store sets it); null when it is
/// not a price.
double? parseStoreDeliveryFee(String value) {
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  final western = value.trim().split('').map((ch) {
    final index = arabic.indexOf(ch);
    if (index >= 0) return '$index';
    if (ch == '٫' || ch == ',') return '.';
    return ch;
  }).join();
  if (western.isEmpty) return null;
  final fee = double.tryParse(western);
  if (fee == null || fee < 0 || !fee.isFinite) return null;
  return (fee * 100).round() / 100;
}

/// The two choices and, for «بوصّلها أنا», the price field. [own] says
/// which is chosen; [fee] holds what was typed. Put it inside a [Form]:
/// the field's validator runs with the form's.
class OwnDeliveryChoice extends StatelessWidget {
  final ValueNotifier<bool> own;
  final TextEditingController fee;

  /// What the store owes for it.
  final OwnDeliveryCommission? commission;

  const OwnDeliveryChoice({
    super.key,
    required this.own,
    required this.fee,
    this.commission,
  });

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final theme = Theme.of(context);
    return ValueListenableBuilder<bool>(
      valueListenable: own,
      builder: (context, mine, _) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(t('store_own_delivery_who'), style: theme.textTheme.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          _Choice(
            key: const Key('ownDeliveryChoiceDriver'),
            icon: Icons.two_wheeler_rounded,
            title: t('store_own_delivery_driver'),
            subtitle: t('store_own_delivery_driver_hint'),
            selected: !mine,
            onTap: () => own.value = false,
          ),
          const SizedBox(height: AppSpacing.xs),
          _Choice(
            key: const Key('ownDeliveryChoiceMine'),
            icon: Icons.storefront_rounded,
            title: t('store_own_delivery_mine'),
            subtitle: t('store_own_delivery_mine_hint'),
            selected: mine,
            onTap: () => own.value = true,
          ),
          if (mine) ...[
            const SizedBox(height: AppSpacing.sm),
            TextFormField(
              key: const Key('ownDeliveryFeeField'),
              controller: fee,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[0-9٠-٩.,٫]')),
              ],
              decoration: InputDecoration(
                labelText: t('store_own_delivery_fee'),
                suffixText: '₪',
                errorMaxLines: 2,
              ),
              validator: (value) => parseStoreDeliveryFee(value ?? '') == null
                  ? t('store_own_delivery_fee_invalid')
                  : null,
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              t('store_own_delivery_charge_note').replaceAll(
                '{rate}',
                ownDeliveryCommissionText(context, commission),
              ),
              key: const Key('ownDeliveryChargeNote'),
              style: theme.textTheme.bodySmall,
            ),
          ],
        ],
      ),
    );
  }
}

class _Choice extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final bool selected;
  final VoidCallback onTap;

  const _Choice({
    super.key,
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      selected: selected,
      button: true,
      child: Material(
        color: selected
            ? scheme.primaryContainer
            : scheme.surfaceContainerHighest.withValues(alpha: 0.4),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          side: BorderSide(
            color: selected ? scheme.primary : scheme.outlineVariant,
            width: selected ? 2 : 1,
          ),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(AppRadius.md),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 56),
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.sm),
              child: Row(
                children: [
                  Icon(icon, color: selected ? scheme.primary : null),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                        Text(
                          subtitle,
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ],
                    ),
                  ),
                  Icon(
                    selected
                        ? Icons.radio_button_checked
                        : Icons.radio_button_unchecked,
                    color: selected ? scheme.primary : scheme.outline,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// After «تأكيد الطلب» of a list order the store may still pick
/// «بوصّلها أنا»: null when it closed the window, else null [fee] for a
/// driver or its own delivery price.
Future<({double? fee})?> showOwnDeliveryDialog(
  BuildContext context, {
  OwnDeliveryCommission? commission,
}) {
  return showDialog<({double? fee})>(
    context: context,
    builder: (_) => _OwnDeliveryDialog(commission),
  );
}

class _OwnDeliveryDialog extends StatefulWidget {
  final OwnDeliveryCommission? commission;

  const _OwnDeliveryDialog(this.commission);

  @override
  State<_OwnDeliveryDialog> createState() => _OwnDeliveryDialogState();
}

class _OwnDeliveryDialogState extends State<_OwnDeliveryDialog> {
  final _formKey = GlobalKey<FormState>();
  final _own = ValueNotifier(false);
  final _fee = TextEditingController();

  @override
  void dispose() {
    _own.dispose();
    _fee.dispose();
    super.dispose();
  }

  void _send() {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    Navigator.pop(context, (
      fee: _own.value ? parseStoreDeliveryFee(_fee.text) : null,
    ));
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    return AlertDialog(
      key: const Key('ownDeliveryDialog'),
      content: SingleChildScrollView(
        child: Form(
          key: _formKey,
          child: OwnDeliveryChoice(
            own: _own,
            fee: _fee,
            commission: widget.commission,
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(t('cancel')),
        ),
        ElevatedButton(
          key: const Key('ownDeliveryDialogSend'),
          onPressed: _send,
          child: Text(t('store_order_price_send')),
        ),
      ],
    );
  }
}

/// On the store's card of its own delivery: where to take it (the place the
/// customer wrote, its town) and the way there in a maps app, to the map
/// point the customer set when there is one.
class StoreOwnDeliveryAddress extends StatelessWidget {
  const StoreOwnDeliveryAddress({super.key, required this.order});

  final StoreOrderItem order;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final lat = order.dropoffLat;
    final lng = order.dropoffLng;
    final text = DirectionsButton.destinationOf({
      'location': order.location,
      'area': order.customerArea,
      'governorate': order.customerGovernorate,
    });
    final destination = lat != null && lng != null ? '$lat,$lng' : text;
    return Container(
      width: double.infinity,
      padding: const EdgeInsetsDirectional.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLow,
        border: Border.all(color: scheme.outlineVariant),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.place_outlined, color: scheme.primary),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      t('store_own_address_title'),
                      style: theme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    Text(
                      order.location.isEmpty ? text : order.location,
                      key: const Key('storeOwnAddressText'),
                      style: theme.textTheme.bodyMedium,
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (destination.isNotEmpty)
            DirectionsButton.toCustomer(destination: destination),
        ],
      ),
    );
  }
}

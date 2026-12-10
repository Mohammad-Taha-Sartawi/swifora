import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';

import '../services/localization_service.dart';
import '../services/order_request_id.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../services/validators.dart';
import '../widgets/dropoff_pin_card.dart';
import '../widgets/store_identity.dart';
import '../widgets/ui/app_feedback.dart';
import 'shop_store_screen.dart';
import 'store_order_screen.dart';

/// The customer writes an order to an open store, freely as orders are
/// written today ("2 شاورما وبيبسي"; there is no product catalogue), with
/// the delivery address and the number the driver will call. It goes to the
/// store first, which writes the goods price (docs/stores/requirements.md).
class StoreOrderFormScreen extends StatefulWidget {
  final String token;
  final ShopStore store;

  /// The customer's number, to start with.
  final String phone;
  final StoreOrderService? service;

  const StoreOrderFormScreen({
    super.key,
    required this.token,
    required this.store,
    this.phone = '',
    this.service,
  });

  @override
  State<StoreOrderFormScreen> createState() => _StoreOrderFormScreenState();
}

class _StoreOrderFormScreenState extends State<StoreOrderFormScreen> {
  late final StoreOrderService _service = widget.service ?? StoreOrderService();
  final _formKey = GlobalKey<FormState>();
  final _description = TextEditingController();
  final _location = TextEditingController();
  late final _phone = TextEditingController(text: widget.phone);
  final _requestId = OrderRequestId();
  // The exact delivery place on the map, when the customer sets it.
  LatLng? _dropoff;
  bool _sending = false;

  @override
  void dispose() {
    _description.dispose();
    _location.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_sending || !(_formKey.currentState?.validate() ?? false)) return;
    setState(() => _sending = true);
    final description = _description.text.trim();
    final location = _location.text.trim();
    final phone = _phone.text.trim();
    final dropoff = DropoffPinCard.toJson(_dropoff);
    try {
      final order = await _service.place(
        token: widget.token,
        storeId: widget.store.id,
        description: description,
        phone: phone,
        location: location,
        dropoff: dropoff,
        requestId: _requestId.forContent(
          [
            widget.store.id,
            description,
            phone,
            location,
            if (dropoff != null) '${dropoff['lat']},${dropoff['lng']}',
          ].join('\n'),
        ),
      );
      if (!mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'store_order_sent'),
      );
      Navigator.pushReplacement(
        context,
        MaterialPageRoute(
          builder: (_) => StoreOrderScreen(
            token: widget.token,
            orderId: order.id,
            initial: order,
            service: _service,
          ),
        ),
      );
    } on StoreRequestException catch (e) {
      if (!mounted) return;
      AppFeedback.error(context, e.message);
      // An order from this store is still open: show it (its chat takes
      // what was forgotten).
      final open = e.storeOrderId;
      if (e.code == 'STORE_ORDER_OPEN' && open != null && open.isNotEmpty) {
        Navigator.pushReplacement(
          context,
          MaterialPageRoute(
            builder: (_) => StoreOrderScreen(
              token: widget.token,
              orderId: open,
              service: _service,
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Widget _label(BuildContext context, String key) => Padding(
    padding: const EdgeInsetsDirectional.only(
      top: AppSpacing.lg,
      bottom: AppSpacing.sm,
    ),
    child: Text(
      AppLocalization.get(context, key),
      style: Theme.of(
        context,
      ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String? required(String? value) => value == null || value.trim().isEmpty
        ? AppLocalization.get(context, 'required')
        : null;

    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_order_form_title')),
      ),
      body: SafeArea(
        child: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
            children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: ShopStoreLogo(sectionName: widget.store.sectionName),
                title: Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: StoreNameWithBadge(
                    name: widget.store.name,
                    verified: widget.store.verified,
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                subtitle: Text(shopStorePlace(context, widget.store)),
              ),
              Text(
                AppLocalization.get(context, 'shop_order_how'),
                style: theme.textTheme.bodySmall,
              ),
              _label(context, 'store_order_what'),
              TextFormField(
                key: const Key('storeOrderDescription'),
                controller: _description,
                decoration: InputDecoration(
                  hintText: AppLocalization.get(
                    context,
                    'store_order_what_hint',
                  ),
                  prefixIcon: const Icon(Icons.shopping_basket_outlined),
                ),
                minLines: 2,
                maxLines: 5,
                maxLength: StoreOrderService.maxDescriptionLength,
                textInputAction: TextInputAction.newline,
                validator: required,
              ),
              _label(context, 'delivery_location_label'),
              TextFormField(
                key: const Key('storeOrderLocation'),
                controller: _location,
                decoration: InputDecoration(
                  hintText: AppLocalization.get(
                    context,
                    'delivery_location_hint',
                  ),
                  prefixIcon: const Icon(Icons.location_on_outlined),
                ),
                minLines: 1,
                maxLines: 2,
                maxLength: StoreOrderService.maxLocationLength,
                validator: required,
              ),
              DropoffPinCard(
                value: _dropoff,
                onChanged: (point) => setState(() => _dropoff = point),
              ),
              _label(context, 'contact_phone_label'),
              TextFormField(
                key: const Key('storeOrderPhone'),
                controller: _phone,
                decoration: InputDecoration(
                  hintText: '05x xxx xxxx',
                  helperText: AppLocalization.get(context, 'phone_hint'),
                  helperMaxLines: 2,
                  errorMaxLines: 3,
                  prefixIcon: const Icon(Icons.phone_outlined),
                ),
                keyboardType: TextInputType.phone,
                textDirection: TextDirection.ltr,
                autofillHints: const [AutofillHints.telephoneNumber],
                maxLength: 20,
                // The driver calls this number: a real mobile only.
                validator: (value) {
                  if (value == null || value.trim().isEmpty) {
                    return AppLocalization.get(context, 'required');
                  }
                  return Validators.isValidPhone(value)
                      ? null
                      : AppLocalization.get(context, 'phone_invalid_hint');
                },
              ),
              const SizedBox(height: AppSpacing.xl),
              SizedBox(
                height: 52,
                child: ElevatedButton.icon(
                  key: const Key('storeOrderSend'),
                  onPressed: _sending ? null : _send,
                  icon: _sending
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.send_outlined),
                  label: Text(AppLocalization.get(context, 'store_order_send')),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

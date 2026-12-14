import 'dart:async';

import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';

import '../services/jwt_token.dart';
import '../services/location_catalog.dart';
import '../services/localization_service.dart';
import '../services/order_request_id.dart';
import '../services/saved_dropoff_places.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../services/validators.dart';
import '../widgets/dropoff_pin_card.dart';
import '../widgets/saved_dropoff_places_bar.dart';
import '../widgets/store_identity.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/insurance_debt_dialog.dart';
import '../widgets/missing_fields.dart';
import '../services/insurance_service.dart';
import 'shop_store_screen.dart';
import 'store_order_screen.dart';

/// The customer writes an order to an open store, freely as orders are
/// written today ("2 شاورما وبيبسي"; there is no product catalogue), with
/// the delivery address and the number the driver will call. It goes to the
/// store first, which writes the goods price (docs/stores/requirements.md).
///
/// An account with no area yet (a Google or Apple sign-up) is asked for it
/// here once, as on a delivery order: the server answers
/// LOCATION_REQUIRED_PLACE, the governorate and city fields appear (the
/// store's governorate to start with), and the server keeps the choice
/// (audit 2026-12-10: there was nowhere to choose it).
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

  /// The part of an insurance debt the customer agreed to pay with this order.
  double? _debtPayment;

  // Each account keeps its own earlier delivery places (on this phone).
  late final String _userId = JwtToken.userId(widget.token);

  // The customer's area, asked only when the account has none.
  bool _needsPlace = false;
  bool _placeLoading = false;
  bool _placeFailed = false;
  List<GovernorateOption> _governorates = const [];
  String? _governorate;
  String? _area;
  final _cityFieldKey = GlobalKey<FormFieldState<String>>();

  GovernorateOption? get _currentGovernorate {
    for (final option in _governorates) {
      if (option.name == _governorate) return option;
    }
    return null;
  }

  Future<void> _loadPlaces() async {
    setState(() {
      _placeLoading = true;
      _placeFailed = false;
    });
    try {
      final options = await LocationCatalog.load();
      if (!mounted) return;
      final start = widget.store.governorate.trim();
      setState(() {
        _governorates = options;
        _placeLoading = false;
        if (_governorate == null && start.isNotEmpty) {
          for (final option in options) {
            if (start == option.name ||
                start == option.nativeName ||
                start == option.areaValue) {
              _governorate = option.name;
              break;
            }
          }
        }
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _placeLoading = false;
          _placeFailed = true;
        });
      }
    }
  }

  @override
  void dispose() {
    _description.dispose();
    _location.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_sending) return;
    // Says which fields are missing, by the names over them.
    final invalid = _formKey.currentState?.validateGranularly() ?? const {};
    if (showMissingFields(
      context,
      invalid,
      names: {
        const Key('storeOrderDescription'): AppLocalization.get(
          context,
          'store_order_what',
        ),
        const Key('storeOrderLocation'): AppLocalization.get(
          context,
          'delivery_location_label',
        ),
        const Key('storeOrderPhone'): AppLocalization.get(
          context,
          'contact_phone_label',
        ),
      },
    )) {
      return;
    }
    if (_needsPlace && _governorates.isEmpty) {
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'profile_areas_failed'),
      );
      return;
    }
    setState(() => _sending = true);
    var sendAgain = false;
    final description = _description.text.trim();
    final location = _location.text.trim();
    final phone = _phone.text.trim();
    final dropoff = DropoffPinCard.toJson(_dropoff);
    final point = _dropoff;
    final governorate = _needsPlace ? _governorate : null;
    final area = _needsPlace ? _area : null;
    try {
      final order = await _service.place(
        token: widget.token,
        storeId: widget.store.id,
        description: description,
        phone: phone,
        location: location,
        dropoff: dropoff,
        governorate: governorate,
        area: area,
        insuranceDebtPayment: _debtPayment,
        requestId: _requestId.forContent(
          [
            widget.store.id,
            description,
            phone,
            location,
            if (dropoff != null) '${dropoff['lat']},${dropoff['lng']}',
            ?governorate,
            ?area,
          ].join('\n'),
        ),
      );
      if (point != null) {
        unawaited(SavedDropoffPlaces.remember(_userId, point, label: location));
      }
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
    } on InsuranceDebtRequired catch (debt) {
      // An insurance debt: no order without agreeing to pay a part of it.
      if (!mounted) return;
      final payment = await showInsuranceDebtDialog(context, debt.wallet);
      if (payment != null) {
        _debtPayment = payment;
        sendAgain = true;
      }
    } on StoreRequestException catch (e) {
      if (!mounted) return;
      // No area on the account yet: ask for it here, then send again.
      if (e.code == 'LOCATION_REQUIRED_PLACE' && !_needsPlace) {
        setState(() => _needsPlace = true);
        AppFeedback.info(
          context,
          AppLocalization.get(context, 'store_order_place_needed'),
        );
        await _loadPlaces();
        return;
      }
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
    if (sendAgain && mounted) await _send();
  }

  /// The governorate, then its city or village (or the whole governorate),
  /// as on a delivery order.
  List<Widget> _placeFields(BuildContext context) {
    final theme = Theme.of(context);
    final isAr = AppLocalization.isArabic(context);
    final required = AppLocalization.get(context, 'required');
    final governorate = _currentGovernorate;
    return [
      _label(context, 'order_place_label'),
      Text(
        AppLocalization.get(context, 'order_place_hint'),
        style: theme.textTheme.bodySmall,
      ),
      const SizedBox(height: AppSpacing.sm),
      if (_placeLoading)
        const LinearProgressIndicator()
      else if (_placeFailed && _governorates.isEmpty)
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton.icon(
            key: const Key('storeOrderPlaceRetry'),
            onPressed: _loadPlaces,
            icon: const Icon(Icons.refresh),
            label: Text(AppLocalization.get(context, 'profile_areas_failed')),
          ),
        )
      else ...[
        DropdownButtonFormField<String>(
          key: const Key('storeOrderGovernorate'),
          initialValue: _governorate,
          isExpanded: true,
          decoration: InputDecoration(
            labelText: AppLocalization.get(context, 'governorate'),
            prefixIcon: const Icon(Icons.map_outlined),
          ),
          items: _governorates
              .map(
                (option) => DropdownMenuItem(
                  value: option.name,
                  child: Text(isAr ? option.nativeName : option.displayName),
                ),
              )
              .toList(),
          onChanged: (value) {
            _cityFieldKey.currentState?.didChange(null);
            setState(() {
              _governorate = value;
              _area = null;
            });
          },
          validator: (value) => value == null ? required : null,
        ),
        const SizedBox(height: AppSpacing.md),
        DropdownButtonFormField<String>(
          key: _cityFieldKey,
          initialValue: _area,
          isExpanded: true,
          decoration: InputDecoration(
            labelText: AppLocalization.get(context, 'city_village'),
            prefixIcon: const Icon(Icons.location_city_outlined),
          ),
          items: governorate == null
              ? const <DropdownMenuItem<String>>[]
              : [
                  DropdownMenuItem(
                    value: governorate.areaValue,
                    child: Text(
                      AppLocalization.get(
                        context,
                        'profile_whole_governorate',
                      ).replaceFirst(
                        '%s',
                        isAr ? governorate.nativeName : governorate.displayName,
                      ),
                    ),
                  ),
                  ...governorate
                      .citiesSortedFor(arabic: isAr)
                      .map(
                        (city) => DropdownMenuItem(
                          value: city,
                          child: Text(
                            governorate.cityLabel(city, arabic: isAr),
                          ),
                        ),
                      ),
                ],
          onChanged: governorate == null
              ? null
              : (value) => setState(() => _area = value),
          validator: (value) => value == null ? required : null,
        ),
      ],
    ];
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
          // Every field is built, so every one is checked on send (a lazy
          // list skips the ones out of view).
          child: SingleChildScrollView(
            padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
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
                SavedDropoffPlacesBar(
                  userId: _userId,
                  value: _dropoff,
                  onChoose: (point) => setState(() => _dropoff = point),
                ),
                if (_needsPlace) ..._placeFields(context),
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
                    label: Text(
                      AppLocalization.get(context, 'store_order_send'),
                    ),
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

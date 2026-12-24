import 'dart:async';

import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';

import '../services/jwt_token.dart';
import '../services/location_catalog.dart';
import '../services/localization_service.dart';
import '../services/order_request_id.dart';
import '../services/saved_dropoff_places.dart';
import '../services/store_cart.dart';
import '../services/store_cart_storage.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/store_weight.dart';
import '../services/theme_service.dart';
import '../services/validators.dart';
import '../widgets/dropoff_pin_card.dart';
import '../widgets/store_cart_remove.dart';
import '../widgets/saved_dropoff_places_bar.dart';
import '../widgets/store_identity.dart';
import '../widgets/store_pickup_parts.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/insurance_debt_dialog.dart';
import '../widgets/missing_fields.dart';
import '../services/insurance_service.dart';
import '../services/money.dart';
import 'shop_store_screen.dart';
import 'store_order_screen.dart';
import '../widgets/ui/area_picker_field.dart';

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
///
/// With a [cart] (an official store, owner 2026-12-15) it is «سلتك»: the
/// cart's lines instead of the text, a note for the store, the items'
/// total with the insurance, and «أرسل الطلب للمتجر».
///
/// At a store that offers it ([ShopStore.pickup]) the customer chooses
/// between a delivery and «استلام من المحل» (the owner, 2026-12-22): they
/// collect the order at the store and pay the store, so no address, no place
/// on the map and no area are asked for or sent. Elsewhere the screen is as
/// it was and sends nothing new.
class StoreOrderFormScreen extends StatefulWidget {
  final String token;
  final ShopStore store;

  /// The customer's number, to start with.
  final String phone;
  final StoreOrderService? service;

  /// The cart to send; null for an order written freely.
  final StoreCart? cart;

  /// Reads the store's list again and reprices the cart (the prices moved).
  final Future<void> Function()? refreshCart;

  /// The insurance on top of the goods; a test passes its own.
  final InsuranceService? insuranceService;

  const StoreOrderFormScreen({
    super.key,
    required this.token,
    required this.store,
    this.phone = '',
    this.service,
    this.cart,
    this.refreshCart,
    this.insuranceService,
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

  // «استلام من المحل»: whether this store offers it (the choice shows only
  // then), and the way chosen: 'delivery' or 'pickup', as the server names
  // them.
  late bool _pickupOffered = widget.store.pickup;
  String _fulfillment = 'delivery';

  /// The customer collects the order at the store: no address, no driver.
  bool get _pickup => _pickupOffered && _fulfillment == 'pickup';

  /// The way changed: a debt part agreed to under the other way's words (pay
  /// the driver / pay the store) is asked for again with the right ones.
  /// [offered] false: the store stopped offering pickup (the server said so).
  void _setFulfillment(String value, {bool offered = true}) {
    if (value == _fulfillment && offered == _pickupOffered) return;
    setState(() {
      _pickupOffered = offered;
      _fulfillment = value;
      _debtPayment = null;
    });
  }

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

  /// The cart's note for the store, and the insurance on top (0: none).
  late final _cartNote = TextEditingController(text: widget.cart?.note ?? '');
  double _insuranceFee = 0;

  @override
  void initState() {
    super.initState();
    final cart = widget.cart;
    if (cart != null) {
      cart.addListener(_cartChanged);
      _loadInsurance();
    }
  }

  Future<void> _loadInsurance() async {
    // The store's page said it for this store and customer.
    if (widget.store.insuranceFee case final fee?) {
      _insuranceFee = fee;
      return;
    }
    try {
      final wallet = await (widget.insuranceService ?? InsuranceService()).mine(
        widget.token,
      );
      if (mounted && wallet.enabled && wallet.fee > 0) {
        setState(() => _insuranceFee = wallet.fee);
      }
    } catch (_) {
      // Not known: the store's confirmation says it.
    }
  }

  /// The cart emptied (its last line taken out): back to the store.
  void _cartChanged() {
    if (!mounted) return;
    if (widget.cart!.isEmpty) {
      Navigator.maybePop(context);
      return;
    }
    setState(() {});
  }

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
    widget.cart?.removeListener(_cartChanged);
    _cartNote.dispose();
    _description.dispose();
    _location.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_sending) return;
    // One send is one way from start to end, whatever happens meanwhile.
    final pickup = _pickup;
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
    // The area chooses drivers: a pickup neither needs nor sends it.
    if (_needsPlace && !pickup && _governorates.isEmpty) {
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'profile_areas_failed'),
      );
      return;
    }
    setState(() => _sending = true);
    var sendAgain = false;
    final cart = widget.cart;
    final description = _description.text.trim();
    // «استلام من المحل»: no address, no place on the map, no area (what was
    // typed stays in the fields for a delivery).
    final location = pickup ? '' : _location.text.trim();
    final phone = _phone.text.trim();
    final dropoff = pickup ? null : DropoffPinCard.toJson(_dropoff);
    final point = pickup ? null : _dropoff;
    final governorate = _needsPlace && !pickup ? _governorate : null;
    final area = _needsPlace && !pickup ? _area : null;
    try {
      final items = cart?.lines.map((line) => line.toJson()).toList();
      final requestId = _requestId.forContent(
        [
          widget.store.id,
          if (items != null)
            '${items.map((item) => item.toString()).join()}${cart!.note}'
          else
            description,
          phone,
          location,
          if (dropoff != null) '${dropoff['lat']},${dropoff['lng']}',
          ?governorate,
          ?area,
          // The same order as a delivery and as a pickup are two orders.
          if (pickup) 'pickup',
        ].join('\n'),
      );
      final order = cart != null
          ? await _service.placeCart(
              token: widget.token,
              storeId: widget.store.id,
              items: items!,
              note: cart.note,
              seenTotal: cart.total,
              phone: phone,
              location: location,
              dropoff: dropoff,
              governorate: governorate,
              area: area,
              insuranceDebtPayment: _debtPayment,
              requestId: requestId,
              fulfillment: pickup ? 'pickup' : null,
            )
          : await _service.place(
              token: widget.token,
              storeId: widget.store.id,
              description: description,
              phone: phone,
              location: location,
              dropoff: dropoff,
              governorate: governorate,
              area: area,
              insuranceDebtPayment: _debtPayment,
              requestId: requestId,
              fulfillment: pickup ? 'pickup' : null,
            );
      // Sent: the cart is done.
      cart?.removeListener(_cartChanged);
      cart?.clear();
      // Also when the store's page was closed meanwhile.
      if (cart != null) {
        unawaited(StoreCartStorage.forget(_userId, widget.store.id));
      }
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
      // For a pickup the part is paid to the store, and the window says so.
      final payment = await showInsuranceDebtDialog(
        context,
        debt.wallet,
        pickup: pickup,
      );
      if (payment != null) {
        _debtPayment = payment;
        sendAgain = true;
      }
    } on StoreRequestException catch (e) {
      if (!mounted) return;
      // The store does not offer pickup any more (switched off, or one of
      // its phones runs an old app): back to a delivery, the choice goes and
      // the address fields return. A debt part agreed to for the pickup is
      // forgotten: the next send asks again with the delivery words.
      if (e.code == 'PICKUP_UNAVAILABLE') {
        _setFulfillment('delivery', offered: false);
        AppFeedback.error(context, e.message);
        return;
      }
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
      // The cart is out of date: the item is gone, or the prices or
      // choices moved. It is fixed; the customer looks and sends again.
      if (cart != null) {
        final itemId = e.itemId;
        if (e.code == 'ITEM_UNAVAILABLE' && itemId != null) {
          cart.removeItem(itemId);
        } else if (e.code == 'PRICES_CHANGED' || e.code == 'INVALID_OPTIONS') {
          await widget.refreshCart?.call();
        }
      }
      if (!mounted) return;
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
        AreaPickerField(
          key: _cityFieldKey,
          initialValue: _area,
          decoration: InputDecoration(
            labelText: AppLocalization.get(context, 'city_village'),
            prefixIcon: const Icon(Icons.location_city_outlined),
          ),
          choices: governorate == null
              ? const <AreaChoice>[]
              : governorateAreaChoices(
                  governorate,
                  arabic: isAr,
                  wholeLabel:
                      AppLocalization.get(
                        context,
                        'profile_whole_governorate',
                      ).replaceFirst(
                        '%s',
                        isAr ? governorate.nativeName : governorate.displayName,
                      ),
                ),
          onChanged: governorate == null
              ? null
              : (value) => setState(() => _area = value),
          validator: (value) => value == null ? required : null,
        ),
      ],
    ];
  }

  /// Takes a line out (with the question, unless the customer chose not
  /// to be asked again).
  Future<void> _removeLine(StoreCart cart, int index) async {
    if (index >= cart.lines.length) return;
    final line = cart.lines[index];
    final ok = await confirmStoreCartRemove(context, itemName: line.item.name);
    if (!ok || !mounted) return;
    final now = cart.lines.indexWhere((other) => identical(other, line));
    if (now >= 0) cart.setQuantity(now, 0);
  }

  /// Empties the cart; the last line out goes back to the store.
  Future<void> _clearCart(StoreCart cart) async {
    if (!await confirmStoreCartRemove(context)) return;
    if (mounted) cart.clear();
  }

  /// The cart's lines (how many of each, at one tap; one tap takes a line
  /// out, one empties the cart: the owner, 2026-12-17), and its note.
  List<Widget> _cartParts(BuildContext context, StoreCart cart) {
    final theme = Theme.of(context);
    final danger = theme.colorScheme.error;
    String t(String key) => AppLocalization.get(context, key);
    return [
      Align(
        alignment: AlignmentDirectional.centerEnd,
        child: TextButton.icon(
          key: const Key('storeCartClear'),
          onPressed: _sending ? null : () => _clearCart(cart),
          style: TextButton.styleFrom(foregroundColor: danger),
          icon: const Icon(Icons.remove_shopping_cart_outlined),
          label: Text(t('store_cart_clear')),
        ),
      ),
      for (final (index, line) in cart.lines.indexed)
        Padding(
          key: Key('storeCartLine-$index'),
          padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(line.item.name, style: theme.textTheme.titleMedium),
                    if (line.options.isNotEmpty)
                      Text(
                        line.options.map((option) => option.name).join(' • '),
                        style: theme.textTheme.bodyMedium,
                      ),
                    if (line.note.isNotEmpty)
                      Text('«${line.note}»', style: theme.textTheme.bodySmall),
                    // «بمبلغ»: about what it weighs.
                    if (line.byAmount)
                      Text(
                        t('store_cart_about_weight').replaceAll(
                          '{weight}',
                          storeGramsText(
                            line.kilos,
                            AppLocalization.isArabic(context),
                          ),
                        ),
                        key: Key('storeCartAboutWeight-$index'),
                        style: theme.textTheme.bodySmall,
                      ),
                    Text(
                      moneyText(line.lineTotal),
                      style: theme.textTheme.titleSmall?.copyWith(
                        color: appToneStyle(context, AppTone.accent).solid,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                key: Key('storeCartLess-$index'),
                tooltip: t(
                  line.byAmount
                      ? 'store_cart_less_amount'
                      : line.item.byWeight
                      ? 'store_cart_less_weight'
                      : 'store_cart_less',
                ),
                // The least stays (a piece, a quarter kilo, 5 ₪): taking
                // it out is the bin's job.
                onPressed:
                    _sending ||
                        (line.byAmount
                            ? line.amount! <= storeMinAmount
                            : line.quantity <= StoreCart.fit(line.item, 0))
                    ? null
                    : () => cart.step(index, more: false),
                icon: const Icon(Icons.remove_circle_outline),
              ),
              ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 28),
                child: Text(
                  line.byAmount
                      ? moneyText(line.amount!)
                      : line.item.byWeight
                      ? '${storeQuantityNumber(line.quantity)} ${t('store_menu_kg')}'
                      : storeQuantityNumber(line.quantity),
                  key: Key('storeCartAmount-$index'),
                  textAlign: TextAlign.center,
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              IconButton(
                key: Key('storeCartMore-$index'),
                tooltip: t(
                  line.byAmount
                      ? 'store_cart_more_amount'
                      : line.item.byWeight
                      ? 'store_cart_more_weight'
                      : 'store_cart_more',
                ),
                onPressed:
                    _sending ||
                        (line.byAmount
                            ? line.amount! + storeAmountStep >
                                  storeMaxAmount(line.unitPrice)
                            : line.quantity >= StoreCart.fit(line.item, 1e9))
                    ? null
                    : () => cart.step(index, more: true),
                icon: const Icon(Icons.add_circle_outline),
              ),
              IconButton(
                key: Key('storeCartRemove-$index'),
                tooltip: t('store_cart_remove'),
                color: danger,
                onPressed: _sending ? null : () => _removeLine(cart, index),
                icon: const Icon(Icons.delete_outline),
              ),
            ],
          ),
        ),
      _label(context, 'store_cart_note'),
      TextFormField(
        key: const Key('storeCartNote'),
        controller: _cartNote,
        maxLength: StoreCart.maxNoteLength,
        minLines: 1,
        maxLines: 3,
        decoration: InputDecoration(
          hintText: t('store_cart_note_hint'),
          prefixIcon: const Icon(Icons.sticky_note_2_outlined),
        ),
        onChanged: (value) => cart.note = value.trim(),
      ),
    ];
  }

  /// The items' total, the insurance on top, what is paid with the goods;
  /// the delivery is the drivers' offers (none for a pickup: paid to the
  /// store).
  Widget _cartSummary(BuildContext context, StoreCart cart) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    String money(double amount) => moneyText(amount);
    Widget row(String label, String value, {Key? key, bool total = false}) =>
        Padding(
          padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.xs),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  style: total
                      ? theme.textTheme.titleMedium
                      : theme.textTheme.bodyLarge,
                ),
              ),
              Text(
                value,
                key: key,
                style: total
                    ? theme.textTheme.headlineSmall?.copyWith(
                        color: appToneStyle(context, AppTone.accent).solid,
                        fontWeight: FontWeight.w800,
                      )
                    : theme.textTheme.bodyLarge,
              ),
            ],
          ),
        );
    return Card(
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            row(t('store_cart_items'), money(cart.total)),
            if (_insuranceFee > 0)
              row(
                t('store_cart_insurance'),
                money(_insuranceFee),
                key: const Key('storeCartInsurance'),
              ),
            const Divider(),
            row(
              t('store_cart_total'),
              money(cart.total + _insuranceFee),
              key: const Key('storeCartSum'),
              total: true,
            ),
            Text(
              t(
                _pickup ? 'store_pickup_cart_note' : 'store_cart_delivery_note',
              ),
              key: const Key('storeCartWayNote'),
              style: theme.textTheme.bodySmall,
            ),
          ],
        ),
      ),
    );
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

    final cart = widget.cart;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          AppLocalization.get(
            context,
            cart != null ? 'store_cart_title' : 'store_order_form_title',
          ),
        ),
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
                if (cart != null)
                  ..._cartParts(context, cart)
                else ...[
                  Text(
                    AppLocalization.get(
                      context,
                      _pickup ? 'store_pickup_order_how' : 'shop_order_how',
                    ),
                    key: const Key('storeOrderHow'),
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
                ],
                // «استلام من المحل»: only at a store that offers it.
                if (_pickupOffered)
                  StorePickupChoice(
                    value: _fulfillment,
                    onChanged: _sending ? null : _setFulfillment,
                  ),
                if (_pickup)
                  // No address: where the store is, and the way to it.
                  StorePickupFormInfo(
                    storeName: widget.store.name,
                    place: shopStorePlace(context, widget.store),
                    lat: widget.store.lat,
                    lng: widget.store.lng,
                  )
                else ...[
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
                  // The customer's area chooses the drivers: a delivery only.
                  if (_needsPlace) ..._placeFields(context),
                ],
                _label(context, 'contact_phone_label'),
                TextFormField(
                  key: const Key('storeOrderPhone'),
                  controller: _phone,
                  decoration: InputDecoration(
                    hintText: '05x xxx xxxx',
                    // Who sees it, and when: the driver, or on a pickup
                    // the store.
                    helperText: AppLocalization.get(
                      context,
                      _pickup ? 'store_pickup_phone_hint' : 'phone_hint',
                    ),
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
                if (cart != null) ...[
                  const SizedBox(height: AppSpacing.lg),
                  _cartSummary(context, cart),
                ],
                const SizedBox(height: AppSpacing.xl),
                SizedBox(
                  height: cart != null ? 58 : 52,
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
                      AppLocalization.get(
                        context,
                        cart != null ? 'store_cart_send' : 'store_order_send',
                      ),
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

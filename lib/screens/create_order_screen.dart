import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../bloc/order/order_bloc.dart';
import '../bloc/order/order_event.dart';
import '../bloc/order/order_state.dart';
import '../models/user_model.dart';
import '../services/responsive.dart';
import '../services/localization_service.dart';
import '../services/saved_dropoff_places.dart';
import '../services/location_catalog.dart';
import '../services/order_form.dart';
import '../services/order_request_id.dart';
import '../services/api_config.dart';
import '../services/theme_service.dart';
import '../services/user_service.dart';
import '../services/validators.dart';
import 'package:latlong2/latlong.dart';

import '../widgets/brand/swifora_brand.dart';
import '../widgets/dropoff_pin_card.dart';
import '../widgets/frequent_items_section.dart';
import '../widgets/saved_dropoff_places_bar.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/leave_guard.dart';
import '../widgets/insurance_debt_dialog.dart';
import '../widgets/missing_fields.dart';
import '../widgets/ui/area_picker_field.dart';

/// M-CREATE-ORDER (owner-approved layout). Submission is one step. The
/// approved image also shows a review step and photo attachments; those
/// need separate feature approval and are not part of this screen yet.
///
/// A customer who has not chosen a place yet (signed up with Google) also
/// picks the governorate and city/village here, once: the order goes to
/// the drivers there and the place is saved on the account.
/// The details of an earlier order, to start a new one from ("order
/// again"): the customer reviews them and sends the order themselves.
class OrderDraft {
  final String type;
  final String description;
  final String location;
  final String phone;

  /// The new form's answers (services/order_form.dart), when the order had
  /// them.
  final String pickup;
  final int? passengers;
  final String? vehicleKind;
  final String? goodsSize;
  final bool loadingHelp;
  final String shopName;

  const OrderDraft({
    required this.type,
    required this.description,
    this.location = '',
    this.phone = '',
    this.pickup = '',
    this.passengers,
    this.vehicleKind,
    this.goodsSize,
    this.loadingHelp = false,
    this.shopName = '',
  });

  /// From an order as the server lists it: the customer's own words when
  /// it was sent from the new form, else its whole description.
  factory OrderDraft.fromOrder(Map<String, dynamic> order) {
    final details = order['details'];
    final passengers = order['passengers'];
    final size = order['goodsSize']?.toString();
    final vehicle = order['vehicleKind']?.toString();
    return OrderDraft(
      type: order['type']?.toString() ?? '',
      description: details is String
          ? details
          : order['description']?.toString() ?? '',
      location: order['location']?.toString() ?? '',
      phone: order['phone']?.toString() ?? '',
      pickup: order['pickup']?.toString() ?? '',
      passengers: passengers is num ? passengers.toInt() : null,
      vehicleKind: OrderForm.vehicleKinds.contains(vehicle) ? vehicle : null,
      goodsSize: OrderForm.goodsSizes.contains(size) ? size : null,
      loadingHelp: order['loadingHelp'] == true,
      shopName: order['shopName']?.toString() ?? '',
    );
  }
}

/// A store ordering a driver for itself (the owner, 2026-12-17): its name,
/// its address and pin fill the delivery place, its number the phone.
class StoreOrderPlace {
  final String name;
  final String address;
  final LatLng? point;
  final String phone;

  const StoreOrderPlace({
    required this.name,
    this.address = '',
    this.point,
    this.phone = '',
  });
}

class CreateOrderScreen extends StatefulWidget {
  final UserModel user;
  final String token;

  /// Filled in from an earlier order ("order again"); nothing is sent until
  /// the customer taps send.
  final OrderDraft? draft;

  /// Governorates where drivers of the customer's governorate are right
  /// now (from the home): the customer may order from one of them.
  final List<AwayGovernorate> awayGovernorates;

  /// The store's place when a store orders (its place sends the order).
  final StoreOrderPlace? storePlace;

  const CreateOrderScreen({
    super.key,
    required this.user,
    required this.token,
    this.awayGovernorates = const [],
    this.draft,
    this.storePlace,
  });

  @override
  State<CreateOrderScreen> createState() => _CreateOrderScreenState();
}

class _CreateOrderScreenState extends State<CreateOrderScreen> {
  String? _selectedType;
  bool _typeMissing = false;
  final _descController = TextEditingController();
  late final _phoneController = TextEditingController(text: widget.user.phone);
  final _locationController = TextEditingController();
  // The exact delivery place on the map, when the customer sets it.
  LatLng? _dropoff;
  // The new form, per type (the owner, 2026-12-18): where a ride starts or
  // goods are loaded, how many ride, the goods' size, loading help, and the
  // shop a product comes from.
  final _pickupController = TextEditingController();
  LatLng? _pickupPoint;
  int? _passengers;
  String? _vehicleKind;
  String? _goodsSize;
  bool _loadingHelp = false;
  final _shopController = TextEditingController();
  // The pin and address of the order being sent: kept among the earlier
  // places (on this phone) once the order is sent.
  ({LatLng point, String label})? _sentPlace;
  final _formKey = GlobalKey<FormState>();
  // For what is missing (widgets/missing_fields.dart): where the order's
  // type is chosen, and the fields whose label is a text above them.
  final _typeTitleKey = GlobalKey();
  static const _descriptionFieldKey = Key('orderDescriptionField');
  static const _locationFieldKey = Key('orderLocationField');
  static const _phoneFieldKey = Key('orderPhoneField');
  static const _pickupFieldKey = Key('orderPickupField');
  static const _shopFieldKey = Key('orderShopField');
  // Where how many ride, or the goods' size, is chosen.
  final _choiceTitleKey = GlobalKey();
  final _vehicleTitleKey = GlobalKey();
  final _cityFieldKey = GlobalKey<FormFieldState<String>>();

  List<GovernorateOption> _governorates = [];
  bool _placeLoading = false;
  bool _placeFailed = false;
  bool _needsPlace = false;
  bool _triedToSend = false;
  final OrderRequestId _requestId = OrderRequestId();
  String? _governorate;
  String? _area;

  // From another governorate: offered only when drivers of the customer's
  // governorate are in other governorates right now.
  List<AwayGovernorate> get _awayGovernorates => widget.awayGovernorates;
  bool _fromOtherGovernorate = false;
  String? _pickupGovernorate;

  GovernorateOption? get _currentGovernorate {
    for (final option in _governorates) {
      if (option.name == _governorate) return option;
    }
    return null;
  }

  @override
  void initState() {
    super.initState();
    final draft = widget.draft;
    if (draft != null) {
      if (const {'product', 'people', 'goods'}.contains(draft.type)) {
        _selectedType = draft.type;
      }
      _descController.text = draft.description;
      _locationController.text = draft.location;
      if (draft.phone.trim().isNotEmpty) _phoneController.text = draft.phone;
      _pickupController.text = draft.pickup;
      _passengers = draft.passengers;
      _vehicleKind = draft.vehicleKind;
      _goodsSize = draft.goodsSize;
      _loadingHelp = draft.loadingHelp;
      _shopController.text = draft.shopName;
    }
    final store = widget.storePlace;
    if (store != null && draft == null) {
      _locationController.text = store.address;
      _dropoff = store.point;
      if (store.phone.trim().isNotEmpty) _phoneController.text = store.phone;
    }
    // A store's order goes out from the store's place: nothing to ask.
    if (store == null && widget.user.governorate.trim().isEmpty) _loadPlaces();
    _opened = _written();
  }

  /// What was typed or put on the map, to know whether leaving loses it.
  late final String _opened;
  String _written() => [
    for (final field in _fields) field.text.trim(),
    '$_dropoff',
    '$_pickupPoint',
  ].join('\u0001');

  List<TextEditingController> get _fields => [
    _descController,
    _phoneController,
    _locationController,
    _pickupController,
    _shopController,
  ];

  /// "Order from another governorate": a switch, then the governorate.
  List<Widget> _otherGovernorateFields(BuildContext context) {
    final theme = Theme.of(context);
    final arabic = Localizations.localeOf(context).languageCode == 'ar';
    return [
      const SizedBox(height: AppSpacing.md),
      SwitchListTile(
        key: const Key('fromOtherGovernorateSwitch'),
        contentPadding: EdgeInsetsDirectional.zero,
        value: _fromOtherGovernorate,
        onChanged: (value) => setState(() {
          _fromOtherGovernorate = value;
          if (!value) _pickupGovernorate = null;
        }),
        secondary: const Icon(Icons.alt_route_rounded),
        title: Text(
          AppLocalization.get(context, 'pickup_other_gov_title'),
          style: theme.textTheme.titleSmall,
        ),
        subtitle: Text(
          AppLocalization.get(context, 'pickup_other_gov_subtitle'),
          style: theme.textTheme.bodySmall,
        ),
      ),
      if (_fromOtherGovernorate) ...[
        _fieldLabel(
          context,
          AppLocalization.get(context, 'pickup_governorate_label'),
        ),
        DropdownButtonFormField<String>(
          key: const Key('pickupGovernorateField'),
          initialValue: _pickupGovernorate,
          isExpanded: true,
          decoration: const InputDecoration(
            prefixIcon: Icon(Icons.place_outlined),
          ),
          items: [
            for (final g in _awayGovernorates)
              DropdownMenuItem(
                value: g.governorate,
                child: Text(
                  AppLocalization.get(context, 'pickup_governorate_option')
                      .replaceAll('%s', g.displayName(arabic))
                      .replaceAll('%d', '${g.count}'),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
          ],
          onChanged: (value) => setState(() => _pickupGovernorate = value),
          validator: (value) => _fromOtherGovernorate && value == null
              ? AppLocalization.get(context, 'pickup_governorate_required')
              : null,
        ),
      ],
    ];
  }

  static bool _isGovernorate(GovernorateOption option, String value) =>
      value.isNotEmpty &&
      (value == option.name ||
          value == option.nativeName ||
          value == option.areaValue);

  /// No governorate on the account: the place is needed unless an older
  /// account already has a city/village. The phone's location (only a
  /// governorate) preselects the governorate.
  Future<void> _loadPlaces() async {
    setState(() {
      _placeLoading = true;
      _placeFailed = false;
    });
    final area = widget.user.area.trim();
    try {
      final options = await LocationCatalog.load();
      if (!mounted) return;
      final hasCity =
          area.isNotEmpty && !options.any((o) => _isGovernorate(o, area));
      final hint = area.isNotEmpty ? area : (ApiConfig.detectedArea ?? '');
      setState(() {
        _governorates = options;
        _placeLoading = false;
        _needsPlace = !hasCity;
        if (_needsPlace && _governorate == null) {
          for (final option in options) {
            if (_isGovernorate(option, hint)) {
              _governorate = option.name;
              break;
            }
          }
        }
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _placeLoading = false;
        _placeFailed = true;
        _needsPlace = area.isEmpty;
      });
    }
  }

  @override
  void dispose() {
    _descController.dispose();
    _phoneController.dispose();
    _locationController.dispose();
    _pickupController.dispose();
    _shopController.dispose();
    super.dispose();
  }

  void _selectType(String type) {
    setState(() {
      _selectedType = type;
      _typeMissing = false;
    });
  }

  /// A ride or goods: from where to where.
  bool get _isTrip => _selectedType == 'people' || _selectedType == 'goods';

  String get _descriptionLabel => switch (_selectedType) {
    'product' => AppLocalization.get(context, 'order_what_to_bring'),
    'people' => AppLocalization.get(context, 'order_note'),
    'goods' => AppLocalization.get(context, 'order_goods_what'),
    _ => AppLocalization.get(context, 'order_description_label'),
  };

  String get _locationLabel => switch (_selectedType) {
    'product' => AppLocalization.get(context, 'order_to_product'),
    'people' => AppLocalization.get(context, 'order_to_people'),
    'goods' => AppLocalization.get(context, 'order_to_goods'),
    _ => AppLocalization.get(context, 'delivery_location_label'),
  };

  String get _pickupLabel => AppLocalization.get(
    context,
    _selectedType == 'people' ? 'order_from_people' : 'order_from_goods',
  );

  bool get _choiceMissing =>
      (_selectedType == 'people' && _passengers == null) ||
      (_selectedType == 'goods' && _goodsSize == null);

  /// A ride must say public, private or both (the owner, 2026-12-21).
  bool get _vehicleMissing => _selectedType == 'people' && _vehicleKind == null;

  /// What to bring, the goods, or a ride's note (one field, its words per
  /// type).
  Widget _descriptionField(BuildContext context, {required bool required}) {
    final multiLine = _selectedType != 'people';
    return TextFormField(
      key: _descriptionFieldKey,
      controller: _descController,
      minLines: multiLine ? 3 : 1,
      maxLines: 5,
      // Same limit as the server (orders.js).
      maxLength: 2000,
      decoration: InputDecoration(
        alignLabelWithHint: true,
        hintText: AppLocalization.get(context, switch (_selectedType) {
          'people' => 'order_note_hint',
          'goods' => 'order_goods_hint',
          _ => 'order_description_hint',
        }),
        hintMaxLines: 3,
        prefixIcon: multiLine
            ? const Padding(
                padding: EdgeInsetsDirectional.only(bottom: 48),
                child: Icon(Icons.assignment_outlined),
              )
            : const Icon(Icons.edit_note_outlined),
      ),
      validator: required
          ? (v) => v == null || v.trim().isEmpty
                ? AppLocalization.get(context, 'required')
                : null
          : null,
    );
  }

  /// The fields of the chosen type, in the approved order (2026-12-18):
  /// a product asks what and from which shop, then where to; a ride asks
  /// from where, to where and how many; goods from where, to where, what,
  /// how big and whether loading help is wanted.
  List<Widget> _typeFields(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final type = _selectedType;
    Widget choiceError(String key) => Padding(
      padding: const EdgeInsetsDirectional.only(top: AppSpacing.xs),
      child: Text(
        AppLocalization.get(context, key),
        style: theme.textTheme.bodySmall?.copyWith(color: scheme.error),
      ),
    );
    return [
      if (_isTrip) ...[
        _fieldLabel(context, _pickupLabel),
        TextFormField(
          key: _pickupFieldKey,
          controller: _pickupController,
          decoration: InputDecoration(
            hintText: AppLocalization.get(context, 'delivery_location_hint'),
            prefixIcon: const Icon(Icons.trip_origin),
          ),
          maxLines: 2,
          minLines: 1,
          maxLength: 500,
          validator: (v) => v == null || v.trim().isEmpty
              ? AppLocalization.get(context, 'required')
              : null,
        ),
        DropoffPinCard(
          pickup: true,
          value: _pickupPoint,
          onChanged: (point) => setState(() => _pickupPoint = point),
        ),
      ] else ...[
        _fieldLabel(context, _descriptionLabel),
        _descriptionField(context, required: true),
        FrequentItemsSection(token: widget.token, description: _descController),
        _fieldLabel(
          context,
          AppLocalization.get(context, 'order_shop'),
          required: false,
        ),
        TextFormField(
          key: _shopFieldKey,
          controller: _shopController,
          maxLength: 100,
          decoration: InputDecoration(
            hintText: AppLocalization.get(context, 'order_shop_hint'),
            prefixIcon: const Icon(Icons.storefront_outlined),
          ),
        ),
      ],
      if (_needsPlace || _placeLoading) ..._placeFields(context),
      if (_awayGovernorates.isNotEmpty) ..._otherGovernorateFields(context),
      _fieldLabel(context, _locationLabel),
      TextFormField(
        key: _locationFieldKey,
        controller: _locationController,
        decoration: InputDecoration(
          hintText: AppLocalization.get(context, 'delivery_location_hint'),
          // Drivers see it before they price the order.
          helperText: AppLocalization.get(
            context,
            'delivery_location_visibility_note',
          ),
          helperMaxLines: 3,
          prefixIcon: Icon(
            _isTrip ? Icons.flag_outlined : Icons.location_on_outlined,
          ),
        ),
        maxLines: 2,
        minLines: 1,
        maxLength: 500,
        validator: (v) => v == null || v.trim().isEmpty
            ? AppLocalization.get(context, 'required')
            : null,
      ),
      DropoffPinCard(
        value: _dropoff,
        onChanged: (point) => setState(() => _dropoff = point),
      ),
      SavedDropoffPlacesBar(
        userId: widget.user.id,
        value: _dropoff,
        onChoose: (point) => setState(() => _dropoff = point),
      ),
      if (type == 'people') ...[
        KeyedSubtree(
          key: _choiceTitleKey,
          child: _fieldLabel(
            context,
            AppLocalization.get(context, 'order_passengers'),
          ),
        ),
        _ChoiceRow(
          keyPrefix: 'orderPassengers',
          options: const [
            ('1', '1'),
            ('2', '2'),
            ('3', '3'),
            ('4', '\u{2066}4+\u{2069}'),
          ],
          value: _passengers?.toString(),
          onChanged: (value) => setState(() => _passengers = int.parse(value)),
        ),
        if (_triedToSend && _passengers == null)
          choiceError('order_passengers_missing'),
        KeyedSubtree(
          key: _vehicleTitleKey,
          child: _fieldLabel(
            context,
            AppLocalization.get(context, 'order_vehicle_kind'),
          ),
        ),
        _ChoiceRow(
          keyPrefix: 'orderVehicleKind',
          options: [
            ('public', AppLocalization.get(context, 'vehicle_kind_public')),
            ('private', AppLocalization.get(context, 'vehicle_kind_private')),
            ('any', AppLocalization.get(context, 'vehicle_kind_any')),
          ],
          value: _vehicleKind,
          onChanged: (value) => setState(() => _vehicleKind = value),
        ),
        if (_triedToSend && _vehicleKind == null)
          choiceError('order_vehicle_kind_missing'),
        Padding(
          padding: const EdgeInsetsDirectional.only(top: AppSpacing.xs),
          child: Text(
            AppLocalization.get(context, 'order_vehicle_kind_hint'),
            style: theme.textTheme.bodySmall,
          ),
        ),
        _fieldLabel(context, _descriptionLabel, required: false),
        _descriptionField(context, required: false),
      ],
      if (type == 'goods') ...[
        _fieldLabel(context, _descriptionLabel),
        _descriptionField(context, required: true),
        KeyedSubtree(
          key: _choiceTitleKey,
          child: _fieldLabel(
            context,
            AppLocalization.get(context, 'order_goods_size'),
          ),
        ),
        _ChoiceRow(
          keyPrefix: 'orderGoodsSize',
          options: [
            ('small', AppLocalization.get(context, 'goods_size_small')),
            ('medium', AppLocalization.get(context, 'goods_size_medium')),
            ('large', AppLocalization.get(context, 'goods_size_large')),
          ],
          value: _goodsSize,
          onChanged: (value) => setState(() => _goodsSize = value),
        ),
        if (_triedToSend && _goodsSize == null)
          choiceError('order_goods_size_missing'),
        Padding(
          padding: const EdgeInsetsDirectional.only(top: AppSpacing.xs),
          child: Text(
            AppLocalization.get(context, 'goods_size_large_hint'),
            style: theme.textTheme.bodySmall,
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        SwitchListTile(
          key: const Key('orderLoadingHelp'),
          contentPadding: EdgeInsets.zero,
          title: Text(
            AppLocalization.get(context, 'order_loading_help'),
            style: theme.textTheme.titleSmall?.copyWith(
              fontWeight: FontWeight.w800,
            ),
          ),
          value: _loadingHelp,
          onChanged: (value) => setState(() => _loadingHelp = value),
        ),
      ],
      if (type != 'people') ...[
        const SizedBox(height: AppSpacing.sm),
        Text(
          AppLocalization.get(context, 'clearer_description_helper'),
          style: theme.textTheme.bodySmall,
        ),
      ],
    ];
  }

  void _showInfo() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) {
        final theme = Theme.of(sheetContext);
        return SafeArea(
          child: Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              AppSpacing.xl,
              0,
              AppSpacing.xl,
              AppSpacing.xl,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  AppLocalization.get(sheetContext, 'new_order'),
                  style: theme.textTheme.titleLarge,
                ),
                const SizedBox(height: AppSpacing.md),
                for (final key in const [
                  'order_reaches_drivers',
                  'clearer_description_helper',
                  'phone_hint',
                ])
                  Padding(
                    padding: const EdgeInsetsDirectional.only(
                      bottom: AppSpacing.sm,
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(
                          Icons.check_circle_outline,
                          size: AppSizes.iconSm,
                          color: theme.colorScheme.primary,
                        ),
                        const SizedBox(width: AppSpacing.sm),
                        Expanded(
                          child: Text(
                            AppLocalization.get(sheetContext, key),
                            style: theme.textTheme.bodyLarge,
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _fieldLabel(
    BuildContext context,
    String text, {
    bool required = true,
  }) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsetsDirectional.only(
        bottom: AppSpacing.sm,
        top: AppSpacing.lg,
      ),
      child: Text.rich(
        TextSpan(
          text: text,
          children: [
            if (required)
              TextSpan(
                text: ' *',
                style: TextStyle(color: theme.colorScheme.secondary),
              )
            else
              TextSpan(
                text: ' (${AppLocalization.get(context, 'optional')})',
                style: theme.textTheme.bodySmall,
              ),
          ],
        ),
        style: theme.textTheme.titleSmall?.copyWith(
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => LeaveGuard(
    changed: () => _written() != _opened,
    fields: _fields,
    child: _page(context),
  );

  Widget _page(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    return Scaffold(
      // No AppBar: the top inset is handled here, the bottom inset (gesture
      // bar) by the inner SafeArea.
      body: SafeArea(
        bottom: false,
        child: SafeArea(
          top: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: SingleChildScrollView(
                padding: EdgeInsets.symmetric(
                  horizontal: Responsive.paddingHorizontal(context),
                  vertical: Responsive.paddingVertical(context),
                ),
                child: Form(
                  key: _formKey,
                  // After a refused send, each message goes away as soon
                  // as its field is fixed.
                  autovalidateMode: _triedToSend
                      ? AutovalidateMode.always
                      : AutovalidateMode.disabled,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          SwiforaRoundButton(
                            tooltip: MaterialLocalizations.of(
                              context,
                            ).backButtonTooltip,
                            onPressed: () => Navigator.maybePop(context),
                            child: const Icon(Icons.arrow_back_rounded),
                          ),
                          Expanded(
                            child: Semantics(
                              header: true,
                              child: Text(
                                AppLocalization.get(
                                  context,
                                  widget.storePlace == null
                                      ? 'new_order'
                                      : 'store_direct_order_title',
                                ),
                                textAlign: TextAlign.center,
                                style: theme.textTheme.headlineSmall?.copyWith(
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                            ),
                          ),
                          SwiforaRoundButton(
                            tooltip: AppLocalization.get(
                              context,
                              'order_reaches_drivers',
                            ),
                            onPressed: _showInfo,
                            child: Icon(
                              Icons.info_outline_rounded,
                              color: scheme.primary,
                            ),
                          ),
                        ],
                      ),
                      if (widget.draft != null) ...[
                        const SizedBox(height: AppSpacing.md),
                        _DraftNote(
                          text: AppLocalization.get(
                            context,
                            'order_again_note',
                          ),
                        ),
                      ],
                      if (widget.storePlace != null) ...[
                        const SizedBox(height: AppSpacing.md),
                        _DraftNote(
                          noteKey: const Key('storeDirectOrderNote'),
                          icon: Icons.storefront_outlined,
                          text: AppLocalization.get(
                            context,
                            'store_direct_order_note',
                          ).replaceAll('{name}', widget.storePlace!.name),
                        ),
                      ],
                      const SizedBox(height: AppSpacing.xl),
                      Text(
                        AppLocalization.get(context, 'what_to_deliver'),
                        key: _typeTitleKey,
                        style: theme.textTheme.titleLarge?.copyWith(
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: _OptionCard(
                              icon: Icons.inventory_2_outlined,
                              label: AppLocalization.get(context, 'product'),
                              isSelected: _selectedType == 'product',
                              onTap: () => _selectType('product'),
                            ),
                          ),
                          const SizedBox(width: AppSpacing.sm),
                          Expanded(
                            child: _OptionCard(
                              icon: Icons.people_outline,
                              label: AppLocalization.get(context, 'people'),
                              isSelected: _selectedType == 'people',
                              onTap: () => _selectType('people'),
                            ),
                          ),
                          const SizedBox(width: AppSpacing.sm),
                          Expanded(
                            child: _OptionCard(
                              icon: Icons.local_shipping_outlined,
                              label: AppLocalization.get(context, 'goods'),
                              isSelected: _selectedType == 'goods',
                              onTap: () => _selectType('goods'),
                            ),
                          ),
                        ],
                      ),
                      if (_typeMissing)
                        Padding(
                          padding: const EdgeInsetsDirectional.only(
                            top: AppSpacing.sm,
                          ),
                          child: Text(
                            AppLocalization.get(context, 'what_to_deliver'),
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: scheme.error,
                            ),
                          ),
                        ),
                      ..._typeFields(context),
                      _fieldLabel(
                        context,
                        AppLocalization.get(context, 'contact_phone_label'),
                      ),
                      TextFormField(
                        key: _phoneFieldKey,
                        controller: _phoneController,
                        decoration: InputDecoration(
                          hintText: '05x xxx xxxx',
                          helperText: AppLocalization.get(
                            context,
                            'phone_hint',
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
                        validator: (v) {
                          if (v == null || v.trim().isEmpty) {
                            return AppLocalization.get(context, 'required');
                          }
                          return Validators.isValidPhone(v)
                              ? null
                              : AppLocalization.get(
                                  context,
                                  'phone_invalid_hint',
                                );
                        },
                      ),
                      const SizedBox(height: AppSpacing.xl),
                      BlocConsumer<OrderBloc, OrderState>(
                        listener: (context, state) {
                          if (state is OrderSuccess) {
                            final sent = _sentPlace;
                            if (sent != null) {
                              unawaited(
                                SavedDropoffPlaces.remember(
                                  widget.user.id,
                                  sent.point,
                                  label: sent.label,
                                ),
                              );
                            }
                            AppFeedback.success(
                              context,
                              AppLocalization.get(context, 'order_sent'),
                            );
                            Navigator.pop(context);
                          }
                          if (state is OrderError) {
                            AppFeedback.error(context, state.message);
                          }
                          // An insurance debt: no order without agreeing
                          // to pay a part of it with this one.
                          if (state is OrderInsuranceDebt) {
                            _payDebtAndSend(state);
                          }
                        },
                        builder: (context, state) {
                          final isLoading = state is OrderLoading;
                          return ElevatedButton(
                            key: const Key('submitOrderButton'),
                            onPressed: isLoading ? null : _submit,
                            child: isLoading
                                ? const AppButtonLoadingIndicator()
                                : Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Flexible(
                                        child: Text(
                                          AppLocalization.get(
                                            context,
                                            'submit_order',
                                          ),
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ),
                                      const SizedBox(width: AppSpacing.sm),
                                      const Icon(
                                        Icons.send_rounded,
                                        size: AppSizes.iconMd,
                                      ),
                                    ],
                                  ),
                          );
                        },
                      ),
                      const SizedBox(height: AppSpacing.sm),
                      Text(
                        AppLocalization.get(context, 'order_reaches_drivers'),
                        textAlign: TextAlign.center,
                        style: theme.textTheme.bodySmall,
                      ),
                      const SizedBox(height: AppSpacing.lg),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// Governorate and city/village, for a customer with no place yet.
  List<Widget> _placeFields(BuildContext context) {
    final theme = Theme.of(context);
    final isAr = AppLocalization.isArabic(context);
    final required = AppLocalization.get(context, 'required');
    final governorate = _currentGovernorate;
    return [
      _fieldLabel(context, AppLocalization.get(context, 'order_place_label')),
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
            key: const Key('orderPlaceRetry'),
            onPressed: _loadPlaces,
            icon: const Icon(Icons.refresh),
            label: Text(AppLocalization.get(context, 'profile_areas_failed')),
          ),
        )
      else ...[
        DropdownButtonFormField<String>(
          key: const Key('orderGovernorateField'),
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

  Future<void> _payDebtAndSend(OrderInsuranceDebt state) async {
    final bloc = context.read<OrderBloc>();
    final payment = await showInsuranceDebtDialog(context, state.debt.wallet);
    if (payment == null || !mounted) return;
    bloc.add(state.event.withDebtPayment(payment));
  }

  Future<void> _submit() async {
    // Still finding out whether a place is needed.
    if (_placeLoading) return;
    if (_needsPlace && _governorates.isEmpty) {
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'profile_areas_failed'),
      );
      return;
    }
    final typeChosen = _selectedType != null;
    final invalid = _formKey.currentState!.validateGranularly();
    final choiceMissing = _choiceMissing;
    final vehicleMissing = _vehicleMissing;
    if (!typeChosen || invalid.isNotEmpty || choiceMissing || vehicleMissing) {
      setState(() {
        _typeMissing = !typeChosen;
        _triedToSend = true;
      });
      // Says which fields are missing or wrong.
      showMissingFields(
        context,
        invalid,
        items: [
          if (!typeChosen)
            MissingItem(
              AppLocalization.get(context, 'missing_order_type'),
              at: _typeTitleKey.currentContext,
            ),
          if (choiceMissing)
            MissingItem(
              AppLocalization.get(
                context,
                _selectedType == 'people'
                    ? 'order_passengers'
                    : 'order_goods_size',
              ),
              at: _choiceTitleKey.currentContext,
            ),
          if (vehicleMissing)
            MissingItem(
              AppLocalization.get(context, 'order_vehicle_kind'),
              at: _vehicleTitleKey.currentContext,
            ),
        ],
        names: {
          _descriptionFieldKey: _descriptionLabel,
          _pickupFieldKey: _pickupLabel,
          _locationFieldKey: _locationLabel,
          _phoneFieldKey: AppLocalization.get(context, 'contact_phone_label'),
        },
      );
      return;
    }

    final type = _selectedType!;
    final trip = _isTrip;
    final form = OrderForm(
      type: type,
      details: _descController.text.trim(),
      location: _locationController.text.trim(),
      pickup: trip ? _pickupController.text.trim() : '',
      pickupPoint: trip ? DropoffPinCard.toJson(_pickupPoint) : null,
      passengers: type == 'people' ? _passengers : null,
      vehicleKind: type == 'people' ? _vehicleKind : null,
      goodsSize: type == 'goods' ? _goodsSize : null,
      loadingHelp: type == 'goods' && _loadingHelp,
      shopName: type == 'product' ? _shopController.text.trim() : '',
    );
    // Written out too, for drivers on older apps.
    final description = form.description;
    final phone = Validators.normalizePhone(_phoneController.text);
    final area = _needsPlace ? _area : ApiConfig.detectedArea;
    final governorate = _needsPlace ? _governorate : null;
    final location = _locationController.text.trim();
    final pickupGovernorate = _fromOtherGovernorate ? _pickupGovernorate : null;
    final dropoff = DropoffPinCard.toJson(_dropoff);
    final point = _dropoff;
    _sentPlace = point == null ? null : (point: point, label: location);
    context.read<OrderBloc>().add(
      CreateOrderEvent(
        token: widget.token,
        type: type,
        description: description,
        phone: phone,
        area: area,
        governorate: governorate,
        location: location,
        pickupGovernorate: pickupGovernorate,
        dropoff: dropoff,
        form: form.fields,
        requestId: _requestId.forContent(
          [
            type,
            description,
            phone,
            area,
            governorate,
            location,
            pickupGovernorate,
            dropoff == null ? null : '${dropoff['lat']},${dropoff['lng']}',
            form.fields.toString(),
          ].map((value) => value ?? '').join('\u0001'),
        ),
      ),
    );
  }
}

/// "Started from an earlier order: check the details, then send."
class _DraftNote extends StatelessWidget {
  final String text;
  final IconData icon;
  final Key noteKey;

  const _DraftNote({
    required this.text,
    this.icon = Icons.replay_rounded,
    this.noteKey = const Key('orderAgainNote'),
  });

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.info);
    return Container(
      key: noteKey,
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background,
        border: Border.all(color: tone.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Row(
        children: [
          Icon(icon, color: tone.foreground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(text, style: TextStyle(color: tone.foreground)),
          ),
        ],
      ),
    );
  }
}

/// One order type: icon, text and a check when selected (not colour only).
/// One answer of a few side by side (how many ride, the goods' size).
class _ChoiceRow extends StatelessWidget {
  final String keyPrefix;
  final List<(String, String)> options;
  final String? value;
  final ValueChanged<String> onChanged;

  const _ChoiceRow({
    required this.keyPrefix,
    required this.options,
    required this.value,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Row(
      children: [
        for (final (index, (key, label)) in options.indexed) ...[
          if (index > 0) const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Semantics(
              selected: key == value,
              child: key == value
                  ? FilledButton(
                      key: Key('$keyPrefix:$key'),
                      onPressed: () => onChanged(key),
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(0, 48),
                        padding: EdgeInsets.zero,
                      ),
                      child: Text(label),
                    )
                  : OutlinedButton(
                      key: Key('$keyPrefix:$key'),
                      onPressed: () => onChanged(key),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 48),
                        padding: EdgeInsets.zero,
                        foregroundColor: scheme.onSurface,
                      ),
                      child: Text(label),
                    ),
            ),
          ),
        ],
      ],
    );
  }
}

class _OptionCard extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool isSelected;
  final VoidCallback onTap;

  const _OptionCard({
    required this.icon,
    required this.label,
    required this.isSelected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final foreground = isSelected ? scheme.primary : scheme.onSurface;

    return Semantics(
      button: true,
      selected: isSelected,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        decoration: BoxDecoration(
          color: isSelected
              ? scheme.primaryContainer.withValues(alpha: 0.7)
              : scheme.surfaceContainerLow,
          borderRadius: BorderRadius.circular(AppRadius.xl),
          border: Border.all(
            color: isSelected ? scheme.primary : scheme.outlineVariant,
            width: isSelected ? 2 : 1,
          ),
          boxShadow: isSelected
              ? [
                  BoxShadow(
                    color: scheme.primary.withValues(alpha: 0.18),
                    blurRadius: 14,
                    offset: const Offset(0, 4),
                  ),
                ]
              : null,
        ),
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(AppRadius.xl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 112),
              child: Stack(
                children: [
                  if (isSelected)
                    PositionedDirectional(
                      top: AppSpacing.sm,
                      end: AppSpacing.sm,
                      child: Icon(
                        Icons.check_circle,
                        size: AppSizes.iconSm,
                        color: scheme.primary,
                      ),
                    ),
                  Padding(
                    padding: const EdgeInsetsDirectional.symmetric(
                      vertical: AppSpacing.lg,
                      horizontal: AppSpacing.sm,
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(icon, color: foreground, size: 30),
                        const SizedBox(height: AppSpacing.sm),
                        Text(
                          label,
                          textAlign: TextAlign.center,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.labelLarge?.copyWith(
                            color: foreground,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ],
                    ),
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

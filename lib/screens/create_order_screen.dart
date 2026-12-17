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

  const OrderDraft({
    required this.type,
    required this.description,
    this.location = '',
    this.phone = '',
  });

  /// From an order as the server lists it.
  factory OrderDraft.fromOrder(Map<String, dynamic> order) => OrderDraft(
    type: order['type']?.toString() ?? '',
    description: order['description']?.toString() ?? '',
    location: order['location']?.toString() ?? '',
    phone: order['phone']?.toString() ?? '',
  );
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
    }
    final store = widget.storePlace;
    if (store != null && draft == null) {
      _locationController.text = store.address;
      _dropoff = store.point;
      if (store.phone.trim().isNotEmpty) _phoneController.text = store.phone;
    }
    // A store's order goes out from the store's place: nothing to ask.
    if (store == null && widget.user.governorate.trim().isEmpty) _loadPlaces();
  }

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
    super.dispose();
  }

  void _selectType(String type) {
    setState(() {
      _selectedType = type;
      _typeMissing = false;
    });
  }

  String get _descriptionLabel => switch (_selectedType) {
    'product' => AppLocalization.get(context, 'product_label'),
    'people' => AppLocalization.get(context, 'people_label'),
    'goods' => AppLocalization.get(context, 'goods_label'),
    _ => AppLocalization.get(context, 'order_description_label'),
  };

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

  Widget _fieldLabel(BuildContext context, String text) {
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
            TextSpan(
              text: ' *',
              style: TextStyle(color: theme.colorScheme.secondary),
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
  Widget build(BuildContext context) {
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
                      _fieldLabel(context, _descriptionLabel),
                      TextFormField(
                        key: _descriptionFieldKey,
                        controller: _descController,
                        minLines: 3,
                        maxLines: 5,
                        // Same limit as the server (orders.js).
                        maxLength: 2000,
                        decoration: InputDecoration(
                          alignLabelWithHint: true,
                          hintText: AppLocalization.get(
                            context,
                            'order_description_hint',
                          ),
                          hintMaxLines: 3,
                          prefixIcon: const Padding(
                            padding: EdgeInsetsDirectional.only(bottom: 48),
                            child: Icon(Icons.assignment_outlined),
                          ),
                        ),
                        validator: (v) => v == null || v.trim().isEmpty
                            ? AppLocalization.get(context, 'required')
                            : null,
                      ),
                      FrequentItemsSection(
                        token: widget.token,
                        description: _descController,
                      ),
                      if (_needsPlace || _placeLoading)
                        ..._placeFields(context),
                      if (_awayGovernorates.isNotEmpty)
                        ..._otherGovernorateFields(context),
                      _fieldLabel(
                        context,
                        AppLocalization.get(context, 'delivery_location_label'),
                      ),
                      TextFormField(
                        key: _locationFieldKey,
                        controller: _locationController,
                        decoration: InputDecoration(
                          hintText: AppLocalization.get(
                            context,
                            'delivery_location_hint',
                          ),
                          // Drivers see it before they price the order.
                          helperText: AppLocalization.get(
                            context,
                            'delivery_location_visibility_note',
                          ),
                          helperMaxLines: 3,
                          prefixIcon: const Icon(Icons.location_on_outlined),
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
                      const SizedBox(height: AppSpacing.sm),
                      Text(
                        AppLocalization.get(
                          context,
                          'clearer_description_helper',
                        ),
                        style: theme.textTheme.bodySmall,
                      ),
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
    if (!typeChosen || invalid.isNotEmpty) {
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
        ],
        names: {
          _descriptionFieldKey: _descriptionLabel,
          _locationFieldKey: AppLocalization.get(
            context,
            'delivery_location_label',
          ),
          _phoneFieldKey: AppLocalization.get(context, 'contact_phone_label'),
        },
      );
      return;
    }

    final type = _selectedType!;
    final description = _descController.text.trim();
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

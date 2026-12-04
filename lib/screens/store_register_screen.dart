import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:latlong2/latlong.dart';

import '../services/legal_defaults.dart';
import '../services/legal_service.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../services/validators.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/legal_consent_dialog.dart';
import 'store_location_picker_screen.dart';

/// The store's logo: its bytes and file name.
typedef PickedStoreLogo = ({Uint8List bytes, String name});

/// What the sign-up screen returns once the request is sent: the email (to
/// sign in with after approval) and the server's "under review" message.
typedef StoreSignUpResult = ({String email, String message});

Future<PickedStoreLogo?> _pickLogoFromGallery() async {
  // Scaled on the phone: a logo does not need the camera's full size, and
  // stays well under the server's 3 MB limit.
  final file = await ImagePicker().pickImage(
    source: ImageSource.gallery,
    maxWidth: 1024,
    maxHeight: 1024,
    imageQuality: 85,
  );
  if (file == null) return null;
  return (bytes: await file.readAsBytes(), name: file.name);
}

Future<LatLng?> _pickLocationOnMap(BuildContext context, LatLng? current) {
  return Navigator.of(context).push<LatLng>(
    MaterialPageRoute(
      builder: (_) => StoreLocationPickerScreen(initial: current),
    ),
  );
}

/// Terms of use, then the privacy policy, as for a customer's or a
/// driver's account.
Future<bool> _agreeToLegalDocuments(BuildContext context) async {
  final terms = await showLegalConsentDialog(
    context,
    title: AppLocalization.get(context, 'legal_terms_title'),
    documentKey: LegalService.terms,
    fallbackText: LegalDefaults.terms,
  );
  if (!terms || !context.mounted) return false;
  return showLegalConsentDialog(
    context,
    title: AppLocalization.get(context, 'legal_privacy_title'),
    documentKey: LegalService.privacy,
    fallbackText: LegalDefaults.privacy,
  );
}

/// A store's sign-up: the store (logo, name, section, description, phone,
/// governorate and area, place on the map) and its owner's account (name,
/// email, password). The request is reviewed in the dashboard, as a
/// driver's is.
class StoreRegisterScreen extends StatefulWidget {
  final StoreService? service;

  /// Replaced in tests.
  final Future<PickedStoreLogo?> Function()? pickLogo;
  final Future<LatLng?> Function(BuildContext context, LatLng? current)?
  pickLocation;
  final Future<bool> Function(BuildContext context)? agreeToLegalDocuments;
  final Future<List<GovernorateOption>> Function()? loadGovernorates;

  const StoreRegisterScreen({
    super.key,
    this.service,
    this.pickLogo,
    this.pickLocation,
    this.agreeToLegalDocuments,
    this.loadGovernorates,
  });

  @override
  State<StoreRegisterScreen> createState() => _StoreRegisterScreenState();
}

class _StoreRegisterScreenState extends State<StoreRegisterScreen> {
  final _formKey = GlobalKey<FormState>();
  final _storeNameController = TextEditingController();
  final _descriptionController = TextEditingController();
  final _phoneController = TextEditingController();
  final _ownerNameController = TextEditingController();
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _confirmPasswordController = TextEditingController();
  final _areaFieldKey = GlobalKey<FormFieldState<String>>();

  late final StoreService _service = widget.service ?? StoreService();

  List<StoreSection> _sections = const [];
  List<GovernorateOption> _governorates = const [];
  bool _loading = true;
  bool _loadFailed = false;
  bool _sending = false;
  bool _obscurePassword = true;

  String? _sectionId;
  String? _governorateName;
  String? _area;
  PickedStoreLogo? _logo;
  LatLng? _location;
  // Shown under the logo and the map button once the form was sent.
  bool _triedToSend = false;

  GovernorateOption? get _governorate {
    for (final governorate in _governorates) {
      if (governorate.name == _governorateName) return governorate;
    }
    return null;
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _storeNameController.dispose();
    _descriptionController.dispose();
    _phoneController.dispose();
    _ownerNameController.dispose();
    _emailController.dispose();
    _passwordController.dispose();
    _confirmPasswordController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadFailed = false;
    });
    try {
      final results = await Future.wait<Object>([
        _service.sections(),
        (widget.loadGovernorates ?? LocationCatalog.load)(),
      ]);
      if (!mounted) return;
      setState(() {
        _sections = results[0] as List<StoreSection>;
        _governorates = results[1] as List<GovernorateOption>;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _loadFailed = true;
      });
    }
  }

  Future<void> _chooseLogo() async {
    try {
      final logo = await (widget.pickLogo ?? _pickLogoFromGallery)();
      if (logo == null || !mounted) return;
      if (logo.bytes.length > 3 * 1024 * 1024) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'store_logo_too_large'),
        );
        return;
      }
      setState(() => _logo = logo);
    } catch (_) {
      if (mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'store_logo_failed'),
        );
      }
    }
  }

  Future<void> _chooseLocation() async {
    final point = await (widget.pickLocation ?? _pickLocationOnMap)(
      context,
      _location,
    );
    if (point != null && mounted) setState(() => _location = point);
  }

  Future<void> _send() async {
    setState(() => _triedToSend = true);
    final formValid = _formKey.currentState!.validate();
    if (!formValid || _logo == null || _location == null) {
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'store_form_incomplete'),
      );
      return;
    }
    final agreed =
        await (widget.agreeToLegalDocuments ?? _agreeToLegalDocuments)(context);
    if (!agreed || !mounted) return;

    setState(() => _sending = true);
    final email = _emailController.text.trim();
    try {
      final message = await _service.register(
        StoreRegistration(
          ownerName: _ownerNameController.text.trim(),
          email: email,
          password: _passwordController.text,
          storeName: _storeNameController.text.trim(),
          sectionId: _sectionId!,
          logoBytes: _logo!.bytes,
          logoName: _logo!.name,
          description: _descriptionController.text.trim(),
          phone: Validators.normalizePhone(_phoneController.text),
          governorate: _governorate?.areaValue ?? '',
          area: _area ?? '',
          lat: _location!.latitude,
          lng: _location!.longitude,
        ),
      );
      if (!mounted) return;
      Navigator.pop<StoreSignUpResult>(context, (
        email: email,
        message: message.isNotEmpty
            ? message
            : AppLocalization.get(context, 'store_request_sent'),
      ));
    } on StoreRequestException catch (e) {
      if (mounted) AppFeedback.error(context, e.message);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  InputDecoration _decoration(String labelKey, IconData icon) =>
      InputDecoration(
        labelText: AppLocalization.get(context, labelKey),
        prefixIcon: Icon(icon),
        errorMaxLines: 3,
      );

  String? _required(String? value) => value == null || value.trim().isEmpty
      ? AppLocalization.get(context, 'required')
      : null;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_register_title')),
      ),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) {
    if (_loading) return const AppLoadingState();
    if (_loadFailed) {
      return AppErrorState(
        message: AppLocalization.get(context, 'store_register_load_failed'),
        onRetry: _load,
      );
    }
    if (_sections.isEmpty) {
      return AppEmptyState(
        icon: Icons.storefront_outlined,
        title: AppLocalization.get(context, 'store_register_unavailable'),
      );
    }
    final isAr = AppLocalization.isArabic(context);
    final theme = Theme.of(context);
    return Form(
      key: _formKey,
      child: ListView(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        children: [
          Text(
            AppLocalization.get(context, 'store_register_intro'),
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: AppSpacing.lg),
          _sectionTitle(context, 'store_details'),
          _logoPicker(context),
          const SizedBox(height: AppSpacing.md),
          TextFormField(
            key: const Key('storeNameField'),
            controller: _storeNameController,
            maxLength: StoreService.maxStoreNameLength,
            textInputAction: TextInputAction.next,
            decoration: _decoration('store_name', Icons.storefront_outlined),
            validator: (value) {
              final text = value?.trim() ?? '';
              if (text.isEmpty) return AppLocalization.get(context, 'required');
              return text.length < 2
                  ? AppLocalization.get(context, 'store_name_short')
                  : null;
            },
          ),
          const SizedBox(height: AppSpacing.sm),
          DropdownButtonFormField<String>(
            key: const Key('storeSectionField'),
            initialValue: _sectionId,
            isExpanded: true,
            decoration: _decoration('store_section', Icons.category_outlined),
            items: _sections
                .map(
                  (section) => DropdownMenuItem(
                    value: section.id,
                    child: Text(section.name),
                  ),
                )
                .toList(),
            onChanged: (value) => setState(() => _sectionId = value),
            validator: (value) =>
                value == null ? AppLocalization.get(context, 'required') : null,
          ),
          const SizedBox(height: AppSpacing.md),
          TextFormField(
            key: const Key('storeDescriptionField'),
            controller: _descriptionController,
            maxLength: StoreService.maxDescriptionLength,
            minLines: 2,
            maxLines: 4,
            decoration: _decoration('store_description', Icons.notes_outlined)
                .copyWith(
                  hintText: AppLocalization.get(
                    context,
                    'store_description_hint',
                  ),
                ),
          ),
          const SizedBox(height: AppSpacing.sm),
          TextFormField(
            key: const Key('storePhoneField'),
            controller: _phoneController,
            keyboardType: TextInputType.phone,
            textDirection: TextDirection.ltr,
            textInputAction: TextInputAction.next,
            decoration: _decoration(
              'store_phone',
              Icons.phone_outlined,
            ).copyWith(hintText: '05XXXXXXXX'),
            validator: (value) {
              if (value == null || value.trim().isEmpty) {
                return AppLocalization.get(context, 'required');
              }
              return Validators.isValidPhone(value)
                  ? null
                  : AppLocalization.get(context, 'phone_invalid_hint');
            },
          ),
          const SizedBox(height: AppSpacing.lg),
          _sectionTitle(context, 'store_place'),
          DropdownButtonFormField<String>(
            key: const Key('storeGovernorateField'),
            initialValue: _governorateName,
            isExpanded: true,
            decoration: _decoration('governorate', Icons.map_outlined),
            items: _governorates
                .map(
                  (governorate) => DropdownMenuItem(
                    value: governorate.name,
                    child: Text(
                      isAr ? governorate.nativeName : governorate.displayName,
                    ),
                  ),
                )
                .toList(),
            onChanged: (value) {
              // The area belongs to the previous governorate.
              _areaFieldKey.currentState?.didChange(null);
              setState(() {
                _governorateName = value;
                _area = null;
              });
            },
            validator: (value) =>
                value == null ? AppLocalization.get(context, 'required') : null,
          ),
          const SizedBox(height: AppSpacing.md),
          DropdownButtonFormField<String>(
            key: _areaFieldKey,
            initialValue: _area,
            isExpanded: true,
            decoration: _decoration(
              'city_village',
              Icons.location_city_outlined,
            ),
            items: _areaItems(isAr),
            onChanged: _governorate == null
                ? null
                : (value) => setState(() => _area = value),
            validator: (value) =>
                value == null ? AppLocalization.get(context, 'required') : null,
          ),
          const SizedBox(height: AppSpacing.md),
          _locationButton(context),
          const SizedBox(height: AppSpacing.lg),
          _sectionTitle(context, 'store_owner_account'),
          TextFormField(
            key: const Key('storeOwnerNameField'),
            controller: _ownerNameController,
            maxLength: Validators.maxNameLength,
            textInputAction: TextInputAction.next,
            autofillHints: const [AutofillHints.name],
            decoration: _decoration('store_owner_name', Icons.person_outline),
            validator: (value) {
              final error = _required(value);
              if (error != null) return error;
              return Validators.isValidName(value!)
                  ? null
                  : AppLocalization.get(context, 'name_invalid');
            },
          ),
          const SizedBox(height: AppSpacing.sm),
          TextFormField(
            key: const Key('storeEmailField'),
            controller: _emailController,
            keyboardType: TextInputType.emailAddress,
            textDirection: TextDirection.ltr,
            textInputAction: TextInputAction.next,
            autofillHints: const [AutofillHints.email],
            decoration: _decoration('email', Icons.email_outlined),
            validator: (value) {
              final error = _required(value);
              if (error != null) return error;
              if (!Validators.isCompleteEmail(value!)) {
                return AppLocalization.get(context, 'email_incomplete');
              }
              final suggestion = Validators.suggestedEmail(value);
              return suggestion == null
                  ? null
                  : AppLocalization.get(
                      context,
                      'email_typo',
                    ).replaceFirst('%s', suggestion);
            },
          ),
          const SizedBox(height: AppSpacing.md),
          TextFormField(
            key: const Key('storePasswordField'),
            controller: _passwordController,
            obscureText: _obscurePassword,
            textInputAction: TextInputAction.next,
            autofillHints: const [AutofillHints.newPassword],
            decoration: _decoration('password', Icons.lock_outline).copyWith(
              suffixIcon: IconButton(
                tooltip: AppLocalization.get(
                  context,
                  _obscurePassword ? 'show_password' : 'hide_password',
                ),
                icon: Icon(
                  _obscurePassword
                      ? Icons.visibility_outlined
                      : Icons.visibility_off_outlined,
                ),
                onPressed: () =>
                    setState(() => _obscurePassword = !_obscurePassword),
              ),
            ),
            validator: (value) =>
                _required(value) ?? Validators.password(value),
          ),
          const SizedBox(height: AppSpacing.md),
          TextFormField(
            key: const Key('storeConfirmPasswordField'),
            controller: _confirmPasswordController,
            obscureText: true,
            textInputAction: TextInputAction.done,
            autofillHints: const [AutofillHints.newPassword],
            decoration: _decoration('confirm_password', Icons.lock_outline),
            validator: (value) {
              final error = _required(value);
              if (error != null) return error;
              return value != _passwordController.text
                  ? AppLocalization.get(context, 'password_mismatch')
                  : null;
            },
          ),
          const SizedBox(height: AppSpacing.xl),
          ElevatedButton(
            key: const Key('storeRegisterSubmit'),
            onPressed: _sending ? null : _send,
            child: _sending
                ? const AppButtonLoadingIndicator()
                : Text(AppLocalization.get(context, 'store_register_submit')),
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(
            AppLocalization.get(context, 'store_register_review_note'),
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }

  List<DropdownMenuItem<String>> _areaItems(bool isAr) {
    final governorate = _governorate;
    if (governorate == null) return const [];
    return [
      DropdownMenuItem(
        value: governorate.areaValue,
        child: Text(
          isAr
              ? 'من ${governorate.nativeName} نفسها'
              : 'From ${governorate.displayName} itself',
        ),
      ),
      ...governorate
          .citiesSortedFor(arabic: isAr)
          .map(
            (city) => DropdownMenuItem(
              value: city,
              child: Text(governorate.cityLabel(city, arabic: isAr)),
            ),
          ),
    ];
  }

  Widget _sectionTitle(BuildContext context, String key) => Padding(
    padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.md),
    child: Text(
      AppLocalization.get(context, key),
      style: Theme.of(
        context,
      ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
    ),
  );

  Widget _logoPicker(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final logo = _logo;
    final missing = _triedToSend && logo == null;
    return Column(
      children: [
        Semantics(
          button: true,
          label: AppLocalization.get(context, 'store_logo'),
          child: InkWell(
            key: const Key('storeLogoPicker'),
            onTap: _chooseLogo,
            customBorder: const CircleBorder(),
            child: CircleAvatar(
              radius: 48,
              backgroundColor: scheme.surfaceContainerHigh,
              backgroundImage: logo == null ? null : MemoryImage(logo.bytes),
              child: logo == null
                  ? Icon(
                      Icons.add_a_photo_outlined,
                      size: 32,
                      color: missing ? scheme.error : scheme.primary,
                    )
                  : null,
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.xs),
        TextButton(
          onPressed: _chooseLogo,
          child: Text(
            AppLocalization.get(
              context,
              logo == null ? 'store_logo_add' : 'store_logo_change',
            ),
          ),
        ),
        if (missing)
          Text(
            AppLocalization.get(context, 'store_logo_required'),
            style: TextStyle(color: scheme.error),
          ),
      ],
    );
  }

  Widget _locationButton(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final location = _location;
    final missing = _triedToSend && location == null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        OutlinedButton.icon(
          key: const Key('storeLocationButton'),
          onPressed: _chooseLocation,
          style: OutlinedButton.styleFrom(
            minimumSize: const Size.fromHeight(52),
            side: BorderSide(
              color: missing ? scheme.error : scheme.outlineVariant,
            ),
          ),
          icon: Icon(
            location == null ? Icons.add_location_alt_outlined : Icons.place,
            color: location == null ? null : scheme.primary,
          ),
          label: Text(
            AppLocalization.get(
              context,
              location == null ? 'store_location_choose' : 'store_location_set',
            ),
          ),
        ),
        if (missing)
          Padding(
            padding: const EdgeInsetsDirectional.only(top: AppSpacing.xs),
            child: Text(
              AppLocalization.get(context, 'store_location_required'),
              style: TextStyle(color: scheme.error),
            ),
          ),
      ],
    );
  }
}

import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';

import '../services/legal_defaults.dart';
import '../services/legal_service.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/rep_code.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../services/validators.dart';
import '../widgets/brand/signup_steps.dart';
import '../widgets/commission_plan_picker.dart';
import '../widgets/rep_code_field.dart';
import '../widgets/store_section_picker.dart';
import '../widgets/store_section_visual.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/legal_consent_dialog.dart';
import '../widgets/missing_fields.dart';
import 'store_location_picker_screen.dart';
import '../widgets/ui/area_picker_field.dart';

/// What the sign-up screen returns once the request is sent: the email (to
/// sign in with after approval) and the server's "under review" message.
/// [password] lets the sign-in screen ask for a new confirmation email;
/// [confirmEmail] says one was sent.
typedef StoreSignUpResult = ({
  String email,
  String phone,
  String password,
  String message,
  bool confirmEmail,
});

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

/// A store's sign-up: the store (name, section, description, phone,
/// governorate and area, place on the map) and its owner's account (name,
/// email, password). The request is reviewed in the dashboard, as a
/// driver's is.
class StoreRegisterScreen extends StatefulWidget {
  final StoreService? service;

  /// Replaced in tests.
  final Future<LatLng?> Function(BuildContext context, LatLng? current)?
  pickLocation;
  final Future<bool> Function(BuildContext context)? agreeToLegalDocuments;
  final Future<List<GovernorateOption>> Function()? loadGovernorates;

  const StoreRegisterScreen({
    super.key,
    this.service,
    this.pickLocation,
    this.agreeToLegalDocuments,
    this.loadGovernorates,
  });

  @override
  State<StoreRegisterScreen> createState() => _StoreRegisterScreenState();
}

class _StoreRegisterScreenState extends State<StoreRegisterScreen> {
  final _formKey = GlobalKey<FormState>();
  // Where the map button is, for what is missing (missing_fields.dart).
  final _locationKey = GlobalKey();
  final _storeNameController = TextEditingController();
  final _descriptionController = TextEditingController();
  final _phoneController = TextEditingController();
  final _ownerNameController = TextEditingController();
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _confirmPasswordController = TextEditingController();
  final _sectionNoteController = TextEditingController();
  final _areaFieldKey = GlobalKey<FormFieldState<String>>();

  /// The code of the rep who brought the store, if any.
  final RepCodeDraft _repCode = RepCodeDraft();
  final _repCodeKey = GlobalKey();

  late final StoreService _service = widget.service ?? StoreService();

  List<StoreSection> _sections = const [];
  List<GovernorateOption> _governorates = const [];
  bool _loading = true;
  bool _loadFailed = false;
  bool _sending = false;
  bool _obscurePassword = true;

  String? _sectionId;

  /// The commission plan picked (per_order or subscription).
  String? _commissionPlan;
  String? _governorateName;
  String? _area;
  LatLng? _location;
  // Shown under the map button once its step was checked.
  bool _triedToSend = false;

  /// The sign-up goes in steps, as a customer's and a driver's (owner's
  /// pick «ب», 2026-12-22): the store, its place, the owner's account, the
  /// plan.
  static const _steps = ['details', 'place', 'owner', 'plan'];
  int _step = 0;
  String get _stepName => _steps[_step];
  bool get _onLastStep => _step == _steps.length - 1;

  /// A new step starts at the top of the page.
  final _scroll = ScrollController();

  void _scrollToTop() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _scroll.hasClients) _scroll.jumpTo(0);
    });
  }

  /// What this step misses, said at once; true when it is complete.
  bool _checkStep() {
    if (_stepName == 'place') setState(() => _triedToSend = true);
    final incomplete = showMissingFields(
      context,
      _formKey.currentState!.validateGranularly(),
      names: RepCodeField.names(context),
      items: [
        if (_stepName == 'place' && _location == null)
          MissingItem(
            AppLocalization.get(context, 'store_location_required'),
            at: _locationKey.currentContext,
          ),
      ],
    );
    return !incomplete;
  }

  void _nextStep() {
    if (!_checkStep()) return;
    FocusScope.of(context).unfocus();
    setState(() => _step += 1);
    _scrollToTop();
  }

  void _previousStep() {
    FocusScope.of(context).unfocus();
    setState(() => _step -= 1);
    _scrollToTop();
  }

  /// The code is wrong and the store is past its step: back to it.
  void _backToRepCode(String message) {
    setState(() => _step = _steps.indexOf('place'));
    AppFeedback.error(context, message);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final at = _repCodeKey.currentContext;
      if (at != null) Scrollable.ensureVisible(at, alignment: 0.5);
    });
  }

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
    _sectionNoteController.dispose();
    _repCode.dispose();
    _scroll.dispose();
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

  Future<void> _chooseLocation() async {
    final point = await (widget.pickLocation ?? _pickLocationOnMap)(
      context,
      _location,
    );
    if (point != null && mounted) setState(() => _location = point);
  }

  Future<void> _send() async {
    // Says which fields are missing or wrong (widgets/missing_fields.dart).
    if (!_checkStep()) return;
    // Its answer came after the store had gone on.
    if (_repCode.holdsUp) {
      _backToRepCode(RepCodeField.problem(context, _repCode)!);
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
          sectionId: _sectionId ?? '',
          sectionNote: _sectionId == null
              ? _sectionNoteController.text.trim()
              : '',
          description: _descriptionController.text.trim(),
          phone: Validators.normalizePhone(_phoneController.text),
          governorate: _governorate?.areaValue ?? '',
          area: _area ?? '',
          lat: _location!.latitude,
          lng: _location!.longitude,
          commissionPlan: _commissionPlan ?? '',
          repCode: _repCode.toSend,
        ),
      );
      if (!mounted) return;
      Navigator.pop<StoreSignUpResult>(context, (
        email: email,
        phone: Validators.normalizePhone(_phoneController.text),
        password: _passwordController.text,
        confirmEmail: _service.lastSignUpConfirmsEmail,
        message: message.isNotEmpty
            ? message
            : AppLocalization.get(context, 'store_request_sent'),
      ));
    } on StoreRequestException catch (e) {
      if (!mounted) return;
      if (RepCodeDraft.isRefusal(e.code)) {
        _repCode.refuse(e.code!, governorate: e.governorate);
        _backToRepCode(e.message);
      } else {
        AppFeedback.error(context, e.message);
      }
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

  /// The store's section: tapping opens every section with its icon and a
  /// search, and the one chosen shows here with its icon.
  Widget _sectionField(BuildContext context) => FormField<String>(
    key: const Key('storeSectionField'),
    initialValue: _sectionId,
    builder: (field) {
      StoreSection? selected;
      for (final section in _sections) {
        if (section.id == field.value) selected = section;
      }
      final icon = selected == null
          ? Icons.category_outlined
          : StoreSectionVisual.forName(selected.name).icon;
      return InkWell(
        borderRadius: BorderRadius.circular(AppRadius.md),
        onTap: () async {
          final picked = await showStoreSectionPicker(
            context,
            sections: _sections,
            selectedId: field.value,
          );
          if (picked == null || !mounted) return;
          field.didChange(picked.id);
          setState(() => _sectionId = picked.id);
        },
        child: InputDecorator(
          isEmpty: selected == null,
          decoration: _decoration('store_section', icon).copyWith(
            errorText: field.errorText,
            hintText: AppLocalization.get(context, 'store_section_pick_title'),
            // Picked by mistake: cleared, it writes what it sells instead.
            suffixIcon: selected == null
                ? const Icon(Icons.arrow_drop_down)
                : IconButton(
                    key: const Key('storeSectionClear'),
                    tooltip: AppLocalization.get(
                      context,
                      'store_section_clear',
                    ),
                    icon: const Icon(Icons.close),
                    onPressed: () {
                      field.didChange(null);
                      setState(() => _sectionId = null);
                    },
                  ),
          ),
          child: Text(
            selected?.name ?? '',
            key: const Key('storeSectionChosen'),
          ),
        ),
      );
    },
  );

  String? _required(String? value) => value == null || value.trim().isEmpty
      ? AppLocalization.get(context, 'required')
      : null;

  @override
  Widget build(BuildContext context) {
    // Still loading, or failed: the page keeps its plain top bar.
    if (_loading || _loadFailed) {
      return Scaffold(
        appBar: AppBar(
          title: Text(AppLocalization.get(context, 'store_register_title')),
        ),
        body: SafeArea(
          child: _loading
              ? const AppLoadingState()
              : AppErrorState(
                  message: AppLocalization.get(
                    context,
                    'store_register_load_failed',
                  ),
                  onRetry: _load,
                ),
        ),
      );
    }
    return PopScope(
      // The phone's back goes one step back, then leaves.
      canPop: _step == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !_sending) _previousStep();
      },
      child: Scaffold(
        body: SafeArea(
          top: false,
          child: SingleChildScrollView(
            controller: _scroll,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SignupStepsHeader(
                  title: AppLocalization.get(context, 'store_register_title'),
                  subtitle: AppLocalization.get(context, 'store_role'),
                  onBack: _sending ? null : () => Navigator.maybePop(context),
                ),
                Transform.translate(
                  offset: const Offset(0, -40),
                  child: Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 560),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: AppSpacing.lg,
                        ),
                        child: SignupCard(
                          key: const Key('storeRegisterCard'),
                          child: _body(context),
                        ),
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

  Widget _body(BuildContext context) {
    final isAr = AppLocalization.isArabic(context);
    final theme = Theme.of(context);
    return Form(
      key: _formKey,
      // Only this step's fields are built, so the check is this step's.
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SignupProgress(
            stepName: AppLocalization.get(context, switch (_stepName) {
              'place' => 'store_place',
              'owner' => 'store_owner_account',
              'plan' => 'commission_plan_title',
              _ => 'store_details',
            }),
            index: _step,
            total: _steps.length,
          ),
          const SizedBox(height: AppSpacing.md),
          if (_stepName == 'details') ...[
            Text(
              AppLocalization.get(context, 'store_register_intro'),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            TextFormField(
              key: const Key('storeNameField'),
              controller: _storeNameController,
              maxLength: StoreService.maxStoreNameLength,
              textInputAction: TextInputAction.next,
              decoration: _decoration('store_name', Icons.storefront_outlined),
              validator: (value) {
                final text = value?.trim() ?? '';
                if (text.isEmpty) {
                  return AppLocalization.get(context, 'required');
                }
                return text.length < 2
                    ? AppLocalization.get(context, 'store_name_short')
                    : null;
              },
            ),
            const SizedBox(height: AppSpacing.sm),
            // The sign-up never waits for sections (the owner, 2026-12-17):
            // its section if it finds it, else what it sells, and the team
            // picks the section on approval.
            if (_sections.isNotEmpty) ...[
              _sectionField(context),
              const SizedBox(height: AppSpacing.sm),
            ],
            if (_sectionId == null) ...[
              TextFormField(
                key: const Key('storeSectionNoteField'),
                controller: _sectionNoteController,
                maxLength: 80,
                textInputAction: TextInputAction.next,
                decoration:
                    _decoration(
                      'store_section_note',
                      Icons.sell_outlined,
                    ).copyWith(
                      helperText: AppLocalization.get(
                        context,
                        _sections.isEmpty
                            ? 'store_section_note_hint_none'
                            : 'store_section_note_hint',
                      ),
                      helperMaxLines: 3,
                    ),
                validator: (value) {
                  final text = value?.trim() ?? '';
                  if (text.isEmpty) {
                    return AppLocalization.get(context, 'required');
                  }
                  return text.length < 2
                      ? AppLocalization.get(context, 'store_section_note_short')
                      : null;
                },
              ),
              const SizedBox(height: AppSpacing.sm),
            ],
            const SizedBox(height: AppSpacing.xs),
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
          ],
          if (_stepName == 'place') ...[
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
              validator: (value) => value == null
                  ? AppLocalization.get(context, 'required')
                  : null,
            ),
            const SizedBox(height: AppSpacing.md),
            AreaPickerField(
              key: _areaFieldKey,
              initialValue: _area,
              decoration: _decoration(
                'city_village',
                Icons.location_city_outlined,
              ),
              choices: _areaItems(isAr),
              onChanged: _governorate == null
                  ? null
                  : (value) => setState(() => _area = value),
              validator: (value) => value == null
                  ? AppLocalization.get(context, 'required')
                  : null,
            ),
            const SizedBox(height: AppSpacing.md),
            KeyedSubtree(key: _locationKey, child: _locationButton(context)),
            const SizedBox(height: AppSpacing.lg),
            RepCodeField(
              key: _repCodeKey,
              draft: _repCode,
              governorate: _governorate?.areaValue,
            ),
          ],
          if (_stepName == 'owner') ...[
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
          ],
          if (_stepName == 'plan')
            CommissionPlanPicker(
              value: _commissionPlan,
              showTitle: false,
              onChanged: (plan) => setState(() => _commissionPlan = plan),
            ),
          const SizedBox(height: AppSpacing.lg),
          SignupStepButtons(
            onPrevious: _step == 0 || _sending ? null : _previousStep,
            primary: _onLastStep
                ? ElevatedButton(
                    key: const Key('storeRegisterSubmit'),
                    onPressed: _sending ? null : _send,
                    child: _sending
                        ? const AppButtonLoadingIndicator()
                        : Text(
                            AppLocalization.get(
                              context,
                              'store_register_submit',
                            ),
                            textAlign: TextAlign.center,
                          ),
                  )
                : SignupNextButton(onPressed: _nextStep),
          ),
          if (_onLastStep) ...[
            const SizedBox(height: AppSpacing.sm),
            Text(
              AppLocalization.get(context, 'store_register_review_note'),
              textAlign: TextAlign.center,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ],
      ),
    );
  }

  List<AreaChoice> _areaItems(bool isAr) {
    final governorate = _governorate;
    if (governorate == null) return const [];
    return governorateAreaChoices(
      governorate,
      arabic: isAr,
      wholeLabel: isAr
          ? 'من ${governorate.nativeName} نفسها'
          : 'From ${governorate.displayName} itself',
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

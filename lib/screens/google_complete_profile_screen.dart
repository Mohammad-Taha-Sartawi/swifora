import 'package:flutter/material.dart';

import '../services/validators.dart';
import '../services/auth_service.dart';
import '../services/google_auth_api.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/papers_draft.dart';
import '../services/rep_code.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../services/vehicle_papers.dart';
import '../widgets/brand/signup_steps.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/commission_plan_picker.dart';
import '../widgets/missing_fields.dart';
import '../widgets/rep_code_field.dart';
import '../widgets/vehicle_papers_form.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/legal_consent_dialog.dart';
import '../widgets/ui/area_picker_field.dart';

/// After "Continue with Google" for a new driver: the details the admin
/// review needs and Google does not give us (phone, governorate, city and
/// service types). A new customer does not see this screen: they go
/// straight in and give phone and place with their first order. The name
/// comes from Google and can be corrected; the email is the Google
/// account's. Then his vehicle and its papers, as in the email sign-up.
///
/// Pops with the server's session-shaped reply (signed in, or pending).
class GoogleCompleteProfileScreen extends StatefulWidget {
  final String role;
  final String registrationToken;
  final String fullName;
  final String email;
  final GoogleAuthApi? api;

  /// The driver's vehicle and its papers. The sign-in screen's own, so that
  /// they are still there when he has to press Google again.
  final PapersDraft papers;

  /// The code of the rep who brought him, the sign-in screen's own too.
  final RepCodeDraft repCode;

  const GoogleCompleteProfileScreen({
    super.key,
    required this.role,
    required this.registrationToken,
    required this.fullName,
    required this.email,
    required this.papers,
    required this.repCode,
    this.api,
  });

  @override
  State<GoogleCompleteProfileScreen> createState() =>
      _GoogleCompleteProfileScreenState();
}

class _GoogleCompleteProfileScreenState
    extends State<GoogleCompleteProfileScreen> {
  final _formKey = GlobalKey<FormState>();
  final _cityFieldKey = GlobalKey<FormFieldState<String>>();
  late final _nameController = TextEditingController(text: widget.fullName);
  final _phoneController = TextEditingController();
  late final GoogleAuthApi _api = widget.api ?? GoogleAuthApi();

  List<GovernorateOption> _governorates = [];
  bool _areasLoading = true;
  bool _areasFailed = false;
  String? _governorate;
  String? _area;

  /// A driver's commission plan (per_order or subscription).
  String? _commissionPlan;
  bool _submitting = false;

  bool get _isDriver => widget.role == 'provider';

  /// A driver's details, his vehicle, its papers.
  static const _steps = [
    'signup_step_info',
    'signup_step_vehicle',
    'signup_step_papers',
  ];
  int _step = 0;
  final _scroll = ScrollController();

  /// How much of the papers went out, while they are being sent.
  double _sent = 0;

  bool get _onLastStep => !_isDriver || _step == _steps.length - 1;

  void _goTo(int step) {
    FocusScope.of(context).unfocus();
    ScaffoldMessenger.maybeOf(context)?.clearSnackBars();
    setState(() => _step = step);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _scroll.hasClients) _scroll.jumpTo(0);
    });
  }

  final _repCodeKey = GlobalKey();

  /// The code is wrong and he is past its step: back to it.
  void _backToRepCode(String message) {
    _goTo(0);
    AppFeedback.error(context, message);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final at = _repCodeKey.currentContext;
      if (at != null) Scrollable.ensureVisible(at, alignment: 0.5);
    });
  }

  GovernorateOption? get _currentGovernorate {
    for (final option in _governorates) {
      if (option.name == _governorate) return option;
    }
    return null;
  }

  @override
  void initState() {
    super.initState();
    _loadAreas();
  }

  @override
  void dispose() {
    _nameController.dispose();
    _phoneController.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _loadAreas() async {
    setState(() {
      _areasLoading = true;
      _areasFailed = false;
    });
    try {
      final governorates = await LocationCatalog.load();
      if (!mounted) return;
      setState(() {
        _governorates = governorates;
        _areasLoading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _areasLoading = false;
        _areasFailed = true;
      });
    }
  }

  Future<void> _submit() async {
    if (_submitting) return;
    // Says which fields are missing, and goes to the first.
    final invalid = _formKey.currentState!.validateGranularly();
    if (showMissingFields(
      context,
      invalid,
      names: RepCodeField.names(context),
    )) {
      return;
    }
    if (_isDriver && _commissionPlan == null) {
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'commission_plan_required'),
      );
      return;
    }
    if (!_onLastStep) {
      _goTo(_step + 1);
      return;
    }

    // Its answer came after he had gone on.
    if (_isDriver && widget.repCode.holdsUp) {
      _backToRepCode(RepCodeField.problem(context, widget.repCode)!);
      return;
    }

    // The same agreements as the email sign-up, in the same order.
    if (!await confirmSignUpAgreements(context) || !mounted) return;

    setState(() {
      _submitting = true;
      _sent = 0;
    });
    widget.papers.setProblem('');
    try {
      final result = await _api.complete(
        registrationToken: widget.registrationToken,
        fullName: _nameController.text.trim(),
        phone: Validators.normalizePhone(_phoneController.text),
        governorate: _governorate ?? '',
        area: _area ?? '',
        commissionPlan: _isDriver ? (_commissionPlan ?? '') : '',
        repCode: _isDriver ? widget.repCode.toSend : '',
        papers: _isDriver
            ? widget.papers.papersIn(VehicleChoice.standard)
            : null,
        onProgress: (value) {
          if (mounted) setState(() => _sent = value);
        },
      );
      if (!mounted) return;
      Navigator.of(context).pop(result);
    } on AuthRequestException catch (error) {
      if (!mounted) return;
      if (RepCodeDraft.isRefusal(error.code)) {
        widget.repCode.refuse(error.code!, governorate: error.governorate);
        _backToRepCode(error.message);
        return;
      }
      AppFeedback.error(context, error.message);
      if (error.papersPart.isNotEmpty) {
        widget.papers.setProblem(error.message, part: error.papersPart);
      }
      // GOOGLE_ or APPLE_REGISTRATION_EXPIRED.
      if ((error.code ?? '').endsWith('_REGISTRATION_EXPIRED') ||
          error.code == 'ACCOUNT_EXISTS') {
        Navigator.of(context).pop();
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  InputDecoration _decoration(String label, IconData icon) =>
      InputDecoration(labelText: label, prefixIcon: Icon(icon));

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isAr = AppLocalization.isArabic(context);
    final required = AppLocalization.get(context, 'required');
    final governorate = _currentGovernorate;

    final page = Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'google_complete_title')),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: AppSizes.authMaxWidth),
            child: SingleChildScrollView(
              controller: _scroll,
              padding: Responsive.pageInsets(context),
              child: Form(
                key: _formKey,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_isDriver) ...[
                      SignupProgress(
                        stepName: AppLocalization.get(context, _steps[_step]),
                        index: _step,
                        total: _steps.length,
                      ),
                      const SizedBox(height: AppSpacing.lg),
                    ],
                    if (_step == 1)
                      VehiclePicker(
                        draft: widget.papers,
                        choices: VehicleChoice.standard,
                      ),
                    if (_step == 2)
                      PapersPicker(
                        draft: widget.papers,
                        choices: VehicleChoice.standard,
                        enabled: !_submitting,
                      ),
                    if (_step == 0) ...[
                      Text(
                        AppLocalization.get(
                          context,
                          _isDriver
                              ? 'google_complete_hint_driver'
                              : 'google_complete_hint_customer',
                        ),
                        style: theme.textTheme.bodyLarge?.copyWith(
                          color: theme.colorScheme.onSurfaceVariant,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.lg),
                      TextFormField(
                        key: const Key('googleNameField'),
                        controller: _nameController,
                        textInputAction: TextInputAction.next,
                        autofillHints: const [AutofillHints.name],
                        decoration: _decoration(
                          AppLocalization.get(context, 'full_name'),
                          Icons.person_outline,
                        ),
                        validator: (v) =>
                            (v ?? '').trim().length < 2 ? required : null,
                      ),
                      const SizedBox(height: AppSpacing.md),
                      TextFormField(
                        initialValue: widget.email,
                        enabled: false,
                        textDirection: TextDirection.ltr,
                        decoration: _decoration(
                          AppLocalization.get(context, 'email'),
                          Icons.email_outlined,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                      TextFormField(
                        key: const Key('googlePhoneField'),
                        controller: _phoneController,
                        keyboardType: TextInputType.phone,
                        textDirection: TextDirection.ltr,
                        textInputAction: TextInputAction.next,
                        autofillHints: const [AutofillHints.telephoneNumber],
                        decoration: _decoration(
                          AppLocalization.get(context, 'phone_number'),
                          Icons.phone_outlined,
                        ).copyWith(errorMaxLines: 3),
                        validator: (v) {
                          if ((v ?? '').trim().isEmpty) return required;
                          return Validators.isValidPhone(v!)
                              ? null
                              : AppLocalization.get(
                                  context,
                                  'phone_invalid_hint',
                                );
                        },
                      ),
                      const SizedBox(height: AppSpacing.md),
                      DropdownButtonFormField<String>(
                        key: const Key('googleGovernorateField'),
                        initialValue: _governorate,
                        isExpanded: true,
                        decoration: _decoration(
                          AppLocalization.get(context, 'governorate'),
                          Icons.map_outlined,
                        ),
                        items: _governorates
                            .map(
                              (option) => DropdownMenuItem(
                                value: option.name,
                                child: Text(
                                  isAr ? option.nativeName : option.displayName,
                                ),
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
                      if (_governorates.isEmpty &&
                          (_areasLoading || _areasFailed))
                        Padding(
                          padding: const EdgeInsetsDirectional.only(
                            top: AppSpacing.xs,
                          ),
                          child: _areasFailed
                              ? TextButton.icon(
                                  onPressed: _loadAreas,
                                  icon: const Icon(Icons.refresh),
                                  label: Text(
                                    AppLocalization.get(
                                      context,
                                      'profile_areas_failed',
                                    ),
                                  ),
                                )
                              : const LinearProgressIndicator(),
                        ),
                      const SizedBox(height: AppSpacing.md),
                      AreaPickerField(
                        key: _cityFieldKey,
                        initialValue: _area,
                        decoration: _decoration(
                          AppLocalization.get(context, 'city_village'),
                          Icons.location_city_outlined,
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
                                      isAr
                                          ? governorate.nativeName
                                          : governorate.displayName,
                                    ),
                              ),
                        onChanged: governorate == null
                            ? null
                            : (value) => setState(() => _area = value),
                        validator: (value) => value == null ? required : null,
                      ),
                      if (_isDriver) ...[
                        const SizedBox(height: AppSpacing.md),
                        RepCodeField(
                          key: _repCodeKey,
                          draft: widget.repCode,
                          governorate: _governorate,
                        ),
                        const SizedBox(height: AppSpacing.lg),
                        CommissionPlanPicker(
                          value: _commissionPlan,
                          onChanged: (plan) =>
                              setState(() => _commissionPlan = plan),
                        ),
                      ],
                    ],
                    const SizedBox(height: AppSpacing.xl),
                    if (_submitting && _isDriver) ...[
                      PapersProgress(value: _sent),
                      const SizedBox(height: AppSpacing.md),
                    ],
                    if (!_onLastStep)
                      SignupStepButtons(
                        onPrevious: _step == 0 ? null : () => _goTo(_step - 1),
                        primary: SignupNextButton(onPressed: _submit),
                      )
                    else
                      SignupStepButtons(
                        onPrevious: _step == 0 || _submitting
                            ? null
                            : () => _goTo(_step - 1),
                        primary: ElevatedButton(
                          key: const Key('googleCompleteSubmit'),
                          onPressed: _submitting ? null : _submit,
                          child: _submitting
                              ? const AppButtonLoadingIndicator()
                              : Text(
                                  AppLocalization.get(
                                    context,
                                    _isDriver
                                        ? 'google_complete_submit_driver'
                                        : 'google_complete_submit_customer',
                                  ),
                                ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
    return PopScope(
      // The phone's back goes one step back first, and leaves nothing that
      // is on its way.
      canPop: _step == 0 && !_submitting,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !_submitting) _goTo(_step - 1);
      },
      child: page,
    );
  }
}

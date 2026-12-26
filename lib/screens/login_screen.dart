import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../bloc/auth/auth_bloc.dart';
import '../bloc/auth/auth_event.dart';
import '../bloc/auth/auth_state.dart';
import '../bloc/app/app_bloc.dart';
import '../bloc/app/app_event.dart';
import '../services/responsive.dart';
import '../services/guest_support_service.dart';
import '../services/auth_service.dart';
import '../services/apple_sign_in_service.dart';
import '../services/google_auth_api.dart';
import '../services/google_sign_in_service.dart';
import '../services/legal_defaults.dart';
import '../services/legal_service.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/papers_draft.dart';
import '../services/push_notification_service.dart';
import '../services/rep_code.dart';
import '../services/email_verification_service.dart';
import '../services/important_notice.dart';
import '../services/store_service.dart';
import '../services/validators.dart';
import '../services/theme_service.dart';
import '../services/vehicle_papers.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/apple_sign_in_button.dart';
import '../widgets/ui/google_sign_in_button.dart';
import '../widgets/ui/important_alert.dart';
import '../widgets/ui/startup_cover.dart';
import '../widgets/ui/legal_consent_dialog.dart';
import '../widgets/brand/login_city_backdrop.dart';
import '../widgets/brand/signup_steps.dart';
import '../widgets/brand/swifora_brand.dart';
import 'role_home.dart';
import 'store_register_screen.dart';
import '../widgets/commission_plan_picker.dart';
import '../widgets/missing_fields.dart';
import '../widgets/rep_code_field.dart';
import '../widgets/vehicle_papers_form.dart';
import 'forgot_password_screen.dart';
import 'google_complete_profile_screen.dart';
import 'legal_document_screen.dart';
import 'offline_start_screen.dart';
import 'force_change_password_screen.dart';
import 'contact_us_screen.dart';
import 'guest_support_screen.dart';
import '../widgets/ui/area_picker_field.dart';

class LoginScreen extends StatefulWidget {
  /// Replaced in tests.
  final StoreService? storeService;
  final PapersCamera camera;

  const LoginScreen({
    super.key,
    this.storeService,
    this.camera = const PapersCamera(),
  });

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _confirmPasswordController = TextEditingController();
  final _nameController = TextEditingController();
  final _phoneController = TextEditingController();
  final _formKey = GlobalKey<FormState>();

  /// The commission plan a new driver picks (per_order or subscription).
  String? _commissionPlan;

  /// A new driver's vehicle and its papers, sent with the sign-up (the
  /// owner, 2026-12-25); kept when he goes back, or on to Google or Apple.
  late final PapersDraft _papers = PapersDraft(
    scope: PapersDraft.signup,
    camera: widget.camera,
  )..also = _typed;

  /// The code of the rep who brought a new driver, kept as his papers are.
  final RepCodeDraft _repCode = RepCodeDraft();
  final _repCodeKey = GlobalKey();

  /// How much of them went out, while they are being sent.
  final ValueNotifier<double?> _papersSent = ValueNotifier(null);

  final GuestSupportService _guestSupport = GuestSupportService();
  final GoogleSignInService _googleSignIn = GoogleSignInService();
  // Created on first use (the server address is ready by then).
  late final GoogleAuthApi _googleAuthApi = GoogleAuthApi();
  bool _googleLoading = false;

  /// The logo covers the form while the saved session is checked at start.
  late bool _startupCover = context.read<AuthBloc>().state is AuthRestoring;

  /// The saved session could not be checked: the «ما في إنترنت» screen.
  late AuthOffline? _offline = switch (context.read<AuthBloc>().state) {
    final AuthOffline state => state,
    _ => null,
  };
  final AppleSignInService _appleSignIn = AppleSignInService();
  late final GoogleAuthApi _appleAuthApi = GoogleAuthApi(provider: 'apple');
  bool _appleLoading = false;
  // The stores (تسوّق): a store signs in here with the role 'store' and
  // signs up on its own screen. Nothing about stores shows while the
  // feature is off in the dashboard.
  late final StoreService _storeService = widget.storeService ?? StoreService();
  bool _storesEnabled = false;
  bool _isLogin = true;

  /// Signing up goes in short steps (owner's pick «ب», 2026-12-22).
  int _signupStep = 0;

  /// A new step, or switching between sign-in and sign-up, starts at the
  /// top of the page (the buttons that do it are at the bottom).
  final _scroll = ScrollController();

  void _scrollToTop() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _scroll.hasClients) _scroll.jumpTo(0);
    });
  }

  bool _obscurePassword = true;
  String _selectedRole = 'customer';
  List<GovernorateOption> _governorates = [];
  // The governorate list comes from the server. While it loads, or when it
  // could not be loaded, the dropdowns have no items (and Flutter disables
  // them), so the form says why and offers a retry instead of looking frozen.
  bool _areasLoading = false;
  bool _areasFailed = false;
  final _cityFieldKey = GlobalKey<FormFieldState<String>>();

  String? _selectedGovernorate;
  String? _selectedArea; // City/village value sent as the account area.

  /// The sign-up steps: a driver also chooses his vehicle, sends its papers
  /// and picks a commission plan.
  List<String> get _signupSteps => [
    'info',
    if (_selectedRole == 'provider') ...['vehicle', 'papers', 'plan'],
    'account',
  ];

  String get _signupStepName =>
      _signupSteps[_signupStep.clamp(0, _signupSteps.length - 1)];

  bool get _onLastSignupStep => _signupStep >= _signupSteps.length - 1;

  /// Checks the fields of this step, then shows the next one.
  void _nextSignupStep() {
    final invalid = _formKey.currentState!.validateGranularly();
    if (invalid.isNotEmpty) {
      showMissingFields(context, invalid, names: RepCodeField.names(context));
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() => _signupStep += 1);
    _scrollToTop();
  }

  void _previousSignupStep() {
    FocusScope.of(context).unfocus();
    setState(() => _signupStep -= 1);
    _scrollToTop();
  }

  /// The code is wrong and he is past its step: back to it.
  void _backToRepCode() {
    setState(() => _signupStep = _signupSteps.indexOf('info'));
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final at = _repCodeKey.currentContext;
      if (at != null) Scrollable.ensureVisible(at, alignment: 0.5);
    });
  }

  GovernorateOption? get _currentGovernorate {
    for (final governorate in _governorates) {
      if (governorate.name == _selectedGovernorate) {
        return governorate;
      }
    }
    return null;
  }

  String _governorateLabel(GovernorateOption governorate, bool isAr) {
    if (isAr) {
      return governorate.nativeName;
    }
    return governorate.displayName;
  }

  StreamSubscription<ForegroundPush>? _pushSub;

  @override
  void initState() {
    super.initState();
    _loadAreas();
    _showPushesHere();
    _loadStoresStatus();
    _showWhySessionEnded();
    unawaited(_resumeSignup());
  }

  /// The driver's sign-up as it is typed, without the password: for the note
  /// Android may need (see [PapersDraft]).
  Map<String, Object?> _typed() => {
    'name': _nameController.text,
    'phone': _phoneController.text,
    'governorate': _selectedGovernorate,
    'area': _selectedArea,
    'plan': _commissionPlan,
    'repCode': _repCode.toSend,
  };

  /// The governorate as the sign-up sends it; the name alone until the list
  /// has come.
  String get _governorateToSend =>
      _currentGovernorate?.areaValue ?? _selectedGovernorate ?? '';

  /// Android closed the app while a new driver was photographing a paper:
  /// back to that step, with what he had typed and the picture.
  Future<void> _resumeSignup() async {
    final note = await _papers.restore();
    final typed = note?['also'];
    if (!mounted || typed is! Map) return;
    String? text(String key) => typed[key] as String?;
    _repCode
      ..placeIs(text('governorate') ?? '')
      ..write(text('repCode') ?? '');
    if ((note?['taking']?.toString() ?? '').isEmpty) return;
    // Behind Google or Apple only the code and the papers come back.
    if (!typed.containsKey('name')) return;
    setState(() {
      _nameController.text = text('name') ?? '';
      _phoneController.text = text('phone') ?? '';
      _selectedGovernorate = text('governorate');
      _selectedArea = text('area');
      _commissionPlan = text('plan');
      _selectedRole = 'provider';
      _isLogin = false;
      _signupStep = _signupSteps.indexOf('papers');
    });
  }

  /// The team froze or deleted the account while the app was open: the
  /// home went back here, and the reason shows in the red window.
  void _showWhySessionEnded() {
    final notice = ImportantNotice.take();
    if (notice == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final deleted = notice.kind == ImportantNoticeKind.deleted;
      unawaited(
        showImportantAlert(
          context,
          title: AppLocalization.get(
            context,
            deleted ? 'account_deleted_title' : 'account_frozen_title',
          ),
          message: notice.message.trim().isNotEmpty
              ? notice.message
              : AppLocalization.get(
                  context,
                  deleted
                      ? 'account_deleted_default'
                      : 'account_frozen_default',
                ),
          icon: deleted
              ? Icons.person_off_outlined
              : Icons.lock_outline_rounded,
        ),
      );
    });
  }

  /// A refusal the user must not miss shows in the red window (frozen,
  /// deleted, sign-up refused), and an account under review as such; true
  /// when it was shown so.
  bool _showRefusal(String? code, String message) {
    final (titleKey, icon) = switch (code) {
      'ACCOUNT_FROZEN' => ('account_frozen_title', Icons.lock_outline_rounded),
      'ACCOUNT_DELETED' => ('account_deleted_title', Icons.person_off_outlined),
      'SIGNUP_REJECTED' => ('signup_rejected_title', Icons.cancel_outlined),
      _ => (null, null),
    };
    if (code == 'ACCOUNT_UNDER_REVIEW') {
      _showPendingApproval(message);
      return true;
    }
    if (titleKey == null || icon == null) return false;
    unawaited(
      showImportantAlert(
        context,
        title: AppLocalization.get(context, titleKey),
        message: message,
        icon: icon,
      ),
    );
    return true;
  }

  Future<void> _loadStoresStatus() async {
    final enabled = await _storeService.isEnabled();
    if (mounted && enabled != _storesEnabled) {
      setState(() => _storesEnabled = enabled);
    }
  }

  /// A push that arrives while this screen is open (the account was frozen
  /// and is active again, a reply from support...) is shown here too; the
  /// phone does not show it while the app is open.
  void _showPushesHere() {
    final push = PushNotificationService.instance;
    _pushSub = push.onForeground.listen((message) {
      if (!mounted) return;
      final text = [
        message.title,
        message.body,
      ].where((part) => part.trim().isNotEmpty).join(' — ');
      if (text.isNotEmpty) AppFeedback.info(context, text);
    });
    unawaited(push.listenForeground());
  }

  Future<void> _loadAreas() async {
    if (_areasLoading) return;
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

  /// Shown under the governorate field until the list has loaded.
  Widget _areasStatus(BuildContext context) {
    final theme = Theme.of(context);
    if (_areasLoading) {
      return Padding(
        key: const Key('governorateLoading'),
        padding: const EdgeInsets.only(top: AppSpacing.sm),
        child: Row(
          children: [
            const SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            const SizedBox(width: AppSpacing.sm),
            Text(
              AppLocalization.get(context, 'governoratesLoading'),
              style: theme.textTheme.bodySmall,
            ),
          ],
        ),
      );
    }
    return Padding(
      key: const Key('governorateLoadFailed'),
      padding: const EdgeInsets.only(top: AppSpacing.sm),
      child: Row(
        children: [
          Icon(
            Icons.cloud_off_outlined,
            size: 18,
            color: theme.colorScheme.error,
          ),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              AppLocalization.get(context, 'governoratesLoadFailed'),
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
          ),
          TextButton(
            key: const Key('governorateRetry'),
            onPressed: _loadAreas,
            child: Text(AppLocalization.get(context, 'retry')),
          ),
        ],
      ),
    );
  }

  @override
  void dispose() {
    _pushSub?.cancel();
    _scroll.dispose();
    _emailController.dispose();
    _passwordController.dispose();
    _confirmPasswordController.dispose();
    _nameController.dispose();
    _phoneController.dispose();
    _papers.dispose();
    _repCode.dispose();
    _papersSent.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final scheme = theme.colorScheme;
    // While the account and its pictures are being sent there is no way back:
    // it would be made behind him, with nothing on the screen saying so.
    final sending =
        context.select<AuthBloc, bool>((bloc) => bloc.state is AuthLoading) &&
        !_isLogin;

    final page = Scaffold(
      backgroundColor: scheme.surface,
      // Owner's pick «ب1» (2026-12-22): the city and the road on top with
      // the logo and the name in the middle; the roles and the sign-in
      // fields on one card that rises over the city.
      body: SafeArea(
        top: false,
        child: SingleChildScrollView(
          controller: _scroll,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _isLogin
                  ? _buildBrandHeader(context, isAr)
                  : _buildSignupHeader(context, isAr, sending),
              Transform.translate(
                offset: const Offset(0, -_cardOverlap),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      maxWidth: Responsive.maxAuthWidth,
                    ),
                    child: Padding(
                      padding: EdgeInsetsDirectional.symmetric(
                        horizontal: Responsive.pageInsets(context).start,
                      ),
                      child: _buildFormCard(context, sending),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );

    // While the saved session is checked at start, the logo covers the form
    // (still built underneath, so its listener moves on to the home screen).
    // A restored session keeps the cover until the home screen is in front.
    // Without internet the «ما في إنترنت» screen is over it instead.
    return BlocListener<AuthBloc, AuthState>(
      listener: (context, state) {
        final starting = _startupCover || _offline != null;
        final offline = state is AuthOffline ? state : null;
        final cover =
            state is AuthRestoring || (state is AuthSuccess && starting);
        if (cover != _startupCover || offline != _offline) {
          setState(() {
            _startupCover = cover;
            _offline = offline;
          });
        }
        if (starting && state is AuthInitial) {
          // Frozen or deleted while the app was closed.
          _showWhySessionEnded();
          // What the form needs, if it could not be read without internet.
          if (_areasFailed) _loadAreas();
          if (!_storesEnabled) _loadStoresStatus();
        }
      },
      child: Stack(
        fit: StackFit.expand,
        children: [
          // Back while signing up: the step before, then the sign-in.
          PopScope(
            canPop: _isLogin,
            onPopInvokedWithResult: (didPop, _) {
              if (didPop || sending) return;
              _signupStep > 0 ? _previousSignupStep() : _toggleAuthMode();
            },
            child: ExcludeFocus(
              excluding: _offline != null,
              child: ExcludeSemantics(excluding: _offline != null, child: page),
            ),
          ),
          if (_offline case final offline?)
            OfflineStartScreen(
              checking: offline.checking,
              onRetry: () => context.read<AuthBloc>().add(CheckAuthEvent()),
            ),
          if (_startupCover) const StartupCover(),
        ],
      ),
    );
  }

  Widget _buildLanguageBar(BuildContext context, bool isAr) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final dark = theme.brightness == Brightness.dark;
    final activeFill = dark ? scheme.primary : scheme.secondaryContainer;
    final activeText = dark ? scheme.onPrimary : scheme.onSecondaryContainer;

    Widget option(String label, bool active, String semantic) {
      return Semantics(
        button: true,
        selected: active,
        label: semantic,
        excludeSemantics: true,
        child: InkWell(
          onTap: active
              ? null
              : () => context.read<AppBloc>().add(ToggleLocale()),
          borderRadius: BorderRadius.circular(AppRadius.pill),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            constraints: const BoxConstraints(minWidth: 56, minHeight: 44),
            alignment: Alignment.center,
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: AppSpacing.md,
            ),
            decoration: BoxDecoration(
              color: active ? activeFill : null,
              borderRadius: BorderRadius.circular(AppRadius.pill),
            ),
            child: Text(
              label,
              style: theme.textTheme.labelLarge?.copyWith(
                color: active ? activeText : scheme.onSurfaceVariant,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
        ),
      );
    }

    return Row(
      mainAxisAlignment: MainAxisAlignment.end,
      children: [
        Tooltip(
          message: AppLocalization.get(context, 'language'),
          child: Container(
            padding: const EdgeInsets.all(3),
            decoration: BoxDecoration(
              color: scheme.surfaceContainerLow.withValues(alpha: 0.85),
              borderRadius: BorderRadius.circular(AppRadius.pill),
              border: Border.all(color: scheme.outlineVariant),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              textDirection: TextDirection.ltr,
              children: [
                option('AR', isAr, 'العربية'),
                option('EN', !isAr, 'English'),
              ],
            ),
          ),
        ),
      ],
    );
  }

  /// How far the card rises over the city.
  static const double _cardOverlap = 40;

  /// The city and the road, the language switch in the corner, and the
  /// logo with the name in the middle (no welcome line: owner, 2026-12-22).
  Widget _buildBrandHeader(BuildContext context, bool isAr) {
    final scheme = Theme.of(context).colorScheme;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final top = MediaQuery.paddingOf(context).top;
    // The navy logo would melt into the night sky: a thin teal ring.
    final mark = dark
        ? DecoratedBox(
            key: const Key('loginLogoRing'),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(26),
              border: Border.all(
                color: scheme.primary.withValues(alpha: 0.45),
                width: 2,
              ),
            ),
            child: const Padding(
              padding: EdgeInsets.all(3),
              child: SwiforaMark(size: 76, tile: true),
            ),
          )
        : const SwiforaMark(size: 76, tile: true);
    return SizedBox(
      key: const Key('loginCityHeader'),
      height: top + 300,
      child: Stack(
        children: [
          const Positioned.fill(child: LoginCityBackdrop()),
          PositionedDirectional(
            top: top + AppSpacing.md,
            end: AppSpacing.md,
            child: _buildLanguageBar(context, isAr),
          ),
          Positioned(
            top: top + 28,
            left: 0,
            right: 0,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                mark,
                const SizedBox(height: AppSpacing.sm),
                const SwiforaWordmark(),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRoleSelection(BuildContext context) {
    // One strip of choices (owner's pick «ب1», 2026-12-22); a third one
    // while the stores are on.
    final scheme = Theme.of(context).colorScheme;
    final withStore = _storesEnabled || _selectedRole == 'store';
    return Container(
      key: const Key('loginRoleStrip'),
      padding: const EdgeInsets.all(AppSpacing.xs),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHigh.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Row(
        children: [
          Expanded(
            child: _RoleCard(
              icon: Icons.person_outline,
              title: AppLocalization.get(context, 'customer'),
              subtitle: AppLocalization.get(context, 'customer_subtitle'),
              isSelected: _selectedRole == 'customer',
              onTap: () => _selectRole('customer'),
            ),
          ),
          const SizedBox(width: AppSpacing.xs),
          Expanded(
            child: _RoleCard(
              icon: Icons.delivery_dining_outlined,
              title: AppLocalization.get(context, 'provider'),
              subtitle: AppLocalization.get(context, 'provider_subtitle'),
              isSelected: _selectedRole == 'provider',
              onTap: () => _selectRole('provider'),
            ),
          ),
          if (withStore) ...[
            const SizedBox(width: AppSpacing.xs),
            Expanded(
              child: _RoleCard(
                key: const Key('storeRoleCard'),
                icon: Icons.storefront_outlined,
                title: AppLocalization.get(context, 'store_role'),
                subtitle: AppLocalization.get(context, 'store_role_subtitle'),
                isSelected: _selectedRole == 'store',
                onTap: () => _selectRole('store'),
              ),
            ),
          ],
        ],
      ),
    );
  }

  /// A store's sign-up has its own screen; once sent, sign-in waits here
  /// with its email, and says that the request is under review.
  Future<void> _openStoreRegister() async {
    final result = await Navigator.of(context).push<StoreSignUpResult>(
      MaterialPageRoute(
        builder: (_) => StoreRegisterScreen(service: _storeService),
      ),
    );
    if (!mounted || result == null) return;
    setState(() {
      _isLogin = true;
      _selectedRole = 'store';
      _emailController.text = result.email;
      _passwordController.clear();
    });
    _showPendingApproval(
      result.message,
      confirmEmail: result.confirmEmail,
      password: result.password,
      phone: result.phone,
      justSignedUp: true,
    );
  }

  void _openHome(AuthSuccess state) {
    final home = roleHomeFor(state.user, state.token);
    Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => home));
  }

  /// After signing up: the confirmation email went to [state]'s address;
  /// open it and tap the link. Then the account's home (browse only until
  /// the link is opened; its card there can send the email again).
  Future<void> _showCheckEmail(AuthSuccess state) async {
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) => AlertDialog(
        key: const Key('checkEmailDialog'),
        icon: const Icon(Icons.mark_email_unread_outlined),
        title: Text(
          AppLocalization.get(dialogContext, 'email_verify_signup_title'),
        ),
        content: Text(
          '${AppLocalization.get(dialogContext, 'email_verify_signup_body').replaceAll('{email}', state.user.email)}'
          '\n\n${AppLocalization.get(dialogContext, 'email_verify_signup_browse')}',
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: Text(AppLocalization.get(dialogContext, 'ok')),
          ),
        ],
      ),
    );
    if (mounted) _openHome(state);
  }

  Widget _buildFormCard(BuildContext context, bool sending) {
    final theme = Theme.of(context);
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';

    // The roles and the fields on one card; the account, support and legal
    // links under it (owner's pick «ب1», 2026-12-22).
    return Material(
      type: MaterialType.transparency,
      child: Padding(
        padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _formCardBox(
                context,
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (!_isLogin) ...[
                      _buildSignupProgress(context),
                      const SizedBox(height: AppSpacing.md),
                    ],
                    if (_isLogin || _signupStepName == 'info') ...[
                      _buildRoleSelection(context),
                      const SizedBox(height: AppSpacing.md),
                    ],
                    if (!_isLogin && _signupStepName == 'info') ...[
                      TextFormField(
                        key: const Key('registerNameField'),
                        controller: _nameController,
                        textInputAction: TextInputAction.next,
                        autofillHints: const [AutofillHints.name],
                        // Same limit as the server (requestInput.js personName).
                        maxLength: Validators.maxNameLength,
                        // The limit stays, without a «0/80» counter.
                        decoration: _inputDecoration(
                          AppLocalization.get(context, 'full_name'),
                          Icons.person_outline,
                        ).copyWith(counterText: ''),
                        validator: (v) {
                          if (v == null || v.trim().isEmpty) {
                            return AppLocalization.get(context, 'required');
                          }
                          return Validators.isValidName(v)
                              ? null
                              : AppLocalization.get(context, 'name_invalid');
                        },
                      ),
                      const SizedBox(height: AppSpacing.md),
                      TextFormField(
                        key: const Key('registerPhoneField'),
                        controller: _phoneController,
                        keyboardType: TextInputType.phone,
                        textDirection: TextDirection.ltr,
                        textInputAction: TextInputAction.next,
                        autofillHints: const [AutofillHints.telephoneNumber],
                        decoration: _inputDecoration(
                          AppLocalization.get(context, 'phone_number'),
                          Icons.phone_outlined,
                        ).copyWith(hintText: '05XXXXXXXX', errorMaxLines: 3),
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
                      const SizedBox(height: AppSpacing.md),
                      // Side by side (the owner, 2026-12-17); one under the other
                      // on a narrow phone, where the names would be cut.
                      LayoutBuilder(
                        builder: (context, constraints) {
                          final governorateField = DropdownButtonFormField<String>(
                            key: const Key('governorateDropdown'),
                            initialValue: _selectedGovernorate,
                            isExpanded: true,
                            decoration: _inputDecoration(
                              AppLocalization.get(context, 'governorate'),
                              Icons.map_outlined,
                            ),
                            items: _governorates
                                .map(
                                  (governorate) => DropdownMenuItem(
                                    value: governorate.name,
                                    child: Text(
                                      _governorateLabel(governorate, isAr),
                                    ),
                                  ),
                                )
                                .toList(),
                            onChanged: (value) {
                              // The previous city belongs to another governorate and
                              // must never remain selected after changing it.
                              _cityFieldKey.currentState?.didChange(null);
                              setState(() {
                                _selectedGovernorate = value;
                                _selectedArea = null;
                              });
                            },
                            validator: (value) => value == null
                                ? AppLocalization.get(context, 'required')
                                : null,
                          );
                          final cityField = AreaPickerField(
                            key: _cityFieldKey,
                            initialValue: _selectedArea,
                            decoration: _inputDecoration(
                              AppLocalization.get(context, 'city_village'),
                              Icons.location_city_outlined,
                            ),
                            choices: _currentGovernorate == null
                                ? const <AreaChoice>[]
                                : governorateAreaChoices(
                                    _currentGovernorate!,
                                    arabic: isAr,
                                    wholeLabel: isAr
                                        ? 'من ${_currentGovernorate!.nativeName} نفسها'
                                        : 'From ${_governorateLabel(_currentGovernorate!, false)} itself',
                                  ),
                            onChanged: _currentGovernorate == null
                                ? null
                                : (value) =>
                                      setState(() => _selectedArea = value),
                            validator: (value) => value == null
                                ? AppLocalization.get(context, 'required')
                                : null,
                          );
                          if (constraints.maxWidth < 340) {
                            return Column(
                              children: [
                                governorateField,
                                const SizedBox(height: AppSpacing.md),
                                cityField,
                              ],
                            );
                          }
                          return Row(
                            key: const Key('governorateCityRow'),
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(child: governorateField),
                              const SizedBox(width: AppSpacing.sm),
                              Expanded(child: cityField),
                            ],
                          );
                        },
                      ),
                      if (_governorates.isEmpty &&
                          (_areasLoading || _areasFailed))
                        _areasStatus(context),
                      if (_selectedRole == 'provider') ...[
                        const SizedBox(height: AppSpacing.md),
                        RepCodeField(
                          key: _repCodeKey,
                          draft: _repCode,
                          governorate: _governorateToSend,
                        ),
                      ],
                      const SizedBox(height: AppSpacing.lg),
                    ],
                    if (!_isLogin && _signupStepName == 'vehicle')
                      VehiclePicker(
                        draft: _papers,
                        choices: VehicleChoice.standard,
                      ),
                    if (!_isLogin && _signupStepName == 'papers')
                      PapersPicker(
                        draft: _papers,
                        choices: VehicleChoice.standard,
                      ),
                    if (!_isLogin && _signupStepName == 'plan') ...[
                      CommissionPlanPicker(
                        value: _commissionPlan,
                        showTitle: false,
                        onChanged: (plan) =>
                            setState(() => _commissionPlan = plan),
                      ),
                      const SizedBox(height: AppSpacing.md),
                    ],
                    if (_isLogin || _signupStepName == 'account') ...[
                      TextFormField(
                        key: const Key('emailField'),
                        controller: _emailController,
                        keyboardType: TextInputType.emailAddress,
                        textDirection: TextDirection.ltr,
                        textInputAction: TextInputAction.next,
                        autofillHints: const [AutofillHints.email],
                        decoration: _inputDecoration(
                          AppLocalization.get(context, 'email'),
                          Icons.email_outlined,
                        ).copyWith(errorMaxLines: 3),
                        validator: (v) {
                          if (v == null || v.trim().isEmpty) {
                            return AppLocalization.get(context, 'required');
                          }
                          // Sign-in only needs a well-formed address (existing
                          // accounts are never locked out); sign-up needs a
                          // complete one, without a misspelled provider.
                          if (_isLogin) {
                            return Validators.email(v) == null
                                ? null
                                : AppLocalization.get(context, 'invalid_email');
                          }
                          if (!Validators.isCompleteEmail(v)) {
                            return AppLocalization.get(
                              context,
                              'email_incomplete',
                            );
                          }
                          final suggestion = Validators.suggestedEmail(v);
                          if (suggestion != null) {
                            return AppLocalization.get(
                              context,
                              'email_typo',
                            ).replaceFirst('%s', suggestion);
                          }
                          return null;
                        },
                      ),
                      const SizedBox(height: AppSpacing.md),
                      TextFormField(
                        key: const Key('passwordField'),
                        controller: _passwordController,
                        obscureText: _obscurePassword,
                        textInputAction: _isLogin
                            ? TextInputAction.done
                            : TextInputAction.next,
                        // "Done" on the keyboard signs in, like the main button.
                        onFieldSubmitted: _isLogin ? (_) => _submit() : null,
                        autofillHints: [
                          _isLogin
                              ? AutofillHints.password
                              : AutofillHints.newPassword,
                        ],
                        decoration:
                            _inputDecoration(
                              AppLocalization.get(context, 'password'),
                              Icons.lock_outline,
                            ).copyWith(
                              suffixIcon: IconButton(
                                key: const Key('passwordVisibilityToggle'),
                                tooltip: AppLocalization.get(
                                  context,
                                  _obscurePassword
                                      ? 'show_password'
                                      : 'hide_password',
                                ),
                                icon: Icon(
                                  _obscurePassword
                                      ? Icons.visibility_outlined
                                      : Icons.visibility_off_outlined,
                                ),
                                onPressed: () => setState(
                                  () => _obscurePassword = !_obscurePassword,
                                ),
                              ),
                            ),
                        validator: (v) {
                          if (v == null || v.isEmpty) {
                            return AppLocalization.get(context, 'required');
                          }

                          if (!_isLogin) {
                            final passwordError = Validators.password(v);

                            if (passwordError != null) {
                              return passwordError;
                            }
                          }

                          return null;
                        },
                      ),
                      if (_isLogin)
                        Align(
                          alignment: AlignmentDirectional.centerEnd,
                          child: TextButton(
                            key: const Key('forgotPasswordButton'),
                            style: TextButton.styleFrom(
                              foregroundColor: theme.colorScheme.secondary,
                              textStyle: theme.textTheme.labelLarge?.copyWith(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            onPressed: _openPasswordRecovery,
                            child: Text(
                              AppLocalization.get(context, 'forgot_password'),
                            ),
                          ),
                        ),
                      if (!_isLogin) ...[
                        const SizedBox(height: AppSpacing.md),
                        TextFormField(
                          key: const Key('confirmPasswordField'),
                          controller: _confirmPasswordController,
                          obscureText: true,
                          textInputAction: TextInputAction.done,
                          autofillHints: const [AutofillHints.newPassword],
                          decoration: _inputDecoration(
                            AppLocalization.get(context, 'confirm_password'),
                            Icons.lock_outline,
                          ),
                          validator: (v) {
                            if (v == null || v.isEmpty) {
                              return AppLocalization.get(context, 'required');
                            }
                            if (v != _passwordController.text) {
                              return AppLocalization.get(
                                context,
                                'password_mismatch',
                              );
                            }
                            return null;
                          },
                        ),
                      ],
                    ],
                    SizedBox(height: _isLogin ? AppSpacing.xl : AppSpacing.md),
                    BlocConsumer<AuthBloc, AuthState>(
                      listener: (context, state) {
                        // Signed up: nothing of his papers stays here.
                        if (!_isLogin &&
                            (state is AuthSuccess ||
                                state is AuthPendingApproval)) {
                          unawaited(_papers.clear());
                          _repCode.clear();
                        }
                        if (state is AuthSuccess) {
                          if (state.user.mustChangePassword) {
                            Navigator.pushAndRemoveUntil(
                              context,
                              MaterialPageRoute(
                                builder: (_) => ForceChangePasswordScreen(
                                  user: state.user,
                                  token: state.token,
                                ),
                              ),
                              (route) => false,
                            );
                            return;
                          }
                          // Just signed up: first, open your email and tap the
                          // link (until then the account only browses).
                          if (!_isLogin &&
                              state.user.emailVerificationPending) {
                            unawaited(_showCheckEmail(state));
                            return;
                          }
                          _openHome(state);
                        }
                        if (state is AuthPendingApproval) {
                          _showPendingApproval(
                            state.message,
                            confirmEmail: state.emailVerificationPending,
                            papersNotKept: state.papersNotKept,
                            // From the sign-up form: the request was just sent.
                            justSignedUp: !_isLogin,
                          );
                        }
                        if (state is AuthError) {
                          if (_showRefusal(state.code, state.message)) return;
                          // A picture or the licence's day: back to it.
                          final step = _signupSteps.indexOf('papers');
                          if (!_isLogin &&
                              step > 0 &&
                              state.papersPart.isNotEmpty) {
                            _papers.setProblem(
                              state.message,
                              part: state.papersPart,
                            );
                            setState(() => _signupStep = step);
                            _scrollToTop();
                          }
                          if (!_isLogin && RepCodeDraft.isRefusal(state.code)) {
                            _repCode.refuse(
                              state.code!,
                              governorate: state.governorate,
                            );
                            _backToRepCode();
                          }
                          AppFeedback.error(
                            context,
                            state.code == 'INVALID_CREDENTIALS'
                                ? AppLocalization.get(
                                    context,
                                    'invalid_credentials',
                                  )
                                : state.message,
                          );
                        }
                      },
                      builder: (context, state) {
                        final isLoading = state is AuthLoading;
                        if (!_isLogin && !_onLastSignupStep) {
                          return _signupButtons(
                            SignupNextButton(onPressed: _nextSignupStep),
                          );
                        }
                        final submit = ElevatedButton(
                          onPressed: isLoading ? null : _submit,
                          child: isLoading
                              // Disabled button paints onSurface@12% over the card,
                              // so onPrimary would disappear; onSurface keeps the
                              // indicator legible in both themes (UX01-001).
                              ? const AppButtonLoadingIndicator()
                              : Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Flexible(
                                      child: Text(
                                        _isLogin
                                            ? AppLocalization.get(
                                                context,
                                                'sign_in',
                                              )
                                            : AppLocalization.get(
                                                context,
                                                'create_account',
                                              ),
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                    const SizedBox(width: AppSpacing.sm),
                                    // Forward arrow, mirrored by Flutter in RTL: left in Arabic,
                                    // right in English (same as the row chevrons).
                                    const Icon(
                                      Icons.arrow_forward_rounded,
                                      size: AppSizes.iconMd,
                                    ),
                                  ],
                                ),
                        );
                        if (_isLogin) return submit;
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            ValueListenableBuilder(
                              valueListenable: _papersSent,
                              builder: (context, sent, _) =>
                                  isLoading && sent != null
                                  ? Padding(
                                      padding: const EdgeInsets.only(
                                        bottom: AppSpacing.md,
                                      ),
                                      child: PapersProgress(value: sent),
                                    )
                                  : const SizedBox.shrink(),
                            ),
                            _signupButtons(submit, sending: isLoading),
                          ],
                        );
                      },
                    ),
                    // Sign in / sign up with Apple (iPhone) and Google, each
                    // shown once it is configured. Stores sign in with their email
                    // and password only.
                    if ((AppleSignInService.isAvailable ||
                            GoogleSignInService.isAvailable) &&
                        _selectedRole != 'store' &&
                        (_isLogin || _signupStepName == 'info')) ...[
                      const SizedBox(height: AppSpacing.md),
                      _buildOrDivider(context),
                      if (AppleSignInService.isAvailable) ...[
                        const SizedBox(height: AppSpacing.md),
                        AppleSignInButton(
                          onPressed: _continueWithApple,
                          loading: _appleLoading,
                        ),
                      ],
                      if (GoogleSignInService.isAvailable) ...[
                        SizedBox(
                          height: AppleSignInService.isAvailable
                              ? AppSpacing.sm
                              : AppSpacing.md,
                        ),
                        GoogleSignInButton(
                          onPressed: _continueWithGoogle,
                          loading: _googleLoading,
                        ),
                      ],
                    ],
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              TextButton(
                key: const Key('authModeToggle'),
                onPressed: sending
                    ? null
                    : _selectedRole == 'store'
                    ? _openStoreRegister
                    : _toggleAuthMode,
                child: RichText(
                  textAlign: TextAlign.center,
                  text: TextSpan(
                    style: theme.textTheme.bodyMedium,
                    children: [
                      TextSpan(
                        text: _selectedRole == 'store'
                            ? AppLocalization.get(context, 'store_no_account')
                            : _isLogin
                            ? AppLocalization.get(context, 'no_account')
                            : AppLocalization.get(context, 'have_account'),
                      ),
                      TextSpan(
                        text: _selectedRole == 'store'
                            ? AppLocalization.get(context, 'store_register')
                            : _isLogin
                            ? AppLocalization.get(context, 'sign_up')
                            : AppLocalization.get(context, 'sign_in'),
                        style: TextStyle(
                          color: theme.colorScheme.primary,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              Center(
                // One look in the day and at night: a quiet pill.
                child: OutlinedButton.icon(
                  key: const Key('loginSupportButton'),
                  onPressed: _openSupport,
                  style: OutlinedButton.styleFrom(
                    foregroundColor: theme.colorScheme.onSurface,
                    backgroundColor: theme.colorScheme.surfaceContainerLow,
                    side: BorderSide(color: theme.colorScheme.outlineVariant),
                    shape: const StadiumBorder(),
                    padding: const EdgeInsetsDirectional.symmetric(
                      horizontal: AppSpacing.lg,
                    ),
                  ),
                  icon: Icon(
                    Icons.headset_mic_outlined,
                    size: AppSizes.iconSm,
                    color: theme.colorScheme.secondary,
                  ),
                  label: Text(AppLocalization.get(context, 'contact_support')),
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              _buildLegalLinks(context),
            ],
          ),
        ),
      ),
    );
  }

  /// The top while signing up: back to sign-in, the language, and the
  /// logo with «إنشاء حساب جديد» and the role.
  Widget _buildSignupHeader(BuildContext context, bool isAr, bool sending) =>
      SignupStepsHeader(
        title: AppLocalization.get(context, 'signup_title'),
        subtitle: AppLocalization.get(
          context,
          _selectedRole == 'provider' ? 'provider' : 'customer',
        ),
        onBack: sending ? null : _toggleAuthMode,
        backKey: const Key('signupBackToLogin'),
        trailing: _buildLanguageBar(context, isAr),
      );

  /// «معلوماتك · الخطوة 1 من 3» and a bar of the steps.
  Widget _buildSignupProgress(BuildContext context) => SignupProgress(
    stepName: AppLocalization.get(context, switch (_signupStepName) {
      'vehicle' => 'signup_step_vehicle',
      'papers' => 'signup_step_papers',
      'plan' => 'commission_plan_title',
      'account' => 'signup_step_account',
      _ => 'signup_step_info',
    }),
    index: _signupStep.clamp(0, _signupSteps.length - 1),
    total: _signupSteps.length,
  );

  /// The main button of a step, with «السابق» beside it after the first.
  Widget _signupButtons(Widget primary, {bool sending = false}) =>
      SignupStepButtons(
        primary: primary,
        onPrevious: _signupStep == 0 || sending ? null : _previousSignupStep,
      );

  /// The card that holds the roles and the sign-in fields.
  Widget _formCardBox(BuildContext context, Widget child) =>
      SignupCard(key: const Key('loginFormCard'), child: child);

  /// Privacy policy and terms of use, readable before signing in (creating
  /// an account still asks to agree to each one), and how to reach Swifora.
  Widget _buildLegalLinks(BuildContext context) {
    final theme = Theme.of(context);
    final linkStyle = TextButton.styleFrom(
      minimumSize: const Size(48, 48),
      padding: const EdgeInsetsDirectional.symmetric(horizontal: AppSpacing.sm),
      textStyle: theme.textTheme.bodySmall?.copyWith(
        fontWeight: FontWeight.w600,
        decoration: TextDecoration.underline,
      ),
    );
    return Column(
      children: [
        Wrap(
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            TextButton(
              key: const Key('loginPrivacyPolicy'),
              style: linkStyle,
              onPressed: () =>
                  LegalDocumentScreen.open(context, LegalService.privacy),
              child: Text(AppLocalization.get(context, 'privacy_policy')),
            ),
            Text(
              '·',
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            TextButton(
              key: const Key('loginTermsOfUse'),
              style: linkStyle,
              onPressed: () =>
                  LegalDocumentScreen.open(context, LegalService.terms),
              child: Text(AppLocalization.get(context, 'terms_of_use')),
            ),
            Text(
              '·',
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            TextButton(
              key: const Key('loginContactUs'),
              style: linkStyle,
              onPressed: () => ContactUsScreen.show(context),
              child: Text(AppLocalization.get(context, 'contact_us_title')),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildOrDivider(BuildContext context) {
    final theme = Theme.of(context);
    final line = Expanded(
      child: Divider(color: theme.colorScheme.outlineVariant),
    );
    return Row(
      children: [
        line,
        Padding(
          padding: const EdgeInsetsDirectional.symmetric(
            horizontal: AppSpacing.md,
          ),
          child: Text(
            AppLocalization.get(context, 'or_divider'),
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ),
        line,
      ],
    );
  }

  /// Google for the selected role (customer or driver). Existing accounts
  /// sign in. A new customer only agrees to the terms and the privacy
  /// policy and is in (phone and place come with the first order); a new
  /// driver completes phone, governorate, city and services for review.
  Future<void> _continueWithGoogle() async {
    if (_googleLoading || _appleLoading) return;
    setState(() => _googleLoading = true);
    try {
      final idToken = await _googleSignIn.signInForIdToken();
      if (idToken == null || !mounted) return;
      final role = _selectedRole;
      final result = await _googleAuthApi.signIn(idToken: idToken, role: role);
      await _finishSocialSignIn(result, _googleAuthApi, role);
    } on AuthRequestException catch (error) {
      if (mounted && !_showRefusal(error.code, error.message)) {
        AppFeedback.error(context, error.message);
      }
    } catch (_) {
      if (mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'google_sign_in_failed'),
        );
      }
    } finally {
      if (mounted) setState(() => _googleLoading = false);
    }
  }

  /// Apple (iPhone), the same way as Google.
  Future<void> _continueWithApple() async {
    if (_googleLoading || _appleLoading) return;
    setState(() => _appleLoading = true);
    try {
      final credential = await _appleSignIn.signIn();
      if (credential == null || !mounted) return;
      final role = _selectedRole;
      final result = await _appleAuthApi.signInWithApple(
        identityToken: credential.identityToken,
        rawNonce: credential.rawNonce,
        fullName: credential.fullName,
        role: role,
      );
      await _finishSocialSignIn(result, _appleAuthApi, role);
    } on AuthRequestException catch (error) {
      if (mounted && !_showRefusal(error.code, error.message)) {
        AppFeedback.error(context, error.message);
      }
    } catch (_) {
      if (mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'apple_sign_in_failed'),
        );
      }
    } finally {
      if (mounted) setState(() => _appleLoading = false);
    }
  }

  /// After Google or Apple answered: signed in, or the new person's
  /// agreements (customer) or details (driver) first.
  Future<void> _finishSocialSignIn(
    GoogleAuthResult result,
    GoogleAuthApi api,
    String role,
  ) async {
    if (!mounted) return;
    var session = result.session;
    if (result.needsProfile && role == 'customer') {
      if (!await confirmSignUpAgreements(context) || !mounted) return;
      session = await api.complete(
        registrationToken: result.registrationToken!,
        fullName: result.fullName,
      );
      if (!mounted) return;
    } else if (result.needsProfile) {
      // His details are typed there, not here; the code is the same one.
      _papers.also = () => {'repCode': _repCode.toSend};
      session = await Navigator.of(context).push<Map<String, dynamic>>(
        MaterialPageRoute(
          builder: (_) => GoogleCompleteProfileScreen(
            papers: _papers,
            repCode: _repCode,
            role: role,
            registrationToken: result.registrationToken!,
            fullName: result.fullName,
            email: result.email,
            api: api,
          ),
        ),
      );
      if (!mounted) return;
      _papers.also = _typed;
      if (session == null) {
        // His governorate there may have been another one.
        _repCode.placeIs(_governorateToSend);
        return;
      }
      unawaited(_papers.clear());
      _repCode.clear();
    }
    // The same path as the email sign-in: home, or "under review".
    context.read<AuthBloc>().add(AuthResponseReceivedEvent(session!));
  }

  String get selectedRole => _selectedRole;

  InputDecoration _inputDecoration(String label, IconData icon) {
    return InputDecoration(labelText: label, prefixIcon: Icon(icon));
  }

  Future<void> _openPasswordRecovery() async {
    final recoveredEmail = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) =>
            ForgotPasswordScreen(initialEmail: _emailController.text.trim()),
      ),
    );

    if (!mounted || recoveredEmail == null) {
      return;
    }

    _emailController.text = recoveredEmail;
  }

  /// Opens the guest's support conversation if this device has one,
  /// otherwise the form for a new message.
  Future<void> _openSupport() async {
    final thread = await _guestSupport.savedThread();
    if (!mounted) return;
    if (thread == null) {
      _showContactDialog();
      return;
    }
    await _openGuestThread(thread);
  }

  Future<void> _openGuestThread(GuestSupportThread thread) async {
    final startNew = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) =>
            GuestSupportScreen(thread: thread, service: _guestSupport),
      ),
    );
    if (startNew == true && mounted) _showContactDialog();
  }

  void _showContactDialog() {
    final nameCtrl = TextEditingController();
    final emailCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final msgCtrl = TextEditingController();
    final formKey = GlobalKey<FormState>();
    bool sending = false;

    showDialog(
      context: context,
      builder: (_) => StatefulBuilder(
        builder: (ctx, setDialogState) {
          final theme = Theme.of(ctx);
          final scheme = theme.colorScheme;

          return AlertDialog(
            title: Row(
              children: [
                Icon(Icons.headset_mic_outlined, color: scheme.secondary),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    AppLocalization.get(ctx, 'support_contact_title'),
                  ),
                ),
              ],
            ),
            content: Form(
              key: formKey,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    TextFormField(
                      controller: nameCtrl,
                      textInputAction: TextInputAction.next,
                      autofillHints: const [AutofillHints.name],
                      maxLength: 100,
                      decoration: InputDecoration(
                        labelText: AppLocalization.get(ctx, 'name_field'),
                      ),
                      validator: (v) => v == null || v.trim().isEmpty
                          ? AppLocalization.get(ctx, 'required')
                          : null,
                    ),
                    const SizedBox(height: AppSpacing.md),
                    TextFormField(
                      controller: emailCtrl,
                      keyboardType: TextInputType.emailAddress,
                      textInputAction: TextInputAction.next,
                      autofillHints: const [AutofillHints.email],
                      maxLength: 254,
                      decoration: InputDecoration(
                        labelText: AppLocalization.get(ctx, 'email_field'),
                        errorMaxLines: 3,
                      ),
                      // Email or phone: one is enough for us to reply, and
                      // whichever is given must be a real one.
                      validator: (v) {
                        final email = (v ?? '').trim();
                        if (email.isEmpty) {
                          return phoneCtrl.text.trim().isEmpty
                              ? AppLocalization.get(
                                  ctx,
                                  'contact_need_email_or_phone',
                                )
                              : null;
                        }
                        return Validators.isCompleteEmail(email)
                            ? null
                            : AppLocalization.get(ctx, 'email_incomplete');
                      },
                    ),
                    const SizedBox(height: AppSpacing.md),
                    TextFormField(
                      controller: phoneCtrl,
                      keyboardType: TextInputType.phone,
                      textInputAction: TextInputAction.next,
                      autofillHints: const [AutofillHints.telephoneNumber],
                      textDirection: TextDirection.ltr,
                      maxLength: 20,
                      decoration: InputDecoration(
                        labelText: AppLocalization.get(ctx, 'phone_field'),
                        errorMaxLines: 3,
                      ),
                      validator: (v) {
                        final phone = (v ?? '').trim();
                        if (phone.isEmpty) return null;
                        return Validators.isValidPhone(phone)
                            ? null
                            : AppLocalization.get(ctx, 'phone_invalid_hint');
                      },
                    ),
                    const SizedBox(height: AppSpacing.md),
                    TextFormField(
                      controller: msgCtrl,
                      maxLines: 3,
                      maxLength: 2000,
                      decoration: InputDecoration(
                        labelText: AppLocalization.get(ctx, 'message_field'),
                        hintText: AppLocalization.get(ctx, 'message_hint'),
                      ),
                      validator: (v) => v == null || v.trim().isEmpty
                          ? AppLocalization.get(ctx, 'required')
                          : null,
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: sending ? null : () => Navigator.pop(ctx),
                child: Text(AppLocalization.get(ctx, 'cancel')),
              ),
              ElevatedButton(
                onPressed: sending
                    ? null
                    : () async {
                        if (!formKey.currentState!.validate()) {
                          return;
                        }

                        setDialogState(() => sending = true);

                        try {
                          final thread = await _guestSupport.start(
                            name: nameCtrl.text.trim(),
                            email: emailCtrl.text.trim(),
                            phone: phoneCtrl.text.trim().isEmpty
                                ? ''
                                : Validators.normalizePhone(phoneCtrl.text),
                            text: msgCtrl.text.trim(),
                          );

                          if (!ctx.mounted) {
                            return;
                          }
                          Navigator.pop(ctx);
                          if (mounted) {
                            AppFeedback.success(
                              context,
                              AppLocalization.get(context, 'contact_success'),
                            );
                            // Our replies from the dashboard show up here.
                            if (thread != null) _openGuestThread(thread);
                          }
                        } catch (error) {
                          if (!ctx.mounted) {
                            return;
                          }
                          setDialogState(() => sending = false);
                          if (mounted) {
                            // Say which field the server refused.
                            final data = error is DioException
                                ? error.response?.data
                                : null;
                            final code = data is Map ? data['code'] : null;
                            final key = switch (code) {
                              'CONTACT_PHONE_INVALID' => 'phone_invalid_hint',
                              'CONTACT_EMAIL_INVALID' => 'email_incomplete',
                              'CONTACT_METHOD_REQUIRED' =>
                                'contact_need_email_or_phone',
                              _ => 'contact_failed',
                            };
                            AppFeedback.error(
                              context,
                              AppLocalization.get(context, key),
                            );
                          }
                        }
                      },
                child: sending
                    // Same disabled-button pattern as the submit button; onSurface
                    // stays visible against the disabled background (UX01-001).
                    ? const AppButtonLoadingIndicator()
                    : Text(AppLocalization.get(ctx, 'send')),
              ),
            ],
          );
        },
      ),
    );
  }

  void _selectRole(String role) {
    if (_selectedRole == role) {
      return;
    }

    setState(() {
      _selectedRole = role;
    });

    // A store signs up on its own screen (logo, section, map...).
    if (role == 'store' && !_isLogin) {
      setState(() => _isLogin = true);
      context.read<AuthBloc>().add(ToggleAuthModeEvent(isLogin: true));
      _openStoreRegister();
    }
  }

  /// A driver's sign-up waits for admin approval. Move to the sign-in form
  /// with the email and password kept, so signing in after approval is one
  /// tap, and say clearly that this is not an error.
  ///
  /// It also says how long the review takes (from one hour to 24 hours) and
  /// where the answer comes: the number entered, and the email if there is
  /// one (the owner, 2026-12-16). Right after signing up ([justSignedUp])
  /// it says the request was received; signing in, the server's words.
  void _showPendingApproval(
    String message, {
    bool confirmEmail = false,
    String? password,
    String? phone,
    bool justSignedUp = false,
    bool papersNotKept = false,
  }) {
    // For a new confirmation email while the request waits for review.
    final email = _emailController.text.trim();
    final secret = password ?? _passwordController.text;
    final number = (phone ?? _phoneController.text).trim();
    // The role signed up with: a customer held for review (a blocked
    // device or number) signs in as a customer, not as a driver.
    final role = _selectedRole;
    if (!_isLogin) {
      setState(() {
        _isLogin = true;
        _signupStep = 0;
      });
      _confirmPasswordController.clear();
    }
    showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        key: const Key('pendingApprovalDialog'),
        icon: const Icon(Icons.hourglass_top_rounded),
        title: Text(
          AppLocalization.get(
            dialogContext,
            justSignedUp ? 'signup_review_title' : 'account_under_review',
          ),
          textAlign: TextAlign.center,
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (!justSignedUp) ...[
                Text(message),
                const SizedBox(height: AppSpacing.md),
              ],
              Text(
                AppLocalization.get(dialogContext, 'signup_review_time'),
                key: const ValueKey('signup-review-time'),
                style: Theme.of(
                  dialogContext,
                ).textTheme.bodyLarge?.copyWith(fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: AppSpacing.sm),
              Text(
                number.isEmpty
                    ? AppLocalization.get(
                        dialogContext,
                        'signup_review_contact',
                      )
                    : AppLocalization.get(
                        dialogContext,
                        'signup_review_contact_phone',
                        // The number reads left to right inside Arabic.
                      ).replaceAll('{phone}', '\u2066$number\u2069'),
                key: const ValueKey('signup-review-contact'),
              ),
              if (papersNotKept) ...[
                const SizedBox(height: AppSpacing.md),
                Text(
                  AppLocalization.get(dialogContext, 'signup_papers_not_kept'),
                  key: const ValueKey('signup-papers-not-kept'),
                ),
              ],
              if (confirmEmail) ...[
                const SizedBox(height: AppSpacing.md),
                Text(
                  AppLocalization.get(
                    dialogContext,
                    'email_verify_signup_body',
                  ).replaceAll('{email}', email),
                ),
              ],
              // A driver's or a store's request: the answer comes as a
              // notification (swifora_backend/src/services/signupPush.js).
              if (role != 'customer') ...[
                const SizedBox(height: AppSpacing.md),
                Text(
                  AppLocalization.get(
                    dialogContext,
                    'signup_answer_notification',
                  ),
                  key: const ValueKey('signup-answer-notification'),
                ),
              ],
            ],
          ),
        ),
        actions: [
          // Only a driver's or a store's request can be sent again.
          if (confirmEmail &&
              role != 'customer' &&
              email.isNotEmpty &&
              secret.isNotEmpty)
            _PendingResendButton(email: email, password: secret, role: role),
          TextButton(
            key: const Key('pendingApprovalOk'),
            onPressed: () => Navigator.pop(dialogContext),
            child: Text(
              AppLocalization.get(
                dialogContext,
                justSignedUp ? 'signup_review_ok' : 'ok',
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _toggleAuthMode() {
    setState(() {
      _isLogin = !_isLogin;
      _signupStep = 0;
    });
    _scrollToTop();

    // The governorate list comes from the server; if the first load failed
    // (e.g. offline at launch), try again when the sign-up form opens.
    if (!_isLogin && _governorates.isEmpty) {
      _loadAreas();
    }

    context.read<AuthBloc>().add(ToggleAuthModeEvent(isLogin: _isLogin));
  }

  void _submit() {
    final invalid = _formKey.currentState!.validateGranularly();
    if (invalid.isNotEmpty) {
      // Signing up is a long form: says which fields, some out of view
      // (widgets/missing_fields.dart). Signing in has two, both in view.
      if (!_isLogin) showMissingFields(context, invalid);
      return;
    }

    final email = _emailController.text.trim();
    final password = _passwordController.text;

    if (_isLogin) {
      context.read<AuthBloc>().add(
        LoginEvent(email: email, password: password, role: _selectedRole),
      );
    } else {
      // Check password match
      if (_confirmPasswordController.text != password) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'password_mismatch'),
        );
        return;
      }

      // Brought back after the app was closed, and the list did not come.
      if (_selectedGovernorate != null && _currentGovernorate == null) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'governoratesLoadFailed'),
        );
        _loadAreas();
        return;
      }

      if (_selectedRole == 'provider' && _commissionPlan == null) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'commission_plan_required'),
        );
        return;
      }

      // Its answer came after he had gone on.
      if (_selectedRole == 'provider' && _repCode.holdsUp) {
        _backToRepCode();
        AppFeedback.error(context, RepCodeField.problem(context, _repCode)!);
        return;
      }

      _showTermsOfService();
    }
  }

  /// Terms of service, then the privacy policy: both must be agreed to
  /// before the account is created. The texts are the ones written in the
  /// dashboard settings (the shipped texts when offline).
  Future<void> _showTermsOfService() async {
    final agreed = await showLegalConsentDialog(
      context,
      // Title is ordinary UI: localized. The body is the legal document.
      title: AppLocalization.get(context, 'legal_terms_title'),
      documentKey: LegalService.terms,
      fallbackText: LegalDefaults.terms,
    );
    if (!mounted) return;
    if (agreed) {
      await _showPrivacyPolicy();
    } else {
      _showRejectDialog();
    }
  }

  Future<void> _showPrivacyPolicy() async {
    final agreed = await showLegalConsentDialog(
      context,
      title: AppLocalization.get(context, 'legal_privacy_title'),
      documentKey: LegalService.privacy,
      fallbackText: LegalDefaults.privacy,
    );
    if (!mounted) return;
    if (agreed) {
      _doRegister();
    } else {
      _showRejectDialog();
    }
  }

  void _showRejectDialog() {
    showDialog(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(
          // Ordinary UI text: localized and following the app direction.
          // Only the Arabic legal document bodies above keep static RTL.
          AppLocalization.get(dialogContext, 'reject_terms_title'),
          style: Theme.of(dialogContext).textTheme.titleLarge,
        ),
        content: Text(
          AppLocalization.get(dialogContext, 'reject_terms_body'),
          style: Theme.of(
            dialogContext,
          ).textTheme.bodyMedium?.copyWith(height: 1.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: Text(AppLocalization.get(dialogContext, 'ok')),
          ),
        ],
      ),
    );
  }

  void _doRegister() {
    final email = _emailController.text.trim();

    final password = _passwordController.text;
    final driver = _selectedRole == 'provider';
    _papersSent.value = driver ? 0 : null;

    context.read<AuthBloc>().add(
      RegisterEvent(
        papers: driver ? _papers.papersIn(VehicleChoice.standard) : null,
        onProgress: driver
            ? (value) {
                if (mounted) _papersSent.value = value;
              }
            : null,
        fullName: _nameController.text.trim(),
        email: email,
        phone: Validators.normalizePhone(_phoneController.text),
        password: password,
        role: _selectedRole,
        area: _selectedArea ?? '',
        governorate: _currentGovernorate?.areaValue ?? '',
        commissionPlan: driver ? (_commissionPlan ?? '') : '',
        repCode: driver ? _repCode.toSend : '',
      ),
    );
  }
}

class _RoleCard extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final bool isSelected;
  final VoidCallback onTap;

  const _RoleCard({
    super.key,
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.isSelected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    // The chosen one is filled teal with a check (not colour alone,
    // UX01-004); the others stay quiet in the strip.
    final foreground = isSelected ? scheme.onPrimary : scheme.onSurface;
    final radius = BorderRadius.circular(14);

    return Semantics(
      selected: isSelected,
      button: true,
      label: '$title. $subtitle',
      onTap: onTap,
      excludeSemantics: true,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        decoration: BoxDecoration(
          color: isSelected ? scheme.primary : Colors.transparent,
          borderRadius: radius,
        ),
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: onTap,
            borderRadius: radius,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 52),
              child: Padding(
                padding: const EdgeInsetsDirectional.symmetric(
                  horizontal: AppSpacing.xs,
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      isSelected ? Icons.check_circle : icon,
                      size: 20,
                      color: isSelected ? foreground : scheme.onSurfaceVariant,
                    ),
                    const SizedBox(width: 6),
                    Flexible(
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          title,
                          maxLines: 1,
                          style: theme.textTheme.titleMedium?.copyWith(
                            color: foreground,
                            fontWeight: isSelected
                                ? FontWeight.w800
                                : FontWeight.w700,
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
  }
}

/// «أعد إرسال رسالة التأكيد» in the "under review" dialog: a driver's or
/// store's sign-up cannot sign in yet, so it asks with its email and
/// password. Waits a minute between emails, as the server does.
class _PendingResendButton extends StatefulWidget {
  final String email;
  final String password;
  final String role;

  const _PendingResendButton({
    required this.email,
    required this.password,
    required this.role,
  });

  @override
  State<_PendingResendButton> createState() => _PendingResendButtonState();
}

class _PendingResendButtonState extends State<_PendingResendButton> {
  final EmailVerificationService _service = EmailVerificationService();
  bool _sending = false;
  int _wait = 0;
  Timer? _timer;

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _startWait(int seconds) {
    _timer?.cancel();
    setState(() => _wait = seconds);
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return timer.cancel();
      setState(() => _wait = _wait > 0 ? _wait - 1 : 0);
      if (_wait == 0) timer.cancel();
    });
  }

  Future<void> _resend() async {
    setState(() => _sending = true);
    final result = await _service.resendPending(
      email: widget.email,
      password: widget.password,
      role: widget.role,
    );
    if (!mounted) return;
    setState(() => _sending = false);
    if (result.alreadyVerified) {
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'email_verify_done'),
      );
    } else if (result.sent) {
      _startWait(60);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'email_verify_sent'),
      );
    } else {
      if (result.retryAfterSeconds > 0 && result.retryAfterSeconds <= 3600) {
        _startWait(result.retryAfterSeconds);
      }
      AppFeedback.error(context, result.error);
    }
  }

  @override
  Widget build(BuildContext context) {
    return TextButton(
      key: const Key('pendingResendEmail'),
      onPressed: _sending || _wait > 0 ? null : _resend,
      child: Text(
        _wait > 0
            ? AppLocalization.get(
                context,
                'email_verify_resend_wait',
              ).replaceAll('{seconds}', '$_wait')
            : AppLocalization.get(context, 'email_verify_resend'),
      ),
    );
  }
}

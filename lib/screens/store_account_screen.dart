import 'package:dio/dio.dart';
import 'package:flutter/material.dart';

import '../models/user_model.dart';
import '../services/api_config.dart';
import '../services/error_text.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/mobile_api_client.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../services/validators.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/governorate_locked.dart';
import '../widgets/store_change_parts.dart';
import '../widgets/ui/app_password_toggle.dart';
import 'commission_plan_screen.dart';
import 'insurance_wallet_screen.dart';
import 'store_hours_screen.dart';

/// The store's account (its "Profile" in the account menu, as customers and
/// drivers have): the store's details as the team approved them, and the
/// password. The store cannot change its name, section, place or number
/// itself: «اطلب تغيير بيانات المتجر» sends the team what it wants changed
/// (the owner, 2026-12-17). It changes its password itself.
class StoreAccountScreen extends StatefulWidget {
  final UserModel user;
  final String token;
  final StoreProfile? store;

  /// Sends the password change; the default calls the server. Tests pass
  /// their own.
  final Future<void> Function(Map<String, String> body)? changePassword;

  /// Sends the working hours and the automatic switch from their editor;
  /// the default calls the server. Tests pass their own.
  final Future<StoreHoursSaved> Function(StoreHours? hours, bool auto)?
  saveHours;

  /// Reads the store's latest change request and sends a new one; the
  /// defaults call the server. Tests pass their own.
  final Future<StoreChangeRequest?> Function()? loadChangeRequest;
  final Future<StoreChangeRequest> Function(String message)? askForChange;

  const StoreAccountScreen({
    super.key,
    required this.user,
    required this.token,
    this.store,
    this.changePassword,
    this.saveHours,
    this.loadChangeRequest,
    this.askForChange,
  });

  @override
  State<StoreAccountScreen> createState() => _StoreAccountScreenState();
}

class _StoreAccountScreenState extends State<StoreAccountScreen> {
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _confirm = TextEditingController();
  bool _hideCurrent = true;
  bool _hideNext = true;
  bool _hideConfirm = true;
  bool _saving = false;

  /// The working hours, as last saved from here or as the store came.
  late StoreHours? _hours = widget.store?.hours;
  late bool _autoOpen = widget.store?.autoOpen ?? false;

  /// The latest «اطلب تغيير بيانات المتجر», once read.
  StoreChangeRequest? _change;
  bool _changeLoading = true;
  bool _changeSending = false;

  @override
  void initState() {
    super.initState();
    _loadChange();
  }

  Future<void> _loadChange() async {
    StoreChangeRequest? request;
    try {
      final load = widget.loadChangeRequest;
      request = load != null
          ? await load()
          : await StoreService().changeRequest(widget.token);
    } catch (_) {
      // Not known (offline, an older server): the button still shows.
    }
    if (!mounted) return;
    setState(() {
      _change = request;
      _changeLoading = false;
    });
  }

  Future<void> _askForChange() async {
    if (_changeSending) return;
    final message = await showStoreChangeSheet(context);
    if (message == null || !mounted) return;
    String t(String key) => AppLocalization.get(context, key);
    setState(() => _changeSending = true);
    try {
      final ask = widget.askForChange;
      final request = ask != null
          ? await ask(message)
          : await StoreService().askForChange(widget.token, message);
      if (!mounted) return;
      setState(() => _change = request);
      AppFeedback.success(context, t('store_change_sent'));
    } catch (e) {
      if (mounted) AppFeedback.error(context, ErrorText.of(e));
    } finally {
      if (mounted) setState(() => _changeSending = false);
    }
  }

  Future<void> _openHours() async {
    final saved = await Navigator.of(context).push<StoreHoursSaved>(
      MaterialPageRoute(
        builder: (_) => StoreHoursScreen(
          token: widget.token,
          initial: _hours,
          initialAuto: _autoOpen,
          save: widget.saveHours,
        ),
      ),
    );
    if (saved != null && mounted) {
      setState(() {
        _hours = saved.hours;
        _autoOpen = saved.auto;
      });
    }
  }

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _send(Map<String, String> body) async {
    final change = widget.changePassword;
    if (change != null) return change(body);
    final dio = MobileApiClient.create(
      baseUrl: ApiConfig.apiUrl,
      headers: {'Authorization': 'Bearer ${widget.token}'},
    );
    await dio.put('/users/password', data: body);
  }

  Future<void> _changePassword() async {
    String t(String key) => AppLocalization.get(context, key);
    if (_current.text.isEmpty) {
      AppFeedback.error(context, t('profile_enter_current_password'));
      return;
    }
    final problem = Validators.password(_next.text);
    if (problem != null) {
      AppFeedback.error(context, problem);
      return;
    }
    if (_next.text != _confirm.text) {
      AppFeedback.error(context, t('password_mismatch'));
      return;
    }
    setState(() => _saving = true);
    try {
      await _send({
        'currentPassword': _current.text,
        'newPassword': _next.text,
        'confirmPassword': _confirm.text,
      });
      if (!mounted) return;
      _current.clear();
      _next.clear();
      _confirm.clear();
      AppFeedback.success(context, t('profile_password_changed'));
    } on DioException catch (e) {
      if (mounted) AppFeedback.error(context, ErrorText.of(e));
    } catch (e) {
      if (mounted) AppFeedback.error(context, ErrorText.of(e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _passwordField(
    TextEditingController controller,
    String labelKey,
    bool hidden,
    VoidCallback toggle, {
    required Key key,
    bool isNew = true,
  }) {
    return TextField(
      key: key,
      controller: controller,
      obscureText: hidden,
      autofillHints: [
        isNew ? AutofillHints.newPassword : AutofillHints.password,
      ],
      decoration: InputDecoration(
        labelText: AppLocalization.get(context, labelKey),
        border: const OutlineInputBorder(),
        suffixIcon: AppPasswordToggle(obscured: hidden, onPressed: toggle),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final store = widget.store;
    final place = store == null
        ? ''
        : [
            LocationCatalog.localize(context, store.governorate),
            LocationCatalog.localize(context, store.area),
          ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');

    Widget detail(
      IconData icon,
      String labelKey,
      String value, {
      bool ltr = false,
      Widget? trailing,
    }) => ListTile(
      leading: Icon(icon),
      trailing: trailing,
      title: Text(t(labelKey)),
      subtitle: Text(
        value.isEmpty ? '—' : value,
        textDirection: ltr ? TextDirection.ltr : null,
        textAlign: TextAlign.start,
      ),
    );

    return Scaffold(
      appBar: AppBar(title: Text(t('store_account_title'))),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
          children: [
            Card(
              child: Column(
                children: [
                  if (store != null) ...[
                    detail(
                      Icons.storefront_outlined,
                      'store_account_store_name',
                      store.name,
                    ),
                    detail(
                      Icons.category_outlined,
                      'store_account_section',
                      store.sectionName,
                    ),
                    detail(
                      Icons.person_outline,
                      'store_owner_name',
                      store.ownerName,
                    ),
                    detail(
                      Icons.phone_outlined,
                      'store_phone',
                      store.phone,
                      ltr: true,
                    ),
                    detail(
                      Icons.place_outlined,
                      'store_place',
                      place,
                      trailing: Icon(
                        Icons.lock_rounded,
                        color: theme.colorScheme.onSurface,
                      ),
                    ),
                  ],
                  detail(
                    Icons.email_outlined,
                    'email',
                    widget.user.email,
                    ltr: true,
                  ),
                  if (widget.user.publicId.isNotEmpty)
                    detail(
                      Icons.badge_outlined,
                      'store_account_id',
                      widget.user.publicId,
                      ltr: true,
                    ),
                ],
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            StoreChangeCard(
              request: _change,
              loading: _changeLoading || _changeSending,
              onAsk: _askForChange,
            ),
            // Below the request, which keeps its place on the first screen.
            if (store != null) ...[
              const SizedBox(height: AppSpacing.lg),
              GovernorateLockedNote(token: widget.token),
            ],
            const SizedBox(height: AppSpacing.lg),
            // The commission plan: per order with VAT, or monthly.
            Card(
              child: ListTile(
                key: const Key('storeAccountCommissionPlan'),
                leading: const Icon(Icons.receipt_long_outlined),
                title: Text(t('commission_plan_title')),
                subtitle: Text(switch (store?.billing.plan) {
                  'subscription' => t('commission_plan_subscription'),
                  'commission' => t('commission_plan_per_order'),
                  _ => t('commission_plan_none'),
                }),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) =>
                        CommissionPlanScreen(token: widget.token, store: true),
                  ),
                ),
              ),
            ),
            if (store != null) ...[
              const SizedBox(height: AppSpacing.sm),
              // Its working hours, shown to customers; with the automatic
              // switch they open and close it.
              Card(
                child: ListTile(
                  key: const Key('storeAccountHours'),
                  leading: const Icon(Icons.schedule_outlined),
                  title: Text(t('store_hours_title')),
                  subtitle: Text(
                    t(
                      _hours == null
                          ? 'store_hours_not_set'
                          : _autoOpen
                          ? 'store_hours_auto_hint'
                          : 'store_hours_account_hint',
                    ),
                  ),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: _openHours,
                ),
              ),
            ],
            const SizedBox(height: AppSpacing.lg),
            Card(
              child: Padding(
                padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      t('change_password'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: AppSpacing.md),
                    _passwordField(
                      _current,
                      'current_password',
                      _hideCurrent,
                      () => setState(() => _hideCurrent = !_hideCurrent),
                      key: const Key('storeCurrentPassword'),
                      isNew: false,
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    _passwordField(
                      _next,
                      'new_password',
                      _hideNext,
                      () => setState(() => _hideNext = !_hideNext),
                      key: const Key('storeNewPassword'),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    _passwordField(
                      _confirm,
                      'confirm_password',
                      _hideConfirm,
                      () => setState(() => _hideConfirm = !_hideConfirm),
                      key: const Key('storeConfirmPassword'),
                    ),
                    const SizedBox(height: AppSpacing.md),
                    ElevatedButton(
                      key: const Key('storeChangePassword'),
                      onPressed: _saving ? null : _changePassword,
                      child: Text(t('change_password')),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            // The order insurance: collected for the platform, paid back.
            Card(
              child: ListTile(
                key: const Key('storeAccountInsurance'),
                leading: const Icon(Icons.shield_outlined),
                title: Text(t('insurance_wallet_title')),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => InsuranceWalletScreen(
                      token: widget.token,
                      customer: false,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

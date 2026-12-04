import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../bloc/auth/auth_bloc.dart';
import '../bloc/auth/auth_event.dart';
import '../models/user_model.dart';
import '../services/api_config.dart';
import '../services/auth_service.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/push_notification_service.dart';
import '../services/socket_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import 'login_screen.dart';

/// A store's home once its sign-up was approved: its details as the
/// dashboard approved them. Orders come in a later stage
/// (docs/stores/requirements.md).
class StoreHomeScreen extends StatefulWidget {
  final UserModel user;
  final String token;
  final StoreService? service;

  const StoreHomeScreen({
    super.key,
    required this.user,
    required this.token,
    this.service,
  });

  @override
  State<StoreHomeScreen> createState() => _StoreHomeScreenState();
}

class _StoreHomeScreenState extends State<StoreHomeScreen> {
  late final StoreService _service = widget.service ?? StoreService();
  StoreProfile? _store;
  String? _error;

  /// Open for orders, as the server last answered; null while saving.
  bool? _open;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final store = await _service.me(widget.token);
      if (mounted) {
        setState(() {
          _store = store;
          _open = store.open;
        });
      }
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _setOpen(bool open) async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      final kept = await _service.setOpen(widget.token, open);
      if (mounted) setState(() => _open = kept);
    } on StoreRequestException catch (_) {
      if (mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'store_open_failed'),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _logout() async {
    final confirmed = await showLogoutConfirmation(context);
    if (!confirmed || !mounted) return;
    await PushNotificationService.instance.stop().timeout(
      const Duration(seconds: 5),
      onTimeout: () {},
    );
    if (!mounted) return;
    unawaited(AuthService().revokeSession(widget.token));
    SocketService.instance.disconnect();
    context.read<AuthBloc>().add(LogoutEvent());
    Navigator.pushAndRemoveUntil(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (route) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_home_title')),
        actions: [
          IconButton(
            key: const Key('storeLogoutButton'),
            tooltip: AppLocalization.get(context, 'logout'),
            icon: const Icon(Icons.logout),
            onPressed: _logout,
          ),
        ],
      ),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) {
    final store = _store;
    if (store == null && _error != null) {
      return AppErrorState(message: _error!, onRetry: _load);
    }
    if (store == null) return const AppLoadingState();

    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final place = [
      LocationCatalog.localize(context, store.governorate),
      LocationCatalog.localize(context, store.area),
    ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        children: [
          Center(
            child: CircleAvatar(
              radius: 52,
              backgroundColor: scheme.surfaceContainerHigh,
              foregroundImage: store.logoUrl.isEmpty
                  ? null
                  : NetworkImage(ApiConfig.resolveMediaUrl(store.logoUrl)),
              child: Icon(
                Icons.storefront_outlined,
                size: 40,
                color: scheme.primary,
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          Text(
            store.name,
            textAlign: TextAlign.center,
            style: theme.textTheme.headlineSmall?.copyWith(
              fontWeight: FontWeight.w800,
            ),
          ),
          if (store.sectionName.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.xs),
            Center(
              child: Chip(
                avatar: const Icon(Icons.category_outlined, size: 18),
                label: Text(store.sectionName),
              ),
            ),
          ],
          if (store.description.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.sm),
            Text(
              store.description,
              textAlign: TextAlign.center,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          ],
          const SizedBox(height: AppSpacing.lg),
          Card(
            child: SwitchListTile(
              key: const Key('storeOpenSwitch'),
              value: _open ?? store.open,
              onChanged: _saving ? null : _setOpen,
              secondary: Icon(
                (_open ?? store.open)
                    ? Icons.storefront
                    : Icons.storefront_outlined,
                color: scheme.primary,
              ),
              title: Text(
                AppLocalization.get(context, 'store_open_switch'),
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              subtitle: Text(
                AppLocalization.get(
                  context,
                  (_open ?? store.open) ? 'store_open_on' : 'store_open_off',
                ),
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          Card(
            child: Padding(
              padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
              child: Row(
                children: [
                  Icon(Icons.verified_outlined, color: scheme.primary),
                  const SizedBox(width: AppSpacing.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          AppLocalization.get(context, 'store_approved_title'),
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.xs),
                        Text(
                          AppLocalization.get(context, 'store_approved_body'),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          Card(
            child: Column(
              children: [
                _detail(
                  context,
                  Icons.person_outline,
                  'store_owner_name',
                  store.ownerName,
                ),
                _detail(
                  context,
                  Icons.phone_outlined,
                  'store_phone',
                  store.phone,
                  ltr: true,
                ),
                _detail(context, Icons.place_outlined, 'store_place', place),
                _detail(
                  context,
                  Icons.email_outlined,
                  'email',
                  widget.user.email,
                  ltr: true,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _detail(
    BuildContext context,
    IconData icon,
    String labelKey,
    String value, {
    bool ltr = false,
  }) {
    return ListTile(
      leading: Icon(icon),
      title: Text(AppLocalization.get(context, labelKey)),
      // A phone number or an email reads left to right, on the same side
      // as the label.
      subtitle: Align(
        alignment: AlignmentDirectional.centerStart,
        child: Text(
          value.isEmpty ? '—' : value,
          textDirection: ltr ? TextDirection.ltr : null,
        ),
      ),
    );
  }
}

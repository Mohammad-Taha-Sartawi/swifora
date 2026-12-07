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
import '../services/new_order_sound.dart';
import '../services/notification_router.dart';
import '../services/push_notification_service.dart';
import '../services/socket_service.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_identity.dart';
import '../widgets/brand/swifora_home_chrome.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import 'feedback_screen.dart';
import 'login_screen.dart';
import 'store_account_screen.dart';
import 'store_billing_screen.dart';
import 'store_orders_screen.dart';
import 'store_ratings_screen.dart';

/// A store's home once its sign-up was approved: the open/closed switch,
/// its orders (new ones arrive live with the driver's new-order sound) and
/// its details as the dashboard approved them (docs/stores/requirements.md).
class StoreHomeScreen extends StatefulWidget {
  final UserModel user;
  final String token;
  final StoreService? service;
  final StoreOrderService? orderService;

  /// Opens the live connection and push notifications; off in tests.
  final bool live;

  const StoreHomeScreen({
    super.key,
    required this.user,
    required this.token,
    this.service,
    this.orderService,
    this.live = true,
  });

  @override
  State<StoreHomeScreen> createState() => _StoreHomeScreenState();
}

class _StoreHomeScreenState extends State<StoreHomeScreen>
    with WidgetsBindingObserver {
  late final StoreService _service = widget.service ?? StoreService();
  late final StoreOrderService _orderService =
      widget.orderService ?? StoreOrderService();
  StoreProfile? _store;
  String? _error;

  /// Open for orders, as the server last answered; null while saving.
  bool? _open;
  bool _saving = false;

  /// How many orders wait on each step; null until known.
  StoreOrderList? _counts;
  final List<StreamSubscription<dynamic>> _subs = [];

  @override
  void initState() {
    super.initState();
    _load();
    _loadCounts();
    final socket = SocketService.instance;
    _subs.add(socket.onStoreOrdersChanged.listen((_) => _loadCounts()));
    _subs.add(socket.onStoreOrderNew.listen((_) => _newOrderArrived()));
    _subs.add(socket.onStoreBillingChanged.listen((_) => _load()));
    // The team verified the store (or took the badge off).
    _subs.add(socket.onAccountChanged.listen((_) => _load()));
    if (widget.live) {
      WidgetsBinding.instance.addObserver(this);
      socket.connect(token: widget.token);
      unawaited(PushNotificationService.instance.start(widget.token));
      _listenToPushNotifications();
    }
  }

  @override
  void dispose() {
    for (final sub in _subs) {
      sub.cancel();
    }
    if (widget.live) WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    if (!SocketService.instance.isConnected) {
      SocketService.instance.connect(token: widget.token);
    }
    _loadCounts();
  }

  /// A tap on a push opens its screen; a push while the app is open is a
  /// short message (a new order also has its sound from the live event).
  void _listenToPushNotifications() {
    final push = PushNotificationService.instance;
    _subs.add(push.onOpened.listen(_openFromPush));
    _subs.add(
      push.onForeground.listen((message) {
        if (!mounted || message.data['type'] == 'store_new_order') return;
        final text = [
          message.title,
          message.body,
        ].where((part) => part.trim().isNotEmpty).join(' — ');
        if (text.isNotEmpty) AppFeedback.info(context, text);
      }),
    );
    final pending = push.takePendingOpen();
    if (pending != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _openFromPush(pending);
      });
    }
  }

  void _openFromPush(Map<String, dynamic> data) {
    if (!mounted) return;
    NotificationRouter.openFromPush(context, data: data, token: widget.token);
  }

  Future<void> _newOrderArrived() async {
    unawaited(NewOrderSound.play());
    if (mounted) {
      AppFeedback.info(
        context,
        AppLocalization.get(context, 'store_order_new_arrived'),
      );
    }
    await _loadCounts();
  }

  Future<void> _loadCounts() async {
    try {
      final counts = await _orderService.storeOrders(
        widget.token,
        StoreOrderTab.newOrders,
      );
      if (mounted) setState(() => _counts = counts);
    } on StoreRequestException catch (_) {
      // The card still opens the orders, which show their own error.
    }
  }

  Future<void> _openRatings() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            StoreRatingsScreen(token: widget.token, service: _service),
      ),
    );
    await _load();
  }

  Future<void> _openBilling() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            StoreBillingScreen(token: widget.token, service: _service),
      ),
    );
    await _load();
  }

  Future<void> _openOrders(StoreOrderTab tab) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreOrdersScreen(
          token: widget.token,
          initialTab: tab,
          service: _orderService,
        ),
      ),
    );
    await _loadCounts();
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
    } on StoreRequestException catch (e) {
      if (mounted) {
        // Frozen for not paying: the server says why and how to reopen.
        AppFeedback.error(
          context,
          e.code == 'STORE_BILLING_FROZEN'
              ? e.message
              : AppLocalization.get(context, 'store_open_failed'),
        );
        if (e.code == 'STORE_BILLING_FROZEN') unawaited(_load());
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

  /// The account menu, as customers and drivers have it: the store's
  /// account (details, password), suggestions, settings (language,
  /// appearance), the policies and signing out.
  void _openAccountMenu() {
    showSwiforaAccountSheet(
      context,
      fullName: _store?.name ?? widget.user.fullName,
      accountVerified: _store?.verified ?? widget.user.accountVerified,
      onProfile: () => Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => StoreAccountScreen(
            user: widget.user,
            token: widget.token,
            store: _store,
          ),
        ),
      ),
      onFeedback: () => Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => FeedbackScreen(token: widget.token)),
      ),
      onLogout: _logout,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'store_home_title')),
        actions: [
          IconButton(
            key: const Key('storeAccountButton'),
            tooltip: AppLocalization.get(context, 'store_account_menu'),
            icon: const Icon(Icons.account_circle_outlined),
            onPressed: _openAccountMenu,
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
      onRefresh: () => Future.wait([_load(), _loadCounts()]),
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
          StoreNameWithBadge(
            key: const Key('storeHomeName'),
            name: store.name,
            verified: store.verified,
            center: true,
            maxLines: 2,
            style: theme.textTheme.headlineSmall?.copyWith(
              fontWeight: FontWeight.w800,
            ),
          ),
          StoreIdText(publicId: store.publicId, center: true),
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
          if (store.billing.due) ...[
            StoreBillingNotice(billing: store.billing, onTap: _openBilling),
            const SizedBox(height: AppSpacing.md),
          ],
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
          _ordersCard(context),
          const SizedBox(height: AppSpacing.sm),
          SwiforaActionRow(
            tapKey: const Key('storeRatingsRow'),
            icon: Icons.star_outline_rounded,
            tone: AppTone.primary,
            title: AppLocalization.get(context, 'store_ratings_title'),
            subtitle: store.rating.count == 0
                ? AppLocalization.get(context, 'store_rating_none')
                : '${store.rating.average.toStringAsFixed(1)} ★ · ${AppLocalization.get(context, 'store_rating_count').replaceAll('{n}', '${store.rating.count}')}',
            onTap: _openRatings,
          ),
          const SizedBox(height: AppSpacing.sm),
          SwiforaActionRow(
            tapKey: const Key('storeBillingRow'),
            icon: Icons.account_balance_wallet_outlined,
            tone: store.billing.frozen
                ? AppTone.danger
                : store.billing.due
                ? AppTone.warning
                : AppTone.primary,
            emphasized: store.billing.due,
            title: AppLocalization.get(context, 'store_billing_title'),
            subtitle: store.billing.owed > 0
                ? AppLocalization.get(
                    context,
                    'store_billing_owed_short',
                  ).replaceAll('{amount}', storeMoneyText(store.billing.owed))
                : storeBillingPlanText(context, store.billing),
            onTap: _openBilling,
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

  /// The orders: new ones (and those waiting for the customer), those being
  /// prepared, and the past ones.
  Widget _ordersCard(BuildContext context) {
    String count(String key, int n) =>
        AppLocalization.get(context, key).replaceAll('{n}', '$n');
    final counts = _counts;
    final newCount = counts?.pending ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SwiforaActionRow(
          tapKey: const Key('storeNewOrdersRow'),
          icon: Icons.notifications_active_outlined,
          tone: newCount > 0 ? AppTone.warning : AppTone.primary,
          emphasized: newCount > 0,
          title: AppLocalization.get(context, 'store_orders_tab_new'),
          subtitle: counts == null
              ? AppLocalization.get(context, 'store_orders_open')
              : [
                  count('store_orders_new_count', counts.pending),
                  count('store_orders_waiting_count', counts.priced),
                ].join(' · '),
          count: newCount > 0 ? newCount : null,
          onTap: () => _openOrders(StoreOrderTab.newOrders),
        ),
        const SizedBox(height: AppSpacing.sm),
        SwiforaActionRow(
          tapKey: const Key('storePreparingOrdersRow'),
          icon: Icons.soup_kitchen_outlined,
          tone: AppTone.primary,
          title: AppLocalization.get(context, 'store_orders_tab_preparing'),
          subtitle: counts == null
              ? null
              : count('store_orders_preparing_count', counts.preparing),
          count: (counts?.preparing ?? 0) > 0 ? counts!.preparing : null,
          onTap: () => _openOrders(StoreOrderTab.preparing),
        ),
        const SizedBox(height: AppSpacing.sm),
        SwiforaActionRow(
          tapKey: const Key('storeWithDriverOrdersRow'),
          icon: Icons.delivery_dining_outlined,
          tone: AppTone.primary,
          title: AppLocalization.get(context, 'store_orders_tab_with_driver'),
          subtitle: counts == null
              ? null
              : count('store_orders_with_driver_count', counts.withDriver),
          count: (counts?.withDriver ?? 0) > 0 ? counts!.withDriver : null,
          onTap: () => _openOrders(StoreOrderTab.withDriver),
        ),
        const SizedBox(height: AppSpacing.sm),
        SwiforaActionRow(
          tapKey: const Key('storePastOrdersRow'),
          icon: Icons.history,
          tone: AppTone.neutral,
          title: AppLocalization.get(context, 'store_orders_tab_past'),
          onTap: () => _openOrders(StoreOrderTab.past),
        ),
      ],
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

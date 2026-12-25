import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:latlong2/latlong.dart';
import '../bloc/order/order_bloc.dart';

import '../bloc/auth/auth_bloc.dart';
import '../bloc/auth/auth_event.dart';
import '../bloc/notification/notification_bloc.dart';
import '../bloc/notification/notification_event.dart';
import '../models/user_model.dart';
import '../widgets/demo_switch_bar.dart';
import 'store_mirror_screen.dart';
import '../services/app_link_opener.dart';
import '../services/ad_repository.dart';
import '../services/auth_service.dart';
import '../services/localization_service.dart';
import '../services/list_screen_navigation.dart';
import '../services/live_refresh.dart';
import '../services/location_catalog.dart';
import '../services/mobile_session_failure.dart';
import '../services/money.dart';
import '../services/new_order_sound.dart';
import '../services/notification_router.dart';
import '../services/push_notification_service.dart';
import '../services/socket_service.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/report_service.dart';
import '../services/support_chat_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/email_verification_notice.dart';
import '../widgets/new_order_ring_card.dart';
import '../widgets/store_hours_view.dart';
import '../widgets/store_report.dart';
import '../widgets/brand/swifora_home_chrome.dart';
import '../widgets/ui/ad_banner_carousel.dart';
import '../widgets/ui/app_tour.dart';
import '../widgets/ui/app_tour_steps.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/broadcast_popup.dart';
import '../widgets/ui/important_alert.dart';
import 'account_deletion_screen.dart';
import 'create_order_screen.dart';
import 'feedback_screen.dart';
import 'login_screen.dart';
import 'shop_store_screen.dart';
import 'store_hours_screen.dart';
import 'store_sales_screen.dart';
import 'store_account_screen.dart';
import 'store_billing_screen.dart';
import 'store_catalog_screen.dart';
import 'store_orders_screen.dart';
import 'store_ratings_screen.dart';
import 'support_chat_screen.dart';
import '../widgets/insurance_wallet_row.dart';

/// A store's home once its sign-up was approved: the store as customers
/// see it, the open/closed switch, its orders by stage (new ones arrive
/// live with the driver's new-order sound) and its pages as tiles
/// (docs/stores/requirements.md).
class StoreHomeScreen extends StatefulWidget {
  final UserModel user;
  final String token;
  final StoreService? service;
  final StoreOrderService? orderService;

  /// The support chat (its unread count); a test passes its own.
  final ChatService? supportService;

  /// Sends the store's reports; a test passes its own.
  final ReportService? reportService;

  /// Opens the live connection and push notifications; off in tests.
  final bool live;

  const StoreHomeScreen({
    super.key,
    required this.user,
    required this.token,
    this.service,
    this.orderService,
    this.supportService,
    this.reportService,
    this.live = true,
  });

  @override
  State<StoreHomeScreen> createState() => _StoreHomeScreenState();
}

class _StoreHomeScreenState extends State<StoreHomeScreen>
    with
        WidgetsBindingObserver,
        BroadcastPopupHost,
        ImportantAlertHost,
        LiveRefresh {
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

  /// Unread replies from support, on the header's support button.
  int _supportUnread = 0;
  ChatService? _support;
  final List<StreamSubscription<dynamic>> _subs = [];
  bool _sessionExitStarted = false;

  int _adRefreshTick = 0;

  /// Ads for the store owners (the owner, 2026-12-24): what a tap opens, on
  /// an ad or on a group message's button.
  late final ApiAdEvents _adEvents = ApiAdEvents(
    token: widget.token,
    screens: {
      'create_order': () => unawaited(_openDirectOrder()),
      'my_orders': () => unawaited(_openOrders(StoreOrderTab.newOrders)),
      'support': () => unawaited(_openSupport()),
      'notifications': () => openSwiforaNotifications(context, widget.token),
      'catalog': () => unawaited(_openCatalog()),
      'store_hours': () => unawaited(_openHours()),
      'store_sales': () => unawaited(_openSales()),
      'insurance_wallet': () => openInsuranceWallet(context, widget.token),
    },
  );

  @override
  void initState() {
    super.initState();
    AppLinkOpener.home = _adEvents.links;
    _load();
    _loadCounts();
    // The tour of this screen's buttons, once per account (the owner,
    // 2026-12-17).
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(
        AppTour.startIfNew(
          context,
          user: widget.user,
          token: widget.token,
          steps: AppTourSteps.store,
        ),
      );
    });

    // Messages the team sent to the stores while the app was closed, and
    // those that arrive while it is open: a pop-up, as on the customer's and
    // the driver's homes.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && widget.live) {
        unawaited(showPendingBroadcasts(widget.token));
      }
    });
    final socket = SocketService.instance;
    _subs.add(
      socket.onBroadcast.listen((_) {
        _loadNotifications();
        unawaited(showPendingBroadcasts(widget.token));
      }),
    );
    _subs.add(
      socket.onAdsChanged.listen((_) {
        if (mounted) setState(() => _adRefreshTick += 1);
      }),
    );
    _subs.add(socket.onStoreOrdersChanged.listen((_) => _loadCounts()));
    _subs.add(socket.onStoreOrderNew.listen((_) => _newOrderArrived()));
    _subs.add(socket.onNotificationNew.listen(_openForNotification));
    // Closed for unpaid dues, or a refused request to delete the account:
    // the red window.
    listenForImportantNotices(socket.onNotificationNew);
    _subs.add(socket.onStoreBillingChanged.listen((_) => _load()));
    // The team verified the store (or took the badge off).
    _subs.add(socket.onAccountChanged.listen((_) => _load()));
    _subs.add(socket.onSupportReply.listen((_) => _loadSupportUnread()));
    // The team blocked or deleted the store, or changed its password, or
    // the session ended: back to the sign-in screen, as customers and
    // drivers are (full-app review, 2026-12-09).
    _subs.add(socket.onAccountDeleted.listen((_) => _endSession()));
    _subs.add(socket.onSessionRevoked.listen((_) => _endSession()));
    _subs.add(
      MobileSessionFailure.instance.onRejected.listen((event) {
        if (event.belongsTo(widget.token)) _endSession();
      }),
    );
    _support =
        widget.supportService ??
        (widget.live ? ChatService(widget.token) : null);
    _loadSupportUnread();
    if (widget.live) {
      _subs.add(socket.onNotificationNew.listen((_) => _loadNotifications()));
      _subs.add(socket.onConnected.listen((_) => _loadNotifications()));
      _loadNotifications();
      WidgetsBinding.instance.addObserver(this);
      socket.connect(token: widget.token);
      unawaited(PushNotificationService.instance.start(widget.token));
      _listenToPushNotifications();
    }
  }

  @override
  void dispose() {
    if (AppLinkOpener.home == _adEvents.links) AppLinkOpener.home = null;
    for (final sub in _subs) {
      sub.cancel();
    }
    if (widget.live) WidgetsBinding.instance.removeObserver(this);
    _adEvents.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    if (!SocketService.instance.isConnected) {
      SocketService.instance.connect(token: widget.token);
    }
    unawaited(showPendingBroadcasts(widget.token));
  }

  /// Back in the app, or the live connection came back: the orders of each
  /// step, the store itself (open, frozen, verified) and support's badge.
  @override
  Future<void> refreshLive() {
    if (mounted) setState(() => _adRefreshTick += 1);
    return Future.wait([
      _loadCounts(),
      _load(silent: true),
      _loadSupportUnread(),
    ]);
  }

  @override
  AppLinkOpener get broadcastLinks => _adEvents.links;

  @override
  void onBroadcastsConfirmed() => _loadNotifications();

  /// A tap on a push opens its screen; a push while the app is open is a
  /// short message (a new order also has its sound from the live event).
  void _listenToPushNotifications() {
    final push = PushNotificationService.instance;
    _subs.add(push.onOpened.listen(_openFromPush));
    _subs.add(
      push.onForeground.listen((message) {
        if (!mounted) return;
        if (message.data['type'] == 'store_new_order') {
          // Its words come with the live event; the counts are read again
          // here too. Without a live connection the push is the only news: it
          // rings and says so.
          if (SocketService.instance.isConnected) {
            unawaited(_loadCounts());
          } else {
            unawaited(_newOrderArrived());
          }
          return;
        }
        // The live event opens it (or says it) already.
        if (SocketService.instance.isConnected &&
            (NotificationRouter.storeLiveTypes.contains(message.data['type']) ||
                importantNoticeIcons.containsKey(message.data['type']))) {
          return;
        }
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

  Future<void> _loadSupportUnread() async {
    final support = _support;
    if (support == null) return;
    try {
      final count = await support.getUnreadCount();
      if (mounted) setState(() => _supportUnread = count);
    } catch (_) {
      // Offline: the badge keeps what it showed.
    }
  }

  void _loadNotifications() {
    if (!mounted) return;
    context.read<NotificationBloc>().add(
      LoadNotifications(token: widget.token),
    );
  }

  Future<void> _openSupport() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => SupportChatScreen(token: widget.token)),
    );
    await _loadSupportUnread();
  }

  Future<void> _newOrderArrived() async {
    // Again and again until it is opened (the owner, 2026-12-18).
    NewOrderSound.playAndRepeat();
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
      // No new order left (answered elsewhere): no more ringing.
      if (counts.pending == 0) NewOrderSound.stopRepeating();
    } on StoreRequestException catch (_) {
      // The card still opens the orders, which show their own error.
    }
  }

  /// «مبيعاتي» (the owner, 2026-12-18).
  Future<void> _openSales() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            StoreSalesScreen(token: widget.token, service: _orderService),
      ),
    );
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

  /// Its working hours, from the home's hours row (the same editor as in
  /// «حسابي»).
  Future<void> _openHours() async {
    final store = _store;
    if (store == null) return;
    await Navigator.push<StoreHoursSaved>(
      context,
      MaterialPageRoute(
        builder: (_) => StoreHoursScreen(
          token: widget.token,
          initial: store.hours,
          initialAuto: store.autoOpen,
        ),
      ),
    );
    if (mounted) await _load();
  }

  /// «شوف متجرك زي الزبون» (the owner, 2026-12-22): its own page as
  /// customers see it; the note there opens «قائمتي».
  Future<void> _openMirror() => Navigator.push(
    context,
    MaterialPageRoute(
      builder: (mirror) => StoreMirrorScreen(
        token: widget.token,
        openCatalog: () {
          Navigator.pop(mirror);
          _openCatalog();
        },
      ),
    ),
  );

  Widget _mirrorCard(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    return Material(
      color: scheme.primary,
      borderRadius: BorderRadius.circular(AppRadius.xl),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        key: const Key('storeMirrorRow'),
        onTap: _openMirror,
        child: Padding(
          padding: const EdgeInsetsDirectional.all(AppSpacing.md),
          child: Row(
            children: [
              Container(
                width: 52,
                height: 52,
                decoration: BoxDecoration(
                  color: scheme.onPrimary.withValues(alpha: 0.18),
                  borderRadius: BorderRadius.circular(AppRadius.lg),
                ),
                child: Icon(
                  Icons.visibility_outlined,
                  color: scheme.onPrimary,
                  size: 28,
                ),
              ),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      t('store_mirror_open'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: scheme.onPrimary,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      t('store_mirror_open_body'),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: scheme.onPrimary.withValues(alpha: 0.9),
                      ),
                    ),
                  ],
                ),
              ),
              Icon(Icons.chevron_right, color: scheme.onPrimary),
            ],
          ),
        ),
      ),
    );
  }

  /// «قائمتي»: the store's items, prices and pictures (owner 2026-12-15).
  Future<void> _openCatalog() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreCatalogScreen(
          token: widget.token,
          sectionName: _store?.sectionName ?? '',
          storeName: _store?.name ?? '',
        ),
      ),
    );
    // A new photo or cover shows on the home card.
    if (mounted) await _load();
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

  /// The orders screen is being opened by a live notification.
  bool _openingLive = false;

  /// Something happened to an order (a new one, the customer agreed or
  /// answered the new price, the driver took or brought it...): the orders
  /// open on its tab when the store is on this screen or a list; already
  /// open, they move to the tab themselves. Over a form or a chat it is a
  /// short message with "عرض", so typing is never interrupted.
  void _openForNotification(Map<String, dynamic> data) {
    if (!mounted || _openingLive) return;
    final tab = NotificationRouter.storeOrderTabs[data['type']];
    if (tab == null) return;
    final visible = VisibleListScreen.tag;
    if (visible == 'store:orders') return;
    final onHome = ModalRoute.of(context)?.isCurrent ?? true;
    Future<void> open({bool tapped = false}) async {
      if (!mounted || _openingLive) return;
      _openingLive = true;
      try {
        await _openOrders(tab, tapped: tapped);
      } finally {
        _openingLive = false;
      }
    }

    if (onHome || visible != null) {
      unawaited(open());
      return;
    }
    // A new order has its own sound and message already.
    if (data['type'] == 'store_new_order') return;
    final text = [
      data['title']?.toString() ?? '',
      data['body']?.toString() ?? '',
    ].where((part) => part.trim().isNotEmpty).join(' — ');
    if (text.isEmpty) return;
    AppFeedback.info(
      context,
      text,
      actionLabel: AppLocalization.get(context, 'live_open_action'),
      onAction: () => unawaited(open(tapped: true)),
    );
  }

  /// «اطلب سائق» (the owner, 2026-12-17): the customer's order screen, its
  /// delivery place filled with the store's.
  Future<void> _openDirectOrder() async {
    final store = _store;
    if (store == null) return;
    // Stopped by the team: said here, before the form is filled for nothing.
    // (The server refuses it anyway.)
    final blocked = store.directOrdersBlockReason;
    if (blocked != null) {
      AppFeedback.error(
        context,
        AppLocalization.get(
          context,
          'store_direct_order_blocked',
        ).replaceAll('{reason}', blocked),
        duration: const Duration(seconds: 8),
      );
      return;
    }
    final area = LocationCatalog.localize(context, store.area);
    final lat = store.lat;
    final lng = store.lng;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider(
          create: (_) => OrderBloc(),
          child: CreateOrderScreen(
            user: widget.user,
            token: widget.token,
            storePlace: StoreOrderPlace(
              name: store.name,
              address: AppLocalization.get(
                context,
                'store_direct_order_address',
              ).replaceAll('{name}', store.name).replaceAll('{area}', area),
              point: lat != null && lng != null ? LatLng(lat, lng) : null,
              phone: store.phone,
            ),
          ),
        ),
      ),
    );
  }

  /// [tapped]: the store asked for them. A list that opens by itself has not
  /// been seen yet: it rings until the store touches it (NewOrderSeenOnTouch).
  Future<void> _openOrders(StoreOrderTab tab, {bool tapped = true}) async {
    // Its new orders opened: they stop ringing, here and from the server.
    if (tapped && tab == StoreOrderTab.newOrders) {
      NewOrderSound.seen('store_order');
    }
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreOrdersScreen(
          token: widget.token,
          initialTab: tab,
          service: _orderService,
          storeService: _service,
          onRequestDriver: _openDirectOrder,
        ),
      ),
    );
    await _loadCounts();
    // The store may have opened itself from the orders screen.
    try {
      final store = await _service.me(widget.token);
      if (mounted) setState(() => _open = store.open);
    } catch (_) {}
  }

  Future<void> _load({bool silent = false}) async {
    if (!silent) setState(() => _error = null);
    try {
      final store = await _service.me(widget.token);
      if (mounted) {
        setState(() {
          _store = store;
          if (!_saving) _open = store.open;
          _error = null;
        });
      }
    } on StoreRequestException catch (e) {
      if (mounted && !silent) setState(() => _error = e.message);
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

  /// The session is over (not the store's own choice): signs out at once.
  void _endSession() {
    if (!mounted || _sessionExitStarted) return;
    _sessionExitStarted = true;
    SocketService.instance.disconnect();
    context.read<AuthBloc>().add(LogoutEvent());
    Navigator.pushAndRemoveUntil(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (route) => false,
    );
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
  /// The store's details as the team approved them, and the password.
  Future<void> _openProfile() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreAccountScreen(
          user: widget.user,
          token: widget.token,
          store: _store,
        ),
      ),
    );
    // Its working hours may have changed there.
    if (mounted) await _load();
  }

  void _openAccountMenu() {
    showSwiforaAccountSheet(
      context,
      fullName: _store?.name ?? widget.user.fullName,
      accountVerified: _store?.verified ?? widget.user.accountVerified,
      onProfile: _openProfile,
      onAppTour: () => AppTour.show(context, steps: AppTourSteps.store),
      onFeedback: () => Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => FeedbackScreen(token: widget.token)),
      ),
      onLogout: _logout,
      // A store can ask for its account to be deleted too (Google Play).
      onDeleteAccount: () => Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) =>
              AccountDeletionScreen(token: widget.token, role: 'store'),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    // Like the customer's and the driver's homes (the owner, 2026-12-08):
    // notifications, support and reports at the top, the bar at the bottom.
    return Scaffold(
      bottomNavigationBar: SwiforaBottomNav(
        items: [
          const SwiforaNavItem(
            icon: Icons.home_outlined,
            selectedIcon: Icons.home_rounded,
            labelKey: 'nav_home',
          ),
          SwiforaNavItem(
            icon: Icons.receipt_long_outlined,
            selectedIcon: Icons.receipt_long,
            labelKey: 'nav_store_orders',
            onTap: () => _openOrders(StoreOrderTab.newOrders),
          ),
          SwiforaNavItem(
            icon: Icons.notifications_none_rounded,
            selectedIcon: Icons.notifications,
            labelKey: 'nav_notifications',
            onTap: () => openSwiforaNotifications(context, widget.token),
          ),
          SwiforaNavItem(
            icon: Icons.person_outline,
            selectedIcon: Icons.person,
            labelKey: 'nav_account',
            onTap: _openAccountMenu,
          ),
        ],
      ),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _header(BuildContext context) => SwiforaHeader(
    actions: [
      SwiforaNotificationButton(token: widget.token),
      SwiforaHeaderAction(
        key: const Key('storeSupportButton'),
        icon: Icons.headset_mic_outlined,
        tooltip: AppLocalization.get(context, 'contact_support'),
        badgeCount: _supportUnread,
        onPressed: _openSupport,
      ),
      SwiforaHeaderAction(
        key: const Key('storeReportButton'),
        icon: Icons.report_outlined,
        tooltip: AppLocalization.get(context, 'store_report_title'),
        onPressed: () => showStoreReportChooser(
          context,
          token: widget.token,
          service: widget.reportService,
        ),
      ),
    ],
  );

  /// The store at a glance (owner decision 2026-12-08): the store as
  /// customers see it, the open switch, new orders when there are any, the
  /// orders by stage, then the store's pages as tiles.
  Widget _body(BuildContext context) {
    final store = _store;
    if (store == null) {
      return Column(
        children: [
          Padding(
            padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
            child: _header(context),
          ),
          Expanded(
            child: _error != null && _store == null
                ? AppErrorState(message: _error!, onRetry: _load)
                : const AppLoadingState(),
          ),
        ],
      );
    }

    final newCount = _counts?.pending ?? 0;
    return RefreshIndicator(
      onRefresh: () {
        setState(() => _adRefreshTick += 1);
        return Future.wait([_load(), _loadCounts(), _loadSupportUnread()]);
      },
      child: ListView(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        children: [
          DemoSwitchBar(user: widget.user, token: widget.token),
          _header(context),
          // Until the sign-up email's link is opened.
          EmailVerificationNotice(user: widget.user, token: widget.token),
          const SizedBox(height: AppSpacing.md),
          // A new order rings (the owner, 2026-12-18): above the store.
          NewOrderRingCard(
            titleKey: 'new_order_ring_store',
            ringKind: 'store_order',
            onOpen: () => _openOrders(StoreOrderTab.newOrders),
          ),
          const SizedBox(height: AppSpacing.md),
          _storeCard(context, store),
          const SizedBox(height: AppSpacing.md),
          if (store.billing.due) ...[
            StoreBillingNotice(billing: store.billing, onTap: _openBilling),
            const SizedBox(height: AppSpacing.md),
          ],
          if (newCount > 0) ...[
            _newOrdersAlert(context, newCount),
            const SizedBox(height: AppSpacing.sm),
          ],
          _ordersCounts(context),
          // After what the store works with (the switch, new orders and their
          // counts), so they stay on a small phone's first screen. No ads, no
          // room taken.
          if (widget.live)
            AdBannerCarousel(
              token: widget.token,
              refreshTick: _adRefreshTick,
              events: _adEvents,
            ),
          const SizedBox(height: AppSpacing.md),
          if ((_counts?.monthOrders ?? 0) > 0) ...[
            _monthCard(context, _counts!),
            const SizedBox(height: AppSpacing.md),
          ],
          _mirrorCard(context),
          const SizedBox(height: AppSpacing.md),
          _pages(context, store),
          // Last on the home (the owner, 2026-12-18).
          const SizedBox(height: AppSpacing.md),
          InsuranceWalletRow(token: widget.token),
        ],
      ),
    );
  }

  /// The store as customers see its page, «٣ب» (the owner, 2026-12-17):
  /// its cover and photo (the new ones while the team reviews them;
  /// «تغيير الصور» opens «قائمتي»), name, section and place, ID; then rows:
  /// open for orders with its switch, today's hours («تعديل» opens the
  /// editor), and the rating («التقييمات» opens them).
  Widget _storeCard(BuildContext context, StoreProfile store) {
    String t(String key) => AppLocalization.get(context, key);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: scheme.onSurfaceVariant,
    );
    final titleStyle = theme.textTheme.titleSmall?.copyWith(
      fontWeight: FontWeight.w800,
    );
    final place = [
      LocationCatalog.localize(context, store.governorate),
      LocationCatalog.localize(context, store.area),
    ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');
    final open = _open ?? store.open;
    final pending =
        store.logo.pendingUrl.isNotEmpty || store.cover.pendingUrl.isNotEmpty;
    final hours = store.hours;
    final today = hours == null
        ? const <StoreHoursRange>[]
        : hours.week[storeTodayIndex(DateTime.now())];
    final success = appToneStyle(context, AppTone.success).solid;
    final none = store.rating.count == 0;

    return StoreProfileCard(
      key: const Key('storeHomeCard'),
      cardKey: const Key('storeHomeInfoCard'),
      nameKey: const Key('storeHomeName'),
      sectionName: store.sectionName,
      coverUrl: store.cover.shown,
      logoUrl: store.logo.shown,
      name: store.name,
      verified: store.verified,
      details: [
        store.sectionName,
        place,
      ].where((part) => part.isNotEmpty).join(' · '),
      publicId: store.publicId,
      onCoverTap: _openCatalog,
      coverTapLabel: t('store_home_pictures_change'),
      coverBadge: Material(
        color: const Color(0x8C000000),
        shape: const StadiumBorder(),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: const Key('storeHomeBanner'),
          onTap: _openCatalog,
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: AppSpacing.sm,
              vertical: AppSpacing.xxs + 2,
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(
                  Icons.photo_camera_outlined,
                  size: 16,
                  color: Colors.white,
                ),
                const SizedBox(width: AppSpacing.xxs),
                Text(
                  t('store_home_pictures_button'),
                  style: theme.textTheme.labelMedium?.copyWith(
                    color: Colors.white,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
      note: pending || store.description.isNotEmpty
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (pending)
                  Row(
                    key: const Key('storeHomePicturesPending'),
                    children: [
                      Icon(
                        Icons.hourglass_top_outlined,
                        size: 16,
                        color: scheme.onSurfaceVariant,
                      ),
                      const SizedBox(width: AppSpacing.xxs),
                      Expanded(
                        child: Text(
                          t('store_home_pictures_pending'),
                          style: muted,
                        ),
                      ),
                    ],
                  ),
                if (pending && store.description.isNotEmpty)
                  const SizedBox(height: AppSpacing.xs),
                if (store.description.isNotEmpty)
                  Text(
                    store.description,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                  ),
              ],
            )
          : null,
      rows: [
        // Open or closed for orders; the row and the switch both change it.
        StoreInfoRow(
          key: const Key('storeOpenSwitch'),
          icon: open ? Icons.storefront : Icons.storefront_outlined,
          tone: open ? AppTone.success : AppTone.neutral,
          title: Row(
            children: [
              if (open) ...[
                Container(
                  width: 9,
                  height: 9,
                  decoration: BoxDecoration(
                    color: success,
                    shape: BoxShape.circle,
                    boxShadow: [
                      BoxShadow(
                        color: success.withValues(alpha: 0.25),
                        spreadRadius: 3,
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: AppSpacing.xs),
              ],
              Flexible(child: Text(t('store_open_switch'), style: titleStyle)),
            ],
          ),
          subtitle: Text(t(open ? 'store_open_on' : 'store_open_off')),
          trailing: Switch(value: open, onChanged: _saving ? null : _setOpen),
          onTap: _saving ? null : () => _setOpen(!open),
        ),
        StoreInfoRow(
          key: const Key('storeHomeHours'),
          icon: Icons.schedule_rounded,
          tone: AppTone.primary,
          title: Text(
            hours == null
                ? '${t('store_hours_title')}: ${t('store_hours_not_set')}'
                : t(
                    'shop_today_hours',
                  ).replaceAll('{hours}', storeDayHoursText(context, today)),
            style: titleStyle,
          ),
          subtitle: Text(
            t(
              hours == null
                  ? 'store_hours_account_hint'
                  : store.autoOpen
                  ? 'store_hours_auto_hint'
                  : 'store_hours_account_hint',
            ),
          ),
          action: t('store_home_edit'),
          onTap: _openHours,
        ),
        StoreInfoRow(
          key: const Key('storeHomeRating'),
          icon: Icons.star_rounded,
          tone: AppTone.warning,
          title: none
              ? Text(t('store_rating_none'), style: titleStyle)
              : StoreRatingLine(rating: store.rating),
          subtitle: none
              ? Text(t('shop_rating_none_hint'))
              : StoreRatingStars(value: store.rating.average.round()),
          action: t('store_home_ratings_link'),
          onTap: none ? null : _openRatings,
        ),
      ],
    );
  }

  /// New orders waiting for a price: the one thing to do first.
  Widget _newOrdersAlert(BuildContext context, int count) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.warning);
    final title = AppLocalization.get(
      context,
      'store_home_new_alert',
    ).replaceAll('{n}', '$count');
    final body = AppLocalization.get(context, 'store_home_new_alert_body');
    void open() => _openOrders(StoreOrderTab.newOrders);
    return Semantics(
      button: true,
      label: '$title. $body',
      excludeSemantics: true,
      onTap: open,
      child: SwiforaCard(
        key: const Key('storeNewOrdersAlert'),
        color: tone.background,
        borderColor: tone.border,
        onTap: open,
        padding: const EdgeInsetsDirectional.all(AppSpacing.md),
        child: Row(
          children: [
            Icon(
              Icons.notifications_active_outlined,
              size: 30,
              color: tone.foreground,
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                      color: tone.foreground,
                    ),
                  ),
                  Text(
                    body,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: tone.foreground,
                    ),
                  ),
                ],
              ),
            ),
            Icon(
              Icons.arrow_forward_ios_rounded,
              size: 16,
              color: tone.foreground,
            ),
          ],
        ),
      ),
    );
  }

  /// The orders by stage, each opening its list: new ones (with those
  /// waiting for the customer under them), being prepared, with the driver.
  Widget _ordersCounts(BuildContext context) {
    final counts = _counts;
    String count(String key, int n) =>
        AppLocalization.get(context, key).replaceAll('{n}', '$n');
    final newCount = counts?.pending ?? 0;
    final priced = counts?.priced ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // The three stages in one strip, split by thin lines (approved
        // «واضح وكبير», 2026-12-15).
        SwiforaCard(
          padding: EdgeInsets.zero,
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(
                  child: _OrdersCountTile(
                    tapKey: const Key('storeNewOrdersRow'),
                    title: AppLocalization.get(context, 'store_orders_tab_new'),
                    value: counts?.pending,
                    label: count('store_orders_new_count', newCount),
                    emphasized: newCount > 0,
                    onTap: () => _openOrders(StoreOrderTab.newOrders),
                  ),
                ),
                const VerticalDivider(width: 1, thickness: 1),
                Expanded(
                  child: _OrdersCountTile(
                    tapKey: const Key('storePreparingOrdersRow'),
                    title: AppLocalization.get(
                      context,
                      'store_orders_tab_preparing',
                    ),
                    value: counts?.preparing,
                    label: count(
                      'store_orders_preparing_count',
                      counts?.preparing ?? 0,
                    ),
                    onTap: () => _openOrders(StoreOrderTab.preparing),
                  ),
                ),
                const VerticalDivider(width: 1, thickness: 1),
                Expanded(
                  child: _OrdersCountTile(
                    tapKey: const Key('storeWithDriverOrdersRow'),
                    title: AppLocalization.get(
                      context,
                      'store_orders_tab_with_driver',
                    ),
                    value: counts?.withDriver,
                    label: count(
                      'store_orders_with_driver_count',
                      counts?.withDriver ?? 0,
                    ),
                    onTap: () => _openOrders(StoreOrderTab.withDriver),
                  ),
                ),
              ],
            ),
          ),
        ),
        if (priced > 0) ...[
          const SizedBox(height: AppSpacing.xs),
          Text(
            count('store_orders_waiting_count', priced),
            key: const Key('storeWaitingCount'),
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ],
        // «استلام من المحل»: ready orders waiting for the customer to come;
        // only while there are any, and it opens their tab.
        if ((counts?.pickup ?? 0) > 0) ...[
          const SizedBox(height: AppSpacing.xs),
          TextButton.icon(
            key: const Key('storePickupOrdersRow'),
            style: TextButton.styleFrom(
              minimumSize: const Size(
                AppSizes.minTouchTarget,
                AppSizes.minTouchTarget,
              ),
            ),
            onPressed: () => _openOrders(StoreOrderTab.pickup),
            icon: const Icon(Icons.storefront_outlined, size: AppSizes.iconSm),
            label: Text(count('store_pickup_waiting_count', counts!.pickup)),
          ),
        ],
      ],
    );
  }

  /// This month (owner 2026-12-15): the orders customers agreed to, their
  /// goods, and the items of its list ordered most.
  Widget _monthCard(BuildContext context, StoreOrderList counts) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final top = counts.topItems.where((row) => row.name.isNotEmpty).toList();
    return SwiforaCard(
      key: const Key('storeMonthCard'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(t('store_month_title'), style: theme.textTheme.titleMedium),
          const SizedBox(height: AppSpacing.xs),
          Text(
            t('store_month_figures')
                .replaceAll('{n}', '${counts.monthOrders}')
                .replaceAll('{amount}', moneyNumber(counts.monthSales)),
            key: const Key('storeMonthFigures'),
            style: theme.textTheme.headlineSmall?.copyWith(
              fontWeight: FontWeight.w800,
            ),
          ),
          if (top.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.sm),
            Text(
              '${t('store_month_top')}: ${top.map((row) => '${row.name} (${row.quantity})').join('، ')}',
              key: const Key('storeMonthTop'),
              style: theme.textTheme.bodyMedium,
            ),
          ],
        ],
      ),
    );
  }

  /// The store's pages, two by two: past orders, ratings, the account with
  /// the platform, and the store's details with the password.
  Widget _pages(BuildContext context, StoreProfile store) {
    final rating = store.rating.count == 0
        ? AppLocalization.get(context, 'store_rating_none')
        : '${store.rating.average.toStringAsFixed(1)} ★ · ${AppLocalization.get(context, 'store_rating_count').replaceAll('{n}', '${store.rating.count}')}';
    final billing = store.billing.payableNow >= 1
        ? AppLocalization.get(
            context,
            'store_billing_owed_short',
          ).replaceAll('{amount}', moneyNumber(store.billing.owed))
        : storeBillingPlanText(context, store.billing);

    // The pages as rows of one list (approved «واضح وكبير», 2026-12-15).
    return SwiforaCard(
      padding: const EdgeInsetsDirectional.symmetric(horizontal: AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _PageTile(
            tapKey: const Key('storeCatalogRow'),
            icon: Icons.menu_book_outlined,
            tone: AppTone.primary,
            title: AppLocalization.get(context, 'store_catalog_title'),
            subtitle: AppLocalization.get(context, 'store_catalog_home_body'),
            onTap: _openCatalog,
          ),
          const Divider(height: 1),
          _PageTile(
            tapKey: const Key('storeSalesRow'),
            icon: Icons.bar_chart_rounded,
            tone: AppTone.accent,
            title: AppLocalization.get(context, 'store_sales_title'),
            subtitle: AppLocalization.get(context, 'store_sales_row_body'),
            onTap: _openSales,
          ),
          const Divider(height: 1),
          _PageTile(
            tapKey: const Key('storeDirectOrderRow'),
            icon: Icons.delivery_dining_outlined,
            tone: store.directOrdersBlockReason == null
                ? AppTone.accent
                : AppTone.neutral,
            title: AppLocalization.get(context, 'store_direct_order_row'),
            subtitle: AppLocalization.get(
              context,
              store.directOrdersBlockReason == null
                  ? 'store_direct_order_row_body'
                  : 'store_direct_order_blocked_row',
            ),
            onTap: _openDirectOrder,
          ),
          const Divider(height: 1),
          _PageTile(
            tapKey: const Key('storePastOrdersRow'),
            icon: Icons.history,
            tone: AppTone.neutral,
            title: AppLocalization.get(context, 'store_home_past_orders'),
            onTap: () => _openOrders(StoreOrderTab.past),
          ),
          const Divider(height: 1),
          _PageTile(
            tapKey: const Key('storeRatingsRow'),
            icon: Icons.star_outline_rounded,
            tone: AppTone.warning,
            title: AppLocalization.get(context, 'store_ratings_title'),
            subtitle: rating,
            onTap: _openRatings,
          ),
          const Divider(height: 1),
          _PageTile(
            tapKey: const Key('storeBillingRow'),
            icon: Icons.account_balance_wallet_outlined,
            tone: store.billing.frozen
                ? AppTone.danger
                : store.billing.due
                ? AppTone.warning
                : AppTone.primary,
            emphasized: store.billing.due,
            title: AppLocalization.get(context, 'store_billing_title'),
            subtitle: billing,
            onTap: _openBilling,
          ),
          const Divider(height: 1),
          _PageTile(
            tapKey: const Key('storeInfoTile'),
            icon: Icons.storefront_outlined,
            tone: AppTone.primary,
            title: AppLocalization.get(context, 'store_home_info'),
            subtitle: AppLocalization.get(context, 'store_home_info_body'),
            onTap: _openProfile,
          ),
        ],
      ),
    );
  }
}

/// One stage of the store's orders: how many, in large figures, and its
/// name; tapping it opens that list.
class _OrdersCountTile extends StatelessWidget {
  final Key tapKey;
  final String title;

  /// Null while the counts load.
  final int? value;

  /// Read out in place of the figure and the name.
  final String label;
  final bool emphasized;
  final VoidCallback onTap;

  const _OrdersCountTile({
    required this.tapKey,
    required this.title,
    required this.value,
    required this.label,
    required this.onTap,
    this.emphasized = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final tone = appToneStyle(context, AppTone.warning);
    return Semantics(
      button: true,
      label: value == null ? title : label,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: emphasized ? tone.background : Colors.transparent,
        child: InkWell(
          key: tapKey,
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: AppSpacing.xs,
              vertical: AppSpacing.md,
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  value == null ? '–' : '$value',
                  style: theme.textTheme.headlineLarge?.copyWith(
                    color: emphasized ? tone.foreground : scheme.primary,
                  ),
                ),
                const SizedBox(height: AppSpacing.xxs),
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: emphasized
                        ? tone.foreground
                        : scheme.onSurfaceVariant,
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

/// One of the store's pages as a tile: an icon in its tone, the page's
/// name and a line about it.
class _PageTile extends StatelessWidget {
  final Key tapKey;
  final IconData icon;
  final AppTone tone;
  final String title;
  final String? subtitle;
  final bool emphasized;
  final VoidCallback onTap;

  const _PageTile({
    required this.tapKey,
    required this.icon,
    required this.tone,
    required this.title,
    required this.onTap,
    this.subtitle,
    this.emphasized = false,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final style = appToneStyle(context, tone);
    final line = subtitle ?? '';
    final hasLine = line.isNotEmpty;
    return Semantics(
      button: true,
      label: hasLine ? '$title, $line' : title,
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        key: tapKey,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsetsDirectional.symmetric(
            vertical: AppSpacing.md,
          ),
          child: Row(
            children: [
              SwiforaIconTile(icon: icon, tone: tone, size: 48),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleMedium,
                    ),
                    if (hasLine) ...[
                      const SizedBox(height: AppSpacing.xxs),
                      Text(
                        line,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        // Money owed shows in its tone (gold, red).
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: emphasized ? style.foreground : null,
                          fontWeight: emphasized ? FontWeight.w800 : null,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              Icon(
                Icons.chevron_right,
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

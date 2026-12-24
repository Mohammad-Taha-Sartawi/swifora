import 'dart:async';
import '../services/poll_gate.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../bloc/app/app_bloc.dart';
import '../bloc/auth/auth_bloc.dart';
import '../bloc/auth/auth_event.dart';
import '../bloc/order/order_bloc.dart';
import '../bloc/offer/offer_bloc.dart';
import '../bloc/notification/notification_bloc.dart';
import '../bloc/notification/notification_event.dart';
import '../bloc/notification/notification_state.dart';
import '../models/user_model.dart';
import '../widgets/demo_switch_bar.dart';
import '../services/auth_service.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../services/localization_service.dart';
import '../services/location_catalog.dart';
import '../services/location_service.dart';
import '../services/order_service.dart';
import '../services/user_service.dart';
import '../widgets/away_drivers_card.dart';
import '../widgets/email_verification_notice.dart';
import '../services/notification_router.dart';
import '../services/push_notification_service.dart';
import '../services/support_chat_service.dart';
import '../widgets/ui/ad_banner_carousel.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/brand/swifora_brand.dart';
import 'shop_store_screen.dart';
import '../widgets/ui/broadcast_popup.dart';
import '../widgets/ui/important_alert.dart';
import '../widgets/brand/swifora_home_chrome.dart';
import '../widgets/ui/app_tour.dart';
import '../widgets/ui/app_tour_steps.dart';
import '../services/ad_repository.dart';
import '../services/app_link_opener.dart';
import 'create_order_screen.dart';
import 'my_orders_screen.dart';
import 'order_offers_screen.dart';
import 'login_screen.dart';
import '../widgets/store_report.dart';
import 'profile_screen.dart';
import 'support_chat_screen.dart';
import '../services/socket_service.dart';
import '../services/mobile_session_failure.dart';
import '../services/list_screen_navigation.dart';
import '../widgets/ui/verified_badge.dart';
import '../services/store_order_service.dart';
import '../services/error_text.dart';
import '../services/store_service.dart';
import '../services/store_catalog_service.dart';
import '../widgets/store_deal_parts.dart';
import 'store_deals_screen.dart';
import 'account_deletion_screen.dart';
import 'shop_sections_screen.dart';
import 'store_order_screen.dart';
import 'feedback_screen.dart';
import '../widgets/customer_home_parts.dart';
import '../widgets/driver_home_parts.dart';
import '../widgets/order_card_parts.dart';
import 'insurance_wallet_screen.dart';
import 'order_tracking_screen.dart';
import '../services/app_features.dart';
import '../widgets/ui/feature_on.dart';

class HomeScreen extends StatefulWidget {
  final UserModel user;
  final String role;
  final String token;

  /// The stores (تسوّق) and orders from them; replaced in tests.
  final StoreService? storeService;
  final StoreOrderService? storeOrderService;

  /// «خصومات وعروض المتاجر» (2026-12-17); replaced in tests.
  final StoreCatalogService? catalogService;

  const HomeScreen({
    super.key,
    required this.user,
    required this.role,
    required this.token,
    this.storeService,
    this.storeOrderService,
    this.catalogService,
  });
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen>
    with WidgetsBindingObserver, BroadcastPopupHost, ImportantAlertHost {
  final OrderService _orderService = OrderService();
  Timer? _notifTimer;
  final PollGate _poll = PollGate();

  /// The customer's own orders under way, by what they wait for: a driver
  /// to answer, the customer to choose a price, the driver to start, and
  /// the driver to arrive.
  List<Map<String, dynamic>> _waitingOrders = const [];
  List<Map<String, dynamic>> _offeredOrders = const [];
  List<Map<String, dynamic>> _takenOrders = const [];
  List<Map<String, dynamic>> _onTheWayOrders = const [];
  int? _availableDriversCount;

  /// The store sections while the stores are on; the تسوّق card shows only
  /// when there is at least one.
  late final StoreService _storeService = widget.storeService ?? StoreService();
  List<StoreSection> _shopSections = const [];

  /// The offers in the customer's governorate: the row under تسوّق shows
  /// while there is one (the owner, 2026-12-17).
  late final StoreCatalogService _catalogService =
      widget.catalogService ?? StoreCatalogService();
  StoreDeals _deals = const StoreDeals();
  StreamSubscription<void>? _dealsSub;

  /// «متاجري المفضلة» (the owner, 2026-12-18): shown while there is one.
  List<ShopStore> _favoriteStores = const [];

  /// The customer's orders from stores: "طلباتي من المتاجر" shows while
  /// there is one.
  late final StoreOrderService _storeOrderService =
      widget.storeOrderService ?? StoreOrderService();
  List<StoreOrderItem> _storeOrders = const [];
  StreamSubscription<void>? _storeOrdersSub;
  // Drivers of the customer's governorate who are in other governorates.
  AwayDriversSummary? _awayDrivers;
  final UserService _userService = UserService();
  int _supportUnreadCount = 0;
  int _adRefreshTick = 0;
  late final ApiAdEvents _adEvents;
  late ChatService _supportChatService;
  StreamSubscription? _newOfferSub;
  StreamSubscription? _deliveryConfirmationSub;
  StreamSubscription? _offerCancelledSub;
  StreamSubscription? _offerWithdrawnSub;
  StreamSubscription? _socketConnectedSub;
  StreamSubscription? _orderStatusSub;
  StreamSubscription? _offerAcceptedSub;
  StreamSubscription? _broadcastSub;
  final List<StreamSubscription> _liveSubs = [];
  StreamSubscription? _accountDeletedSub;
  StreamSubscription? _sessionRevokedSub;
  StreamSubscription? _httpSessionRejectedSub;
  StreamSubscription? _supportReplySub;
  bool _sessionExitStarted = false;
  late UserModel _user = widget.user;
  final Set<String> _openingOffersOrderIds = {};
  bool _openingInProgressOrders = false;

  @override
  void initState() {
    super.initState();
    // The tour of this screen's buttons, once per account (the owner,
    // 2026-12-17).
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(
        AppTour.startIfNew(
          context,
          user: widget.user,
          token: widget.token,
          steps: AppTourSteps.customer,
        ),
      );
    });
    // Messages sent from the dashboard while the app was closed.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(showPendingBroadcasts(widget.token));
    });
    // Ad banner: views/taps go to the dashboard's tracking tab; a tap opens
    // the screen or web page chosen in the dashboard.
    _adEvents = ApiAdEvents(
      token: widget.token,
      screens: {
        'create_order': _openCreateOrder,
        'my_orders': _openOrdersReport,
        'support': () => unawaited(_openSupport()),
        'notifications': () =>
            unawaited(openSwiforaNotifications(context, widget.token)),
        'shop': _openShop,
        'deals': () => unawaited(_openDeals()),
        'insurance_wallet': _openInsuranceWallet,
      },
      openStore: (storeId) => unawaited(_openAdStore(storeId)),
    );
    AppLinkOpener.home = _adEvents.links;
    WidgetsBinding.instance.addObserver(this);

    _httpSessionRejectedSub = MobileSessionFailure.instance.onRejected.listen((
      event,
    ) {
      if (!event.belongsTo(widget.token)) {
        return;
      }

      _endSession();
    });

    LocationCatalog.warmUp();
    // Asked here, not when the app starts (the owner, 2026-12-18).
    LocationService.syncToBackend(widget.token, ask: true);

    SocketService.instance.connect(token: widget.token);
    unawaited(PushNotificationService.instance.start(widget.token));
    _listenToPushNotifications();

    _socketConnectedSub = SocketService.instance.onConnected.listen((_) {
      if (!mounted) return;
      _loadOrderCounts();
      _loadShop();
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );
    });

    context.read<NotificationBloc>().add(
      LoadNotifications(token: widget.token),
    );

    _loadOrderCounts();
    _loadAvailableDriversCount();
    _loadShop();
    // The owner turned the offers or the favourites off or on.
    AppFeatures.instance.off.addListener(_loadShop);
    // An offer started or ended, a store opened or closed: seen at once.
    _dealsSub = SocketService.instance.onStoreMenuChanged.listen(
      (_) => _loadDeals(),
    );
    _storeOrdersSub = SocketService.instance.onStoreOrdersChanged.listen(
      (_) => _loadStoreOrders(),
    );
    _supportChatService = ChatService(widget.token);
    _loadSupportUnreadCount();
    _supportReplySub = SocketService.instance.onSupportReply.listen((_) {
      _loadSupportUnreadCount();
    });

    _notifTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (!_poll.shouldRun(context)) return;
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );
      _loadSupportUnreadCount();
      _loadOrderCounts();
      _loadAvailableDriversCount();
    });

    _newOfferSub = SocketService.instance.onNewOffer.listen((data) {
      if (!mounted) return;
      _loadOrderCounts();

      final orderId = data['orderId']?.toString();
      if (orderId != null && orderId.isNotEmpty) {
        unawaited(_openOffersForIncomingOffer(orderId));
      }
    });

    _deliveryConfirmationSub = SocketService
        .instance
        .onDeliveryConfirmationRequested
        .listen((_) {
          if (!mounted) return;
          _loadOrderCounts();
          context.read<NotificationBloc>().add(
            LoadNotifications(token: widget.token),
          );
          unawaited(_openDeliveryConfirmation());
        });

    _offerWithdrawnSub = SocketService.instance.onOfferWithdrawn.listen((_) {
      if (mounted) _loadOrderCounts();
    });

    _offerCancelledSub = SocketService.instance.onOfferCancelled.listen((data) {
      if (!mounted) return;
      _loadOrderCounts();
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );
      // The driver took another order: show that order's offers, where the
      // customer can resend it to another available driver. When the offers
      // screen cannot open here (a form is on top), say it in a message.
      final orderId = data['orderId']?.toString() ?? '';
      if (orderId.isNotEmpty && _canOpenForLiveEvent({'offers:$orderId'})) {
        unawaited(_openOffersForIncomingOffer(orderId));
      } else if (VisibleListScreen.tag != 'offers:$orderId') {
        AppFeedback.warning(
          context,
          AppLocalization.get(context, 'driver_taken_notification_body'),
        );
      }
    });

    _orderStatusSub = SocketService.instance.onOrderStatusChanged.listen((
      data,
    ) {
      if (!mounted) return;
      _loadOrderCounts();
      // The driver pressed "start delivery": show the in-progress orders.
      if (data['status']?.toString() == 'fulfilling') {
        unawaited(_openInProgressForLiveEvent());
      }
    });

    _offerAcceptedSub = SocketService.instance.onOfferAccepted.listen((data) {
      if (!mounted) return;
      _loadOrderCounts();
    });

    // Live changes made elsewhere (mostly in the dashboard).
    _liveSubs.addAll([
      SocketService.instance.onAdsChanged.listen((_) {
        if (mounted) setState(() => _adRefreshTick += 1);
      }),
      SocketService.instance.onDriversChanged.listen((_) {
        if (mounted) _loadAvailableDriversCount();
      }),
      SocketService.instance.onAccountChanged.listen((_) {
        if (mounted) unawaited(_refreshCurrentUser());
      }),
      // A store priced the order, changed its price, refused it, or it is
      // ready: its screen opens by itself, as a new offer does.
      SocketService.instance.onNotificationNew.listen(_openForNotification),
    ]);
    // A refused request to delete the account: the red window.
    listenForImportantNotices(SocketService.instance.onNotificationNew);

    _broadcastSub = SocketService.instance.onBroadcast.listen((_) {
      if (!mounted) return;
      // A message from the dashboard: refresh the list and show it as a
      // pop-up (it stays pinned in the notifications for 72 hours). It does
      // not touch the support-chat unread counter.
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );
      unawaited(showPendingBroadcasts(widget.token));
    });

    _accountDeletedSub = SocketService.instance.onAccountDeleted.listen((_) {
      _endSession();
    });

    _sessionRevokedSub = SocketService.instance.onSessionRevoked.listen((_) {
      _endSession();
    });
  }

  /// Live events open a screen only while the customer is on the home
  /// screen or looking at a list screen, never over a form (create order,
  /// profile, chat) or a dialog, and never when that screen is already the
  /// one on top ([alreadyShowing]).
  bool _canOpenForLiveEvent(Set<String> alreadyShowing) {
    // A dashboard message is on screen: do not cover it.
    if (isBroadcastDialogShowing) return false;
    if (!mounted) return false;
    final visibleList = VisibleListScreen.tag;
    if (visibleList != null && alreadyShowing.contains(visibleList)) {
      return false;
    }
    final route = ModalRoute.of(context);
    final onHome = route == null || route.isCurrent;
    return onHome || visibleList != null;
  }

  Future<void> _openOffersForIncomingOffer(String orderId) async {
    if (!mounted ||
        orderId.isEmpty ||
        _openingOffersOrderIds.contains(orderId)) {
      return;
    }

    // The offers screen of this order live-refreshes when it is already open.
    if (!_canOpenForLiveEvent({'offers:$orderId'})) return;

    _openingOffersOrderIds.add(orderId);
    try {
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => BlocProvider(
            create: (_) => OfferBloc(),
            child: OrderOffersScreen(token: widget.token, orderId: orderId),
          ),
        ),
      );
    } finally {
      _openingOffersOrderIds.remove(orderId);
      if (mounted) {
        _loadOrderCounts();
      }
    }
  }

  /// The screens a live notification is opening now (not twice at once).
  final Set<String> _openingLiveTags = {};

  /// A live notification about a store order: its screen opens on the home
  /// screen or over a list; over a form or a chat it is a short message
  /// with "عرض", so typing is never interrupted. Already on that screen,
  /// the screen reloads itself.
  void _openForNotification(Map<String, dynamic> notice) {
    if (!mounted) return;
    final type = notice['type']?.toString() ?? '';
    final orderId = notice['orderId']?.toString() ?? '';
    if (orderId.isEmpty ||
        !NotificationRouter.customerLiveTypes.contains(type)) {
      return;
    }
    final tag = NotificationRouter.liveTagFor(type, orderId);
    if (VisibleListScreen.tag == tag || _openingLiveTags.contains(tag)) return;
    Future<void> open() async {
      final page = NotificationRouter.pageFor(
        type: type,
        orderId: orderId,
        token: widget.token,
      );
      if (page == null || !mounted) return;
      _openingLiveTags.add(tag);
      try {
        await Navigator.push(context, MaterialPageRoute(builder: (_) => page));
      } finally {
        _openingLiveTags.remove(tag);
      }
    }

    if (_canOpenForLiveEvent({tag})) {
      unawaited(open());
      return;
    }
    final text = [
      notice['title']?.toString() ?? '',
      notice['body']?.toString() ?? '',
    ].where((part) => part.trim().isNotEmpty).join(' — ');
    if (text.isEmpty) return;
    AppFeedback.info(
      context,
      text,
      actionLabel: AppLocalization.get(context, 'live_open_action'),
      onAction: () => unawaited(open()),
    );
  }

  /// Delivery started, or the driver asks the customer to confirm delivery:
  /// open the in-progress orders (where the confirmation button is).
  Future<void> _openDeliveryConfirmation() => _openInProgressForLiveEvent();

  Future<void> _openInProgressForLiveEvent() async {
    if (!mounted || _openingInProgressOrders) return;
    if (!_canOpenForLiveEvent(const {
      'orders:accepted,fulfilling',
      'orders:fulfilling',
    })) {
      return;
    }

    _openingInProgressOrders = true;
    try {
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => MyOrdersScreen(
            token: widget.token,
            statuses: const {'accepted', 'fulfilling'},
            titleKey: 'in_progress_orders_btn',
          ),
        ),
      );
    } finally {
      _openingInProgressOrders = false;
      if (mounted) {
        _loadOrderCounts();
      }
    }
  }

  Future<void> _loadOrderCounts() async {
    try {
      final orders = await _orderService.getMyOrders(widget.token);

      if (!mounted) {
        return;
      }

      List<Map<String, dynamic>> having(String status) => [
        for (final order in orders)
          if (order['status']?.toString() == status) order,
      ];

      setState(() {
        _waitingOrders = having('pending');
        _offeredOrders = having('offered');
        _takenOrders = having('accepted');
        _onTheWayOrders = having('fulfilling');
      });
    } catch (_) {}
  }

  Future<void> _loadSupportUnreadCount() async {
    try {
      final count = await _supportChatService.getUnreadCount();

      if (!mounted) {
        return;
      }

      setState(() => _supportUnreadCount = count);
    } catch (_) {}
  }

  /// Everything of the stores on this screen: at start, and again when the
  /// app or the live connection comes back.
  void _loadShop() {
    unawaited(_loadShopSections());
    unawaited(_loadDeals());
    unawaited(_loadFavoriteStores());
    unawaited(_loadStoreOrders());
  }

  Future<void> _loadShopSections() async {
    try {
      final sections = await _storeService.sections();
      if (mounted) setState(() => _shopSections = sections);
    } catch (_) {
      // Offline: the تسوّق row keeps what it showed; loaded again on resume
      // and on reconnect.
    }
  }

  Future<void> _loadDeals() async {
    try {
      final deals = await _catalogService.deals(
        widget.token,
        governorate: _user.governorate,
      );
      if (mounted) setState(() => _deals = deals);
    } catch (_) {
      // Offline or an older server: the row keeps what it showed.
    }
  }

  Future<void> _loadFavoriteStores() async {
    try {
      final stores = await _storeService.favorites(widget.token);
      if (mounted) setState(() => _favoriteStores = stores);
    } catch (_) {
      // Offline or an older server: the row keeps what it showed.
    }
  }

  Future<void> _openFavoriteStore(ShopStore store) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopStoreScreen(
          token: widget.token,
          store: store,
          service: _storeService,
          orderService: _storeOrderService,
          customerPhone: _user.phone,
        ),
      ),
    );
    if (!mounted) return;
    unawaited(_loadFavoriteStores());
    unawaited(_loadStoreOrders());
  }

  /// An ad set to «فتح صفحة متجر» (the owner, 2026-12-21): adds the store
  /// to the customer's favourites (the owner: a tap on its ad follows it),
  /// then loads it and opens its page as from «المفضلة».
  Future<void> _openAdStore(String storeId) async {
    final ShopStore store;
    try {
      store = await _storeService.followFromAd(widget.token, storeId);
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(
        context,
        error is StoreRequestException ? error.message : ErrorText.of(error),
      );
      return;
    }
    if (!mounted) return;
    await _openFavoriteStore(store);
  }

  void _openInsuranceWallet() => Navigator.push(
    context,
    MaterialPageRoute<void>(
      builder: (_) =>
          InsuranceWalletScreen(token: widget.token, customer: true),
    ),
  );

  Future<void> _openDeals() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreDealsScreen(
          token: widget.token,
          governorate: _user.governorate,
          customerPhone: _user.phone,
          catalogService: _catalogService,
          storeService: _storeService,
          orderService: _storeOrderService,
        ),
      ),
    );
    if (!mounted) return;
    unawaited(_loadDeals());
    unawaited(_loadStoreOrders());
  }

  void _openShop() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ShopSectionsScreen(
          token: widget.token,
          governorate: _user.governorate,
          service: _storeService,
          customerPhone: _user.phone,
        ),
      ),
    ).then((_) => _loadStoreOrders());
  }

  Future<void> _loadStoreOrders() async {
    try {
      final orders = await _storeOrderService.mine(widget.token);
      if (mounted) {
        setState(() => _storeOrders = orders);
      }
    } catch (_) {
      // Offline or an older server: the row keeps what it showed.
    }
  }

  Future<void> _openStoreOrders() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => CustomerStoreOrdersScreen(
          token: widget.token,
          service: _storeOrderService,
        ),
      ),
    );
    await _loadStoreOrders();
  }

  Future<void> _loadAvailableDriversCount() async {
    try {
      final count = await _orderService.getAvailableDriversCount(widget.token);

      if (!mounted) {
        return;
      }

      setState(() => _availableDriversCount = count);
    } catch (_) {}
    try {
      final away = await _userService.getAwayDrivers(widget.token);
      if (!mounted) return;
      setState(() => _awayDrivers = away);
    } catch (_) {}
  }

  Future<void> _openMyOrders() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => MyOrdersScreen(
          token: widget.token,
          statuses: const {'pending', 'offered'},
          titleKey: 'offers_title',
        ),
      ),
    );

    if (mounted) {
      _loadOrderCounts();
    }
  }

  Future<void> _openInProgressOrders() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => MyOrdersScreen(
          token: widget.token,
          statuses: const {'accepted', 'fulfilling'},
          titleKey: 'in_progress_orders_btn',
        ),
      ),
    );

    if (mounted) {
      _loadOrderCounts();
    }
  }

  void _endSession() {
    if (!mounted || _sessionExitStarted) {
      return;
    }

    _sessionExitStarted = true;

    SocketService.instance.disconnect();
    context.read<AuthBloc>().add(LogoutEvent());

    Navigator.pushAndRemoveUntil(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (route) => false,
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState st) {
    if (st == AppLifecycleState.resumed) {
      if (!SocketService.instance.isConnected) {
        SocketService.instance.connect(token: widget.token);
      }
      LocationService.syncToBackend(widget.token);
      _loadOrderCounts();
      _loadShop();
      _loadAvailableDriversCount();
      _loadSupportUnreadCount();
      unawaited(showPendingBroadcasts(widget.token));

      Future.delayed(const Duration(seconds: 3), () {
        if (!mounted) return;
        _loadOrderCounts();
      });
    }
  }

  void _reloadSupportAfterChat() {
    if (mounted) {
      _loadSupportUnreadCount();
    }
  }

  StreamSubscription<Map<String, dynamic>>? _pushOpenedSub;
  StreamSubscription<ForegroundPush>? _pushForegroundSub;

  /// Push notifications: a tap opens the related screen; a push that arrives
  /// while the app is open is shown as a short message.
  void _listenToPushNotifications() {
    final push = PushNotificationService.instance;
    _pushOpenedSub = push.onOpened.listen(_openFromPush);
    _pushForegroundSub = push.onForeground.listen((message) {
      if (!mounted) return;
      // The live event opens it (or says it) already.
      if (SocketService.instance.isConnected &&
          (NotificationRouter.customerLiveTypes.contains(
                message.data['type'],
              ) ||
              importantNoticeIcons.containsKey(message.data['type']))) {
        return;
      }
      final text = [
        message.title,
        message.body,
      ].where((part) => part.trim().isNotEmpty).join(' — ');
      if (text.isNotEmpty) AppFeedback.info(context, text);
    });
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

  @override
  void dispose() {
    if (AppLinkOpener.home == _adEvents.links) AppLinkOpener.home = null;
    _adEvents.dispose();
    WidgetsBinding.instance.removeObserver(this);
    _pushOpenedSub?.cancel();
    _pushForegroundSub?.cancel();
    _notifTimer?.cancel();
    _newOfferSub?.cancel();
    _deliveryConfirmationSub?.cancel();
    _offerCancelledSub?.cancel();
    _offerWithdrawnSub?.cancel();
    _socketConnectedSub?.cancel();
    _orderStatusSub?.cancel();
    _offerAcceptedSub?.cancel();
    _broadcastSub?.cancel();
    for (final subscription in _liveSubs) {
      subscription.cancel();
    }
    _accountDeletedSub?.cancel();
    _sessionRevokedSub?.cancel();
    _httpSessionRejectedSub?.cancel();
    _supportReplySub?.cancel();
    _storeOrdersSub?.cancel();
    AppFeatures.instance.off.removeListener(_loadShop);
    _dealsSub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final appState = context.watch<AppBloc>().state;
    final isAr = appState.locale.languageCode == 'ar';
    final theme = Theme.of(context);
    final helloStyle = theme.textTheme.titleMedium?.copyWith(
      color: theme.colorScheme.primary,
      fontWeight: FontWeight.w800,
    );
    final cards = _buildOrderCards(context);
    final action = _buildMainAction(context);

    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        bottomNavigationBar: SwiforaBottomNav(
          items: [
            const SwiforaNavItem(
              icon: Icons.home_outlined,
              selectedIcon: Icons.home_rounded,
              labelKey: 'nav_home',
            ),
            SwiforaNavItem(
              icon: Icons.inventory_2_outlined,
              selectedIcon: Icons.inventory_2,
              labelKey: 'nav_orders',
              onTap: _openOrdersReport,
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
        body: SafeArea(
          // Centred across, at the top down: centred both ways, a page
          // shorter than the screen sat mid-screen and jumped up as the
          // drivers card, ads and orders arrived.
          child: Column(
            children: [
              Expanded(
                child: Align(
                  alignment: Alignment.topCenter,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      maxWidth: Responsive.maxReadableContentWidth,
                    ),
                    child: RefreshIndicator(
                      onRefresh: () async {
                        if (mounted) {
                          setState(() => _adRefreshTick += 1);
                        }
                        final bloc = context.read<NotificationBloc>();
                        bloc.add(LoadNotifications(token: widget.token));
                        await bloc.stream.firstWhere(
                          (s) => s is! NotificationLoading,
                        );
                        await _loadOrderCounts();
                        await _loadAvailableDriversCount();
                        await _loadShopSections();
                        await _loadDeals();
                        await _loadFavoriteStores();
                        await _loadStoreOrders();
                        await _loadSupportUnreadCount();
                      },
                      child: SingleChildScrollView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        padding: Responsive.pageInsets(context),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            DemoSwitchBar(
                              user: widget.user,
                              token: widget.token,
                            ),
                            SwiforaHeader(
                              actions: [
                                SwiforaNotificationButton(token: widget.token),
                                SwiforaHeaderAction(
                                  key: const Key('headerSupportButton'),
                                  icon: Icons.headset_mic_outlined,
                                  tooltip: AppLocalization.get(
                                    context,
                                    'contact_support',
                                  ),
                                  badgeCount: _supportUnreadCount,
                                  onPressed: _openSupport,
                                ),
                                SwiforaHeaderAction(
                                  key: const Key('headerReportButton'),
                                  icon: Icons.report_outlined,
                                  tooltip: AppLocalization.get(
                                    context,
                                    'store_report_title',
                                  ),
                                  onPressed: _openReportDriver,
                                ),
                              ],
                            ),
                            // Until the sign-up email's link is opened.
                            EmailVerificationNotice(
                              user: widget.user,
                              token: widget.token,
                            ),
                            const SizedBox(height: AppSpacing.md),
                            // The look the owner approved 2026-12-23: the order
                            // under way, two choices, the ad, a short list.
                            Row(
                              children: [
                                Text(
                                  AppLocalization.get(
                                    context,
                                    'customer_home_hello',
                                  ),
                                  style: helloStyle,
                                ),
                                const SizedBox(width: AppSpacing.xs),
                                Expanded(
                                  child: NameWithBadge(
                                    key: const Key('homeFullName'),
                                    name: _user.fullName,
                                    verified: _user.accountVerified,
                                    maxLines: 1,
                                    style: helloStyle,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: AppSpacing.md),
                            for (final card in cards) ...[
                              card,
                              const SizedBox(height: AppSpacing.md),
                            ],
                            _buildChoices(context, tall: cards.isEmpty),
                            if (_availableDriversCount == 0) ...[
                              const SizedBox(height: AppSpacing.md),
                              _buildNoDriversCard(context),
                            ],
                            // Advertisements: right after the main choices (same
                            // place on the driver's home).
                            AdBannerCarousel(
                              token: widget.token,
                              refreshTick: _adRefreshTick,
                              events: _adEvents,
                            ),
                            if ((_awayDrivers?.awayTotal ?? 0) > 0) ...[
                              const SizedBox(height: AppSpacing.md),
                              AwayDriversCard(summary: _awayDrivers!),
                            ],
                            const SizedBox(height: AppSpacing.md),
                            _buildList(context),
                            const SizedBox(height: AppSpacing.md),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              if (action != null)
                Padding(
                  padding: EdgeInsetsDirectional.symmetric(
                    horizontal: Responsive.paddingHorizontal(context),
                    vertical: AppSpacing.sm,
                  ),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      maxWidth: Responsive.maxReadableContentWidth,
                    ),
                    child: SizedBox(width: double.infinity, child: action),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  /// The driver asked the customer to say the order arrived.
  bool _asksToConfirm(Map<String, dynamic> order) =>
      order['completionRequestedAt'] != null;

  /// Its time for prices ended with none: the customer can send it again.
  bool get _noPriceCame => _waitingOrders.any(
    (order) =>
        order['offerWindowExpiredAt'] != null ||
        order['offerSuspendedUntil'] != null,
  );

  /// The store waits for an answer: its price, or a new one it wrote while
  /// preparing.
  List<StoreOrderItem> get _pricedStoreOrders => [
    for (final order in _storeOrders)
      if (order.status == StoreOrderStatus.priced || order.priceChange != null)
        order,
  ];

  /// What was asked for, on one line.
  String _whatOf(Map<String, dynamic> order) =>
      OrderCardParts.itemsOf(order).replaceAll('\n', ' ').trim();

  String _driverOf(Map<String, dynamic> order) {
    final name = (order['providerName'] ?? '').toString().trim();
    if (name.isEmpty) return '';
    return AppLocalization.get(
      context,
      'customer_now_driver',
    ).replaceAll('{name}', name);
  }

  /// The cards of what is under way, the most pressing first. An order that
  /// only waits shows when nothing else does.
  List<Widget> _buildOrderCards(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    String join(List<String> parts) =>
        parts.where((part) => part.isNotEmpty).join(' · ');
    final cards = <Widget>[];

    if (_offeredOrders.isNotEmpty) {
      final prices = _offeredOrders.fold<int>(
        0,
        (sum, order) => sum + ((order['offersCount'] as num?)?.toInt() ?? 0),
      );
      cards.add(
        CustomerOrderCard(
          tapKey: const Key('offersRow'),
          tone: AppTone.warning,
          // An older server does not say how many.
          count: prices > 0 ? prices : null,
          title: t(
            prices == 0
                ? 'customer_now_prices'
                : prices == 1 ||
                      (prices > 10 && AppLocalization.of(context) == 'ar')
                ? 'customer_now_prices_one'
                : 'customer_now_prices_many',
          ),
          body: _offeredOrders.length == 1
              ? t(
                  'customer_now_on_order',
                ).replaceAll('{what}', _whatOf(_offeredOrders.first))
              : _ordersText('customer_now_on_orders', _offeredOrders.length),
          onTap: _openOffers,
        ),
      );
    }

    if (_onTheWayOrders.isNotEmpty) {
      final one = _onTheWayOrders.length == 1 ? _onTheWayOrders.first : null;
      final confirm = _onTheWayOrders.any(_asksToConfirm);
      final code = (one?['deliveryCode'] ?? '').toString();
      cards.add(
        CustomerOrderCard(
          tapKey: const Key('onTheWayRow'),
          tone: confirm ? AppTone.warning : AppTone.primary,
          title: confirm
              ? t('customer_now_confirm')
              : one != null
              ? t('customer_now_way')
              : _ordersText('customer_now_way_many', _onTheWayOrders.length),
          body: confirm
              ? t('customer_now_confirm_body')
              : one != null
              ? join([_whatOf(one), _driverOf(one)])
              : t('customer_now_way_many_body'),
          onTap: _openOnTheWay,
          children: [
            if (code.isNotEmpty) CustomerCodeStrip(code: code),
            if (one != null)
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: ReportOrderButtons(
                  token: widget.token,
                  about: {'orderId': one['_id']?.toString() ?? ''},
                  types: const ['driver'],
                ),
              ),
          ],
        ),
      );
    }

    if (_takenOrders.isNotEmpty) {
      final one = _takenOrders.length == 1 ? _takenOrders.first : null;
      final newPrice = _takenOrders.any((order) => order['priceChange'] is Map);
      cards.add(
        CustomerOrderCard(
          tapKey: const Key('inProgressRow'),
          tone: newPrice ? AppTone.warning : AppTone.primary,
          title: newPrice
              ? t('customer_now_new_price')
              : one != null
              ? t('customer_now_taken')
              : _ordersText('customer_now_taken_many', _takenOrders.length),
          body: newPrice
              ? t('customer_now_new_price_body')
              : one != null
              ? join([_whatOf(one), _driverOf(one)])
              : '',
          onTap: _openInProgressOrders,
        ),
      );
    }

    final priced = _pricedStoreOrders;
    if (priced.isNotEmpty) {
      cards.add(
        CustomerOrderCard(
          tapKey: const Key('storePricedCard'),
          tone: AppTone.warning,
          title: t('customer_now_store_price'),
          body: priced.length == 1 ? priced.first.storeName : '',
          onTap: _openStoreOrders,
        ),
      );
    }

    if (cards.isNotEmpty) return cards;
    final active = [
      for (final order in _storeOrders)
        if (order.isActive) order,
    ];
    if (_waitingOrders.isNotEmpty) {
      cards.add(
        CustomerOrderCard(
          tapKey: const Key('waitingOrderCard'),
          tone: _noPriceCame ? AppTone.warning : AppTone.primary,
          title: t(
            _noPriceCame ? 'customer_now_no_price' : 'customer_now_waiting',
          ),
          body: _waitingOrders.length == 1 ? _whatOf(_waitingOrders.first) : '',
          onTap: _openMyOrders,
        ),
      );
    } else if (active.isNotEmpty) {
      cards.add(
        CustomerOrderCard(
          tapKey: const Key('storeOrderCard'),
          tone: AppTone.primary,
          title: t(
            active.any((order) => order.waitingForCustomer)
                ? 'customer_now_store_ready'
                : 'customer_now_store',
          ),
          body: active.length == 1 ? active.first.storeName : '',
          onTap: _openStoreOrders,
        ),
      );
    }
    return cards;
  }

  /// "[n] orders" in [key]'s words: Arabic has its own for two, and for
  /// eleven and up.
  String _ordersText(String key, int n) {
    final arabic = AppLocalization.of(context) == 'ar';
    final orders = !arabic
        ? '$n orders'
        : n == 2
        ? 'طلبين'
        : n <= 10
        ? '$n طلبات'
        : '$n طلب';
    return AppLocalization.get(context, key).replaceAll('{orders}', orders);
  }

  /// The one big button: the next thing about the order under way; none
  /// while there is no order.
  Widget? _buildMainAction(BuildContext context) {
    Widget button(
      String label,
      IconData icon,
      VoidCallback onPressed, {
      bool gold = false,
    }) => DriverMainAction(
      buttonKey: const Key('customerMainAction'),
      label: AppLocalization.get(context, label),
      icon: icon,
      tone: gold ? AppTone.warning : AppTone.primary,
      onPressed: onPressed,
    );

    if (_onTheWayOrders.any(_asksToConfirm)) {
      return button(
        'customer_act_confirm',
        Icons.check_circle_outline,
        _openOnTheWay,
        gold: true,
      );
    }
    if (_offeredOrders.isNotEmpty) {
      return button(
        'customer_act_offers',
        Icons.sell_outlined,
        _openOffers,
        gold: true,
      );
    }
    if (_takenOrders.any((order) => order['priceChange'] is Map)) {
      return button(
        'customer_act_new_price',
        Icons.sell_outlined,
        _openInProgressOrders,
        gold: true,
      );
    }
    if (_pricedStoreOrders.isNotEmpty) {
      return button(
        'customer_act_new_price',
        Icons.sell_outlined,
        _openStoreOrders,
        gold: true,
      );
    }
    if (_onTheWayOrders.isNotEmpty) {
      return button('customer_act_track', Icons.map_outlined, _trackDriver);
    }
    if (_takenOrders.isNotEmpty) {
      return button(
        'customer_act_follow',
        Icons.inventory_2_outlined,
        _openInProgressOrders,
      );
    }
    if (_waitingOrders.isNotEmpty) {
      return _noPriceCame
          ? button(
              'customer_act_resend',
              Icons.refresh_rounded,
              _openMyOrders,
              gold: true,
            )
          : button(
              'customer_act_follow',
              Icons.inventory_2_outlined,
              _openMyOrders,
            );
    }
    if (_storeOrders.any((order) => order.isActive)) {
      return button(
        'customer_act_follow',
        Icons.shopping_bag_outlined,
        _openStoreOrders,
      );
    }
    return null;
  }

  /// One order with prices: straight to choosing; more: their list.
  Future<void> _openOffers() async {
    if (_offeredOrders.length != 1) return _openMyOrders();
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider(
          create: (_) => OfferBloc(),
          child: OrderOffersScreen(
            token: widget.token,
            orderId: _offeredOrders.first['_id']?.toString() ?? '',
          ),
        ),
      ),
    );
    if (mounted) _loadOrderCounts();
  }

  /// One order on its way: straight to the map; more: their list.
  Future<void> _trackDriver() async {
    if (_onTheWayOrders.length != 1) return _openOnTheWay();
    final orderId = _onTheWayOrders.first['_id']?.toString() ?? '';
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            OrderTrackingScreen(token: widget.token, orderId: orderId),
      ),
    );
    if (mounted) _loadOrderCounts();
  }

  /// The two choices: a driver, or the stores while they are on.
  Widget _buildChoices(BuildContext context, {required bool tall}) {
    String t(String key) => AppLocalization.get(context, key);
    final drivers = _availableDriversCount ?? 0;
    final near = drivers > 0 ? _nearbyDriversText(drivers) : null;
    final driver = CustomerChoiceTile(
      tapKey: const Key('createOrderCta'),
      icon: Icons.two_wheeler_rounded,
      title: t('customer_choice_driver'),
      semanticLabel: [t('customer_choice_driver'), ?near].join('. '),
      primary: true,
      tall: tall,
      subtitle: near != null
          ? Text(near, key: const Key('nearbyDriversTile'))
          : Text(t('customer_choice_driver_hint')),
      onTap: _openCreateOrder,
    );
    if (_shopSections.isEmpty) return driver;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(child: driver),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: CustomerChoiceTile(
              tapKey: const Key('shopEntryRow'),
              icon: Icons.storefront_outlined,
              title: t('customer_choice_shop'),
              semanticLabel: t('shop_entry_title'),
              tall: tall,
              subtitle: Text(t('customer_choice_shop_hint')),
              onTap: _openShop,
            ),
          ),
        ],
      ),
    );
  }

  String _nearbyDriversText(int n) {
    final key = AppLocalization.of(context) != 'ar'
        ? 'nearby_drivers_tile'
        : switch (n) {
            1 => 'nearby_drivers_one',
            2 => 'nearby_drivers_two',
            <= 10 => 'nearby_drivers_few',
            _ => 'nearby_drivers_tile',
          };
    return AppLocalization.get(context, key).replaceAll('%d', '$n');
  }

  /// The short list; the insurance wallet always last (the owner,
  /// 2026-12-18).
  Widget _buildList(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final stores = _shopSections.isNotEmpty;
    final active = _storeOrders.where((order) => order.isActive).length;
    return CustomerList(
      lines: [
        if (_storeOrders.isNotEmpty)
          CustomerListLine(
            tapKey: const Key('customerStoreOrdersRow'),
            icon: Icons.shopping_bag_outlined,
            title: t('customer_store_orders_title'),
            subtitle: active > 0
                ? t('customer_store_orders_active').replaceAll('{n}', '$active')
                : '',
            onTap: _openStoreOrders,
          ),
        if (stores && _deals.count > 0)
          FeatureOn(
            AppFeature.deals,
            child: CustomerListLine(
              tapKey: const Key('dealsEntryRow'),
              icon: Icons.local_offer_outlined,
              title: t('deals_title'),
              subtitle: storeDealsHomeText(context, _deals),
              onTap: _openDeals,
            ),
          ),
        if (stores && _favoriteStores.isNotEmpty)
          FeatureOn(
            AppFeature.favorites,
            child: CustomerListLine(
              tapKey: const Key('favoriteStoresLine'),
              icon: Icons.favorite_border_rounded,
              title: t('store_favorites_title'),
              subtitle: _favoriteStores
                  .take(3)
                  .map((store) => store.name)
                  .join('، '),
              onTap: _openFavorites,
            ),
          ),
        CustomerListLine(
          tapKey: const Key('homeInsuranceWallet'),
          icon: Icons.shield_outlined,
          title: t('insurance_wallet_title'),
          onTap: _openInsuranceWallet,
        ),
      ],
    );
  }

  Future<void> _openFavorites() async {
    final store = await pickFavoriteStore(context, _favoriteStores);
    if (store == null || !mounted) return;
    await _openFavoriteStore(store);
  }

  /// Reloads the signed-in account (e.g. after an admin edited it).
  Future<void> _refreshCurrentUser() async {
    try {
      final data = await AuthService().validateSession(widget.token);
      final rawUser = data['user'];
      if (rawUser is! Map) return;
      final updated = UserModel.fromJson(Map<String, dynamic>.from(rawUser));
      if (!mounted) return;
      setState(() => _user = updated);
      _loadAvailableDriversCount();
      // Its governorate may be another one now.
      unawaited(_loadDeals());
    } catch (_) {
      // Session failures are handled by the session listeners.
    }
  }

  /// "الإبلاغ": about a driver or a store (audit 2026-12-10).
  void _openReportDriver() {
    showReportChooser(
      context,
      token: widget.token,
      types: const ['driver', 'store'],
      recentOrders: () async {
        final own = await _orderService.getMyOrders(widget.token);
        List<StoreOrderItem> fromStores;
        try {
          fromStores = await _storeOrderService.mine(widget.token);
        } catch (_) {
          fromStores = _storeOrders;
        }
        return customerReportOrders(own, fromStores);
      },
    );
  }

  Future<void> _openSupport() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => SupportChatScreen(token: widget.token)),
    );
    _reloadSupportAfterChat();
  }

  void _openCreateOrder() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider(
          create: (_) => OrderBloc(),
          child: CreateOrderScreen(
            user: _user,
            token: widget.token,
            awayGovernorates: _awayDrivers?.away ?? const [],
          ),
        ),
      ),
    ).then((_) {
      _loadOrderCounts();
      // The first order saves the place and the phone on the account.
      if (_user.governorate.trim().isEmpty || _user.phone.trim().isEmpty) {
        _refreshCurrentUser();
      }
    });
  }

  void _openOrdersReport() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => MyOrdersScreen(
          token: widget.token,
          titleKey: 'orders_report',
          readOnlyReport: true,
          user: _user,
        ),
      ),
    );
  }

  Future<void> _openOnTheWay() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => MyOrdersScreen(
          token: widget.token,
          statuses: const {'fulfilling'},
          titleKey: 'in_progress_orders_btn',
        ),
      ),
    );
    if (mounted) _loadOrderCounts();
  }

  void _openProfile() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ProfileScreen(
          user: _user,
          token: widget.token,
          onUserUpdated: (updated) {
            setState(() {
              _user = updated;
            });
            _loadAvailableDriversCount();
            unawaited(_loadDeals());
          },
        ),
      ),
    );
  }

  @override
  AppLinkOpener get broadcastLinks => _adEvents.links;

  @override
  void onBroadcastsConfirmed() {
    context.read<NotificationBloc>().add(
      LoadNotifications(token: widget.token),
    );
  }

  void _openAccountMenu() {
    showSwiforaAccountSheet(
      context,
      fullName: _user.fullName,
      accountVerified: _user.accountVerified,
      onProfile: _openProfile,
      onAppTour: () => AppTour.show(context, steps: AppTourSteps.customer),
      onFeedback: () => Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => FeedbackScreen(token: widget.token)),
      ),
      onLogout: _logout,
      onDeleteAccount: () => Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) =>
              AccountDeletionScreen(token: widget.token, role: 'customer'),
        ),
      ),
    );
  }

  Future<void> _logout() async {
    final confirmed = await showLogoutConfirmation(context);
    if (!confirmed || !mounted) {
      return;
    }

    // Remove this device's push token while the session is still
    // valid; revoking first made the removal fail with 401.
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

  /// No driver nearby: says so and what the customer can do.
  Widget _buildNoDriversCard(BuildContext context) {
    final theme = Theme.of(context);
    final message = AppLocalization.get(context, 'no_available_drivers');
    final hint = AppLocalization.get(context, 'recommend_driver_share_hint');
    final tone = appToneStyle(context, AppTone.warning);
    return Semantics(
      container: true,
      label: '$message $hint',
      excludeSemantics: true,
      child: SwiforaCard(
        color: tone.background,
        borderColor: tone.border,
        child: Row(
          children: [
            const SwiforaIconTile(
              icon: Icons.person_search_outlined,
              tone: AppTone.warning,
              size: 48,
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    message,
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: tone.foreground,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    hint,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: tone.foreground,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

import 'dart:async';
import '../services/new_order_sound.dart';
import '../services/poll_gate.dart';
import 'package:flutter/material.dart';
import '../widgets/store_batch_parts.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../bloc/app/app_bloc.dart';
import '../bloc/auth/auth_bloc.dart';
import '../bloc/auth/auth_event.dart';
import '../bloc/provider/provider_bloc.dart';
import '../bloc/provider/provider_event.dart';
import '../bloc/provider/provider_state.dart';
import '../bloc/notification/notification_bloc.dart';
import '../bloc/notification/notification_event.dart';
import '../models/provider_stats.dart';
import '../models/store_hours.dart';
import '../models/user_model.dart';
import '../widgets/demo_switch_bar.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../services/localization_service.dart';
import '../services/api_config.dart';
import '../services/location_catalog.dart';
import '../services/location_service.dart';
import '../services/delivery_location_sharing.dart';
import '../services/provider_service.dart';
import '../services/auth_service.dart';
import '../services/support_chat_service.dart';
import '../services/socket_service.dart';
import '../services/mobile_session_failure.dart';
import '../services/notification_router.dart';
import '../services/push_notification_service.dart';
import '../widgets/email_verification_notice.dart';
import '../widgets/new_order_ring_card.dart';
import '../widgets/location_disclosure.dart';
import '../widgets/ui/ad_banner_carousel.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_button_loading_indicator.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/ui/broadcast_popup.dart';
import '../widgets/ui/important_alert.dart';
import '../widgets/ui/star_rating_dialog.dart';
import '../widgets/brand/swifora_home_chrome.dart';
import '../widgets/ui/app_tour.dart';
import '../widgets/ui/app_tour_steps.dart';
import '../widgets/commission_billing_notice.dart';
import '../services/ad_repository.dart';
import '../widgets/cross_governorate_card.dart';
import '../widgets/governorate_scope_card.dart';
import 'commission_payment_screen.dart';
import 'driver_invoices_screen.dart';
import 'driver_work_hours_screen.dart';
import 'earnings_history_screen.dart';
import 'login_screen.dart';
import 'pending_orders_screen.dart';
import 'provider_active_orders_screen.dart';
import 'offered_orders_screen.dart';
import 'rejected_orders_screen.dart';
import 'order_detail_screen.dart';
import 'profile_screen.dart';
import '../widgets/store_report.dart';
import 'support_chat_screen.dart';
import '../services/list_screen_navigation.dart';
import '../widgets/ui/verified_badge.dart';
import 'account_deletion_screen.dart';
import 'feedback_screen.dart';
import '../services/error_text.dart';
import '../services/money.dart';
import '../widgets/insurance_wallet_row.dart';
import '../widgets/pay_now_text.dart';

class ProviderHomeScreen extends StatefulWidget {
  final UserModel user;
  final String token;
  const ProviderHomeScreen({
    super.key,
    required this.user,
    required this.token,
  });
  @override
  State<ProviderHomeScreen> createState() => _ProviderHomeScreenState();
}

class _ProviderHomeScreenState extends State<ProviderHomeScreen>
    with WidgetsBindingObserver, BroadcastPopupHost, ImportantAlertHost {
  final ProviderService _providerService = ProviderService();
  // The delivery under way, for its route on the dashboard card (loaded
  // again when the count of active orders changes).
  Map<String, dynamic>? _activeOrder;
  int? _activeOrderFor;
  Timer? _notifTimer;
  Timer? _dashboardRefreshTimer;
  final PollGate _notifPoll = PollGate();
  final PollGate _dashboardPoll = PollGate();
  Timer? _unblockTimer;
  // Orders while in other governorates: the GPS fix every 10 minutes.
  Timer? _crossGovTimer;
  StreamSubscription? _locationRefreshSub;
  late bool _crossGovOptIn = widget.user.crossGovernorateOptIn;

  /// "Receiving orders" is on, as the server last said (false until known).
  bool get _receivingOrders {
    final state = context.read<ProviderBloc>().state;
    return state is ProviderStatsLoaded && state.stats.isAvailable;
  }

  StreamSubscription? _newOrderSub;
  StreamSubscription? _notifCountSub;
  StreamSubscription? _socketConnectedSub;
  StreamSubscription? _offerAcceptedSub;
  StreamSubscription? _offerNotSelectedSub;
  StreamSubscription? _acceptanceRevokedSub;
  StreamSubscription? _providerProfileUpdatedSub;
  StreamSubscription? _deliveryResultSub;
  StreamSubscription? _ratingReceivedSub;
  StreamSubscription? _broadcastSub;
  final List<StreamSubscription> _liveSubs = [];
  StreamSubscription? _accountDeletedSub;
  StreamSubscription? _sessionRevokedSub;
  StreamSubscription? _httpSessionRejectedSub;
  StreamSubscription? _supportReplySub;
  bool _sessionExitStarted = false;
  bool _updatingAvailability = false;

  /// The due notice / freeze the pop-up was last shown for (once each).
  String? _billingNoticeShownFor;
  bool _billingNoticeOpen = false;
  late UserModel _user = widget.user;
  late bool _governorateLevel = _user.governorateLevel;
  String? _openingAcceptedOrderId;
  int _supportUnreadCount = 0;
  int _adRefreshTick = 0;
  late final ApiAdEvents _adEvents;
  final GlobalKey _financeKey = GlobalKey();
  late ChatService _supportChatService;

  Future<void> _loadSupportUnreadCount() async {
    try {
      final count = await _supportChatService.getUnreadCount();

      if (!mounted) {
        return;
      }

      setState(() => _supportUnreadCount = count);
    } catch (_) {}
  }

  Future<void> _refreshCurrentUser() async {
    try {
      final data = await AuthService().validateSession(widget.token);
      final rawUser = data['user'];
      if (rawUser is! Map) return;

      final updated = UserModel.fromJson(Map<String, dynamic>.from(rawUser));
      if (!mounted) return;

      setState(() {
        _user = updated;
        _governorateLevel = updated.governorateLevel;
        _crossGovOptIn = updated.crossGovernorateOptIn;
      });
    } catch (_) {
      // The existing session failure listener handles definitive rejection.
    }
  }

  Future<void> _openAcceptedOrder(String orderId) async {
    if (!mounted || orderId.isEmpty || _openingAcceptedOrderId != null) {
      return;
    }

    // Open on the home screen or over a list screen (new orders, sent
    // offers, …), never over a form or a dialog.
    final route = ModalRoute.of(context);
    final onHome = route == null || route.isCurrent;
    if (!onHome && VisibleListScreen.tag == null) {
      return;
    }

    _openingAcceptedOrderId = orderId;
    try {
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) =>
              OrderDetailScreen(token: widget.token, orderId: orderId),
        ),
      );
    } finally {
      _openingAcceptedOrderId = null;
      if (mounted) {
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
      }
    }
  }

  /// The live types [_openForPriceAnswer] handles.
  static const _priceAnswerTypes = {
    'order_price_accepted',
    'order_price_refused',
  };

  void _openForPriceAnswer(Map<String, dynamic> notice) {
    if (!mounted || !_priceAnswerTypes.contains(notice['type'])) return;
    final orderId = notice['orderId']?.toString() ?? '';
    if (orderId.isEmpty) return;
    final text = [
      notice['title']?.toString() ?? '',
      notice['body']?.toString() ?? '',
    ].where((part) => part.trim().isNotEmpty).join(' — ');
    final route = ModalRoute.of(context);
    final onHome = route == null || route.isCurrent;
    final visible = VisibleListScreen.tag;
    // On the active orders the card shows the answer itself.
    if (visible == 'driver:active') {
      if (text.isNotEmpty) AppFeedback.info(context, text);
      return;
    }
    if (onHome || visible != null) {
      unawaited(_openAcceptedOrder(orderId));
      return;
    }
    if (text.isEmpty) return;
    AppFeedback.info(
      context,
      text,
      actionLabel: AppLocalization.get(context, 'live_open_action'),
      onAction: () => Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) =>
              OrderDetailScreen(token: widget.token, orderId: orderId),
        ),
      ),
    );
  }

  Future<void> _setAvailability(bool value) async {
    if (_updatingAvailability) {
      return;
    }

    setState(() => _updatingAvailability = true);

    try {
      await _providerService.setAvailability(widget.token, value);

      if (!mounted) {
        return;
      }

      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));

      AppFeedback.success(
        context,
        AppLocalization.get(context, 'availability_updated'),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }

      AppFeedback.error(context, ErrorText.of(error));
    } finally {
      if (mounted) {
        setState(() => _updatingAvailability = false);
      }
    }
  }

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
          steps: AppTourSteps.driver,
        ),
      );
    });
    // Messages sent from the dashboard while the app was closed.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(showPendingBroadcasts(widget.token));
    });
    // Ad banner: views/taps go to the dashboard's tracking tab. "Create
    // order" ads are for customers and stay plain banners here.
    _adEvents = ApiAdEvents(
      token: widget.token,
      screens: {
        'my_orders': _openOrdersReport,
        'support': () => unawaited(_openSupport()),
        'notifications': () =>
            unawaited(openSwiforaNotifications(context, widget.token)),
      },
    );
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
    // Why the location is needed, before the phone asks (the owner,
    // 2026-12-18): once the screen is up.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(
        startDriverLocation(
          needsAsking: LocationService.needsAsking,
          disclose: () => mounted
              ? showDriverLocationDisclosure(context)
              : Future.value(false),
          ask: () => LocationService.ensureAccess(),
          sync: () => LocationService.syncToBackend(widget.token),
        ),
      );
    });

    SocketService.instance.connect(
      token: widget.token,
      area: ApiConfig.detectedArea,
    );
    unawaited(PushNotificationService.instance.start(widget.token));
    _listenToPushNotifications();

    _socketConnectedSub = SocketService.instance.onConnected.listen((_) {
      if (!mounted) return;
      _refreshCurrentUser();
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadOfferedOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );
    });

    context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
    context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
    context.read<ProviderBloc>().add(LoadOfferedOrders(token: widget.token));
    context.read<NotificationBloc>().add(
      LoadNotifications(token: widget.token),
    );

    _supportChatService = ChatService(widget.token);
    _loadSupportUnreadCount();
    _supportReplySub = SocketService.instance.onSupportReply.listen((_) {
      _loadSupportUnreadCount();
    });

    _notifTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (!_notifPoll.shouldRun(context)) return;
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );
      _loadSupportUnreadCount();
    });

    // Keep earnings, commission and order counters in sync with the server
    // (for example after test data is removed from the database).
    _dashboardRefreshTimer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (!mounted) return;
      final providerState = context.read<ProviderBloc>().state;
      // On a delivery the location goes out also in the background (the
      // customer follows the driver), once for this and the active orders
      // screen.
      if (providerState is ProviderStatsLoaded &&
          providerState.stats.activeOrdersCount > 0 &&
          GpsSyncThrottle.take()) {
        LocationService.syncToBackend(widget.token);
      }
      if (!_dashboardPoll.shouldRun(context)) return;
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadOfferedOrders(token: widget.token));
    });

    // A driver who receives orders in other governorates shares a GPS fix
    // every 10 minutes while the app runs, and at once when the server asks
    // (an order from another governorate is about to go out). Only while
    // "receiving orders" is on: a driver who is off duty is not located.
    _crossGovTimer = Timer.periodic(const Duration(minutes: 10), (_) {
      if (mounted && _crossGovOptIn && _receivingOrders) {
        LocationService.syncToBackend(widget.token);
      }
    });
    _locationRefreshSub = SocketService.instance.onLocationRefreshRequested
        .listen((_) {
          if (mounted && _crossGovOptIn && _receivingOrders) {
            LocationService.syncToBackend(widget.token);
          }
        });

    _newOrderSub = SocketService.instance.onNewOrder.listen((_) {
      if (!mounted) return;
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadOfferedOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
    });

    _notifCountSub = SocketService.instance.onNotificationCount.listen((count) {
      if (!mounted) return;
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );
    });

    _offerAcceptedSub = SocketService.instance.onOfferAccepted.listen((data) {
      if (!mounted) return;
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadOfferedOrders(token: widget.token));

      final orderId = data['orderId']?.toString();
      if (orderId != null && orderId.isNotEmpty) {
        unawaited(_openAcceptedOrder(orderId));
      }
    });

    _acceptanceRevokedSub = SocketService.instance.onAcceptanceRevoked.listen((
      _,
    ) {
      if (!mounted) return;
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadOfferedOrders(token: widget.token));
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );
      AppFeedback.warning(
        context,
        AppLocalization.get(context, 'acceptance_revoked_body'),
      );
    });

    _offerNotSelectedSub = SocketService.instance.onOfferNotSelected.listen((
      data,
    ) {
      if (!mounted) return;
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadOfferedOrders(token: widget.token));
      context.read<NotificationBloc>().add(
        LoadNotifications(token: widget.token),
      );

      final price = moneyOf(data['price']);
      final route = ModalRoute.of(context);
      if (route == null || route.isCurrent) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              data['byAdmin'] == true
                  ? AppLocalization.get(context, 'offer_rejected_by_team_body')
                  : AppLocalization.get(
                      context,
                      'another_driver_selected_body',
                    ).replaceAll('%s', moneyNumber(price)),
            ),
            action: SnackBarAction(
              label: AppLocalization.get(context, 'view_reports'),
              onPressed: () {
                Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => RejectedOrdersScreen(token: widget.token),
                  ),
                );
              },
            ),
          ),
        );
      }
    });

    _providerProfileUpdatedSub = SocketService.instance.onProviderProfileUpdated
        .listen((data) {
          if (!mounted) return;

          final rawUser = data['user'];
          if (rawUser is Map) {
            final updated = UserModel.fromJson(
              Map<String, dynamic>.from(rawUser),
            );
            setState(() {
              _user = updated;
              _governorateLevel = updated.governorateLevel;
              _crossGovOptIn = updated.crossGovernorateOptIn;
            });
          }

          context.read<ProviderBloc>().add(
            LoadProviderStats(token: widget.token),
          );
          context.read<ProviderBloc>().add(
            LoadPendingOrders(token: widget.token),
          );
          context.read<ProviderBloc>().add(
            LoadOfferedOrders(token: widget.token),
          );
          context.read<NotificationBloc>().add(
            LoadNotifications(token: widget.token),
          );
        });

    _deliveryResultSub = SocketService.instance.onDeliveryConfirmationResult
        .listen((data) {
          if (!mounted) return;
          context.read<ProviderBloc>().add(
            LoadProviderStats(token: widget.token),
          );
          context.read<ProviderBloc>().add(
            LoadPendingOrders(token: widget.token),
          );
          context.read<ProviderBloc>().add(
            LoadOfferedOrders(token: widget.token),
          );

          final approved = data['approved'] == true;
          if (approved) {
            AppFeedback.success(
              context,
              AppLocalization.get(context, 'delivery_confirmed_provider'),
            );
            // Rate the customer right away, as the customer rates the
            // driver right after confirming.
            final orderId = data['orderId']?.toString() ?? '';
            if (orderId.isNotEmpty) unawaited(_promptCustomerRating(orderId));
          } else {
            AppFeedback.warning(
              context,
              AppLocalization.get(context, 'delivery_rejected_provider'),
            );
          }
        });

    // A customer rated this driver: say so, and show the new average.
    _ratingReceivedSub = SocketService.instance.onRatingReceived.listen((data) {
      if (!mounted) return;
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      final rating = data['rating'];
      final stars = rating is num ? rating.round() : 0;
      AppFeedback.success(
        context,
        stars >= 1 && stars <= 5
            ? AppLocalization.get(
                context,
                'rating_received_live',
              ).replaceAll('%d', '$stars')
            : AppLocalization.get(context, 'rating_received_live_plain'),
      );
    });

    // Live changes made elsewhere (mostly in the dashboard).
    _liveSubs.addAll([
      SocketService.instance.onAdsChanged.listen((_) {
        if (mounted) setState(() => _adRefreshTick += 1);
      }),
      SocketService.instance.onAccountChanged.listen((_) {
        if (!mounted) return;
        unawaited(_refreshCurrentUser());
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
      }),
      SocketService.instance.onEarningsChanged.listen((_) {
        if (!mounted) return;
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
      }),
      // The customer answered the driver's new price: the order opens (as an
      // accepted offer does); over a form it is a message with "عرض".
      SocketService.instance.onNotificationNew.listen(_openForPriceAnswer),
    ]);
    // Frozen for an unpaid commission, or a refused request to delete the
    // account: the red window.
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

  /// "Pay now": opens the payment screen; reloads the figures when a
  /// payment code was accepted there.
  Future<void> _openCommissionPayment(ProviderStats s) async {
    final paid = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => CommissionPaymentScreen(
          dueAmount: s.totalCommissionDue,
          token: widget.token,
          billing: s.commissionBilling,
        ),
      ),
    );
    if (paid == true && mounted) {
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
    }
  }

  /// Pops up once when a payment becomes due (grace period) and once when
  /// the service is frozen; the banner stays on the home screen meanwhile.
  void _maybeShowBillingNotice(ProviderStats s) {
    final billing = s.commissionBilling;
    if (!billing.asksToPay(s.totalCommissionDue)) {
      _billingNoticeShownFor = null;
      return;
    }
    final key = billing.isFrozen
        ? 'frozen:${billing.frozenAt?.toIso8601String()}'
        : 'grace:${billing.graceEndsAt?.toIso8601String()}';
    if (key == _billingNoticeShownFor || _billingNoticeOpen) return;
    _billingNoticeShownFor = key;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      final route = ModalRoute.of(context);
      if (route != null && !route.isCurrent) {
        // Another screen is on top: show it when the driver is back.
        _billingNoticeShownFor = null;
        return;
      }
      _billingNoticeOpen = true;
      final pay = await showCommissionBillingNotice(
        context,
        billing,
        s.totalCommissionDue,
      );
      _billingNoticeOpen = false;
      if (pay && mounted) await _openCommissionPayment(s);
    });
  }

  void _scheduleUnblockRefresh(String? blockedUntil) {
    _unblockTimer?.cancel();

    final until = DateTime.tryParse(blockedUntil ?? '');

    if (until == null) {
      return;
    }

    final delay = until.difference(DateTime.now());

    if (delay.isNegative || delay == Duration.zero) {
      return;
    }

    _unblockTimer = Timer(delay + const Duration(seconds: 1), () {
      if (!mounted) {
        return;
      }

      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
    });
  }

  void _endSession() {
    if (!mounted || _sessionExitStarted) {
      return;
    }

    _sessionExitStarted = true;

    DeliveryLocationSharing.instance.stop();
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
        SocketService.instance.connect(
          token: widget.token,
          area: ApiConfig.detectedArea,
        );
      }
      _refreshCurrentUser();
      unawaited(showPendingBroadcasts(widget.token));
      LocationService.syncToBackend(widget.token);
      context.read<ProviderBloc>().add(LoadPendingOrders(token: widget.token));
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
      _loadSupportUnreadCount();

      // Mobile networks and the dev server may still be waking up when the
      // app returns to the foreground. Retry once after a short delay so a
      // missed socket event cannot leave the dashboard stale.
      Future.delayed(const Duration(seconds: 3), () {
        if (!mounted) return;
        context.read<ProviderBloc>().add(
          LoadPendingOrders(token: widget.token),
        );
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
      });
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
          (_priceAnswerTypes.contains(message.data['type']) ||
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
    // Signed out (or the driver's session ended): no more sharing.
    DeliveryLocationSharing.instance.stop();
    _adEvents.dispose();
    WidgetsBinding.instance.removeObserver(this);
    _pushOpenedSub?.cancel();
    _pushForegroundSub?.cancel();
    _notifTimer?.cancel();
    _dashboardRefreshTimer?.cancel();
    _unblockTimer?.cancel();
    _crossGovTimer?.cancel();
    _locationRefreshSub?.cancel();
    _newOrderSub?.cancel();
    _notifCountSub?.cancel();
    _socketConnectedSub?.cancel();
    _offerAcceptedSub?.cancel();
    _offerNotSelectedSub?.cancel();
    _acceptanceRevokedSub?.cancel();
    _providerProfileUpdatedSub?.cancel();
    _deliveryResultSub?.cancel();
    _ratingReceivedSub?.cancel();
    _broadcastSub?.cancel();
    for (final subscription in _liveSubs) {
      subscription.cancel();
    }
    _accountDeletedSub?.cancel();
    _sessionRevokedSub?.cancel();
    _httpSessionRejectedSub?.cancel();
    _supportReplySub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final appState = context.watch<AppBloc>().state;
    final isAr = appState.locale.languageCode == 'ar';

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
              icon: Icons.assignment_outlined,
              selectedIcon: Icons.assignment,
              labelKey: 'nav_requests',
              onTap: _openOrdersReport,
            ),
            SwiforaNavItem(
              icon: Icons.account_balance_wallet_outlined,
              selectedIcon: Icons.account_balance_wallet,
              labelKey: 'nav_earnings',
              onTap: _showEarnings,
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
          bottom: false,
          child: Column(
            children: [
              if (widget.user.demo)
                Padding(
                  padding: EdgeInsetsDirectional.only(
                    start: Responsive.paddingHorizontal(context),
                    end: Responsive.paddingHorizontal(context),
                    top: AppSpacing.sm,
                  ),
                  child: DemoSwitchBar(user: widget.user, token: widget.token),
                ),
              Padding(
                padding: EdgeInsetsDirectional.only(
                  start: Responsive.paddingHorizontal(context),
                  end: Responsive.paddingHorizontal(context),
                  top: AppSpacing.md,
                  bottom: AppSpacing.sm,
                ),
                child: SwiforaHeader(
                  actions: [
                    SwiforaNotificationButton(token: widget.token),
                    SwiforaHeaderAction(
                      key: const Key('headerSupportButton'),
                      icon: Icons.headset_mic_outlined,
                      tooltip: AppLocalization.get(context, 'contact_support'),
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
                      onPressed: _openReportCustomer,
                    ),
                  ],
                ),
              ),
              // Until the sign-up email's link is opened.
              Padding(
                padding: EdgeInsetsDirectional.symmetric(
                  horizontal: Responsive.paddingHorizontal(context),
                ),
                child: EmailVerificationNotice(
                  user: widget.user,
                  token: widget.token,
                ),
              ),
              // A new order rings (the owner, 2026-12-18).
              Padding(
                padding: EdgeInsetsDirectional.symmetric(
                  horizontal: Responsive.paddingHorizontal(context),
                ),
                child: NewOrderRingCard(
                  titleKey: 'new_order_ring_driver',
                  onOpen: _openPendingOrders,
                ),
              ),
              Expanded(
                child: BlocListener<ProviderBloc, ProviderState>(
                  listenWhen: (_, current) => current is ProviderStatsLoaded,
                  listener: (context, state) {
                    if (state is ProviderStatsLoaded) {
                      // No new order left (taken by others, or the driver
                      // stopped receiving): the sound stops ringing again.
                      if (state.pendingOrders?.isEmpty == true ||
                          !state.stats.isAvailable) {
                        NewOrderSound.stopRepeating();
                      }
                      _scheduleUnblockRefresh(state.stats.blockedUntil);
                      _maybeShowBillingNotice(state.stats);
                      // On a delivery the location also goes out in the
                      // background (directions in another app).
                      DeliveryLocationSharing.instance.update(
                        token: widget.token,
                        onDelivery: state.stats.activeOrdersCount > 0,
                        languageCode: AppLocalization.of(context),
                      );
                    }
                  },
                  child: BlocListener<ProviderBloc, ProviderState>(
                    // Tell the driver once per failure streak that the figures on
                    // screen are the last known values, not fresh ones.
                    listenWhen: (previous, current) =>
                        current is ProviderStatsLoaded &&
                        current.refreshError != null &&
                        (previous is! ProviderStatsLoaded ||
                            previous.refreshError == null),
                    listener: (context, state) {
                      AppFeedback.error(
                        context,
                        AppLocalization.get(
                          context,
                          'dashboard_refresh_failed',
                        ),
                      );
                    },
                    child: BlocConsumer<ProviderBloc, ProviderState>(
                      listenWhen: (previous, current) {
                        if (current is ProviderStatsLoaded &&
                            current.stats.isAvailable &&
                            current.pendingOrders != null &&
                            current.pendingOrders!.isNotEmpty) {
                          final prev = previous is ProviderStatsLoaded
                              ? previous.pendingOrders
                              : null;
                          return prev == null || prev.isEmpty;
                        }
                        return false;
                      },
                      listener: (context, state) {
                        if (state is ProviderStatsLoaded &&
                            state.stats.isAvailable &&
                            state.pendingOrders != null &&
                            state.pendingOrders!.isNotEmpty) {
                          WidgetsBinding.instance.addPostFrameCallback((_) {
                            _autoOpenPendingOrders();
                          });
                        }
                      },
                      builder: (context, state) {
                        if (state is ProviderLoading) {
                          return const AppLoadingState();
                        }
                        if (state is ProviderError) {
                          return AppErrorState(
                            message: AppLocalization.get(
                              context,
                              'dashboard_load_failed',
                            ),
                            retryLabel: AppLocalization.get(context, 'retry'),
                            onRetry: () {
                              _refreshDashboard();
                            },
                          );
                        }
                        if (state is ProviderStatsLoaded) {
                          return _buildDashboard(context, state.stats);
                        }
                        return const SizedBox.shrink();
                      },
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _openProfile() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ProfileScreen(
          user: _user,
          token: widget.token,
          driverStats: () {
            final state = context.read<ProviderBloc>().state;
            return state is ProviderStatsLoaded ? state.stats : null;
          }(),
          onUserUpdated: (updated) {
            setState(() {
              _user = updated;
              _governorateLevel = updated.governorateLevel;
              _crossGovOptIn = updated.crossGovernorateOptIn;
            });
            // Reconnect so the server joins the new village and
            // governorate socket rooms immediately.
            SocketService.instance.connect(
              token: widget.token,
              area: ApiConfig.detectedArea,
            );
            context.read<ProviderBloc>().add(
              LoadPendingOrders(token: widget.token),
            );
            context.read<ProviderBloc>().add(
              LoadOfferedOrders(token: widget.token),
            );
            context.read<ProviderBloc>().add(
              LoadProviderStats(token: widget.token),
            );
          },
        ),
      ),
    );
  }

  /// Orders whose customer this driver was already asked to rate (once per
  /// order, even if the confirmation event arrives twice).
  final Set<String> _customerRatingAsked = <String>{};

  /// While the rating question is open, new orders do not open on top of it.
  bool _customerRatingOpen = false;

  /// New orders arrived while a question or a message was on screen; they
  /// open once it is answered.
  bool _pendingOpenDeferred = false;

  /// Opens the new orders by themselves (driver available, orders waiting),
  /// unless a rating question or a dashboard message is on screen: opening
  /// now would cover it, so it waits until that is answered.
  void _autoOpenPendingOrders() {
    if (!mounted) return;
    if (_customerRatingOpen || isBroadcastDialogShowing) {
      _pendingOpenDeferred = true;
      return;
    }
    final state = context.read<ProviderBloc>().state;
    if (state is! ProviderStatsLoaded ||
        !state.stats.isAvailable ||
        state.pendingOrders == null ||
        state.pendingOrders!.isEmpty) {
      return;
    }
    _pushPendingOrders(state.pendingOrders!);
  }

  /// Whether the new orders screen is open (opened by a tap or on its own
  /// when orders arrive): never twice.
  bool _pendingOrdersOpen = false;

  void _pushPendingOrders(List<Map<String, dynamic>> orders) {
    if (_pendingOrdersOpen || !mounted) return;
    _pendingOrdersOpen = true;
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => PendingOrdersScreen(
          orders: orders,
          token: widget.token,
          user: _user,
          onRefresh: () {
            context.read<ProviderBloc>().add(
              LoadPendingOrders(token: widget.token),
            );
            context.read<ProviderBloc>().add(
              LoadProviderStats(token: widget.token),
            );
          },
        ),
      ),
    ).then((_) {
      _pendingOrdersOpen = false;
      if (!mounted) return;
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
    });
  }

  /// The list a tap is loading now (the stat's key), shown as a spinner in
  /// place of its number.
  String? _loadingList;

  /// Loads one of the lists again and returns what the server sent, or null
  /// when it could not be loaded in time. Lets a tap open its screen at once
  /// instead of on a second tap.
  Future<List<Map<String, dynamic>>?> _loadFresh(
    String list,
    ProviderEvent Function(FreshOrders fresh) event,
  ) async {
    final fresh = FreshOrders();
    setState(() => _loadingList = list);
    context.read<ProviderBloc>().add(event(fresh));
    try {
      return await fresh.future.timeout(
        const Duration(seconds: 10),
        onTimeout: () => null,
      );
    } finally {
      if (mounted) setState(() => _loadingList = null);
    }
  }

  /// A tap on a list with nothing to open: the server's "none", or that it
  /// could not be asked.
  void _sayNothingToOpen(
    List<Map<String, dynamic>>? orders,
    String emptyKey,
    VoidCallback retry,
  ) {
    if (orders == null) {
      AppFeedback.warning(
        context,
        AppLocalization.get(context, 'orders_refresh_failed'),
        actionLabel: AppLocalization.get(context, 'retry'),
        onAction: retry,
      );
    } else {
      AppFeedback.info(context, AppLocalization.get(context, emptyKey));
    }
  }

  void _openDeferredPendingOrders() {
    if (!_pendingOpenDeferred || !mounted) return;
    _pendingOpenDeferred = false;
    _autoOpenPendingOrders();
  }

  Future<void> _promptCustomerRating(String orderId) async {
    if (!_customerRatingAsked.add(orderId)) return;
    _customerRatingOpen = true;
    final int? rating;
    try {
      rating = await showStarRatingDialog(
        context,
        title: AppLocalization.get(context, 'rate_customer_title'),
        body: AppLocalization.get(context, 'rate_customer_body'),
      );
    } finally {
      _customerRatingOpen = false;
      _openDeferredPendingOrders();
    }
    if (rating == null || !mounted) return;
    try {
      await _providerService.rateCustomer(widget.token, orderId, rating);
      if (!mounted) return;
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'rating_thanks'),
      );
    } catch (error) {
      if (!mounted) return;
      AppFeedback.error(context, ErrorText.of(error));
    }
  }

  @override
  void onBroadcastsConfirmed() {
    context.read<NotificationBloc>().add(
      LoadNotifications(token: widget.token),
    );
    _openDeferredPendingOrders();
  }

  void _openAccountMenu() {
    showSwiforaAccountSheet(
      context,
      fullName: _user.fullName,
      accountVerified: _user.accountVerified,
      onProfile: _openProfile,
      onAppTour: () => AppTour.show(context, steps: AppTourSteps.driver),
      onFeedback: () => Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => FeedbackScreen(token: widget.token)),
      ),
      onLogout: _logout,
      onDeleteAccount: () => Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) =>
              AccountDeletionScreen(token: widget.token, role: 'provider'),
        ),
      ),
    );
  }

  Future<void> _logout() async {
    NewOrderSound.stopRepeating();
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
    DeliveryLocationSharing.instance.stop();
    SocketService.instance.disconnect();
    context.read<AuthBloc>().add(LogoutEvent());
    Navigator.pushAndRemoveUntil(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (route) => false,
    );
  }

  /// Bottom-nav "Earnings": scroll to the financial summary.
  void _showEarnings() {
    final target = _financeKey.currentContext;
    if (target != null) {
      Scrollable.ensureVisible(
        target,
        duration: const Duration(milliseconds: 250),
        curve: Curves.easeOut,
      );
    }
  }

  /// "سجل الأرباح": the last 12 months, each opening its days.
  void _openEarningsHistory() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => EarningsHistoryScreen(token: widget.token),
      ),
    );
  }

  /// The new orders. Not loaded yet (or empty while the count says there
  /// are some): load them and open them on this same tap.
  Future<void> _openPendingOrders() async {
    if (_loadingList != null) return;
    final state = context.read<ProviderBloc>().state;
    var orders = state is ProviderStatsLoaded ? state.pendingOrders : null;
    if (orders == null || orders.isEmpty) {
      orders = await _loadFresh(
        'pending',
        (fresh) => LoadPendingOrders(token: widget.token, fresh: fresh),
      );
      if (!mounted) return;
      if (orders == null || orders.isEmpty) {
        _sayNothingToOpen(orders, 'no_new_orders', _openPendingOrders);
        return;
      }
    }
    _pushPendingOrders(orders);
  }

  /// The orders this driver offered on, opened on the first tap (loaded
  /// first when they are not yet).
  Future<void> _openOfferedOrders() async {
    if (_loadingList != null) return;
    final state = context.read<ProviderBloc>().state;
    var orders = state is ProviderStatsLoaded ? state.offeredOrders : null;
    if (orders == null || orders.isEmpty) {
      orders = await _loadFresh(
        'offered',
        (fresh) => LoadOfferedOrders(token: widget.token, fresh: fresh),
      );
      if (!mounted) return;
      if (orders == null || orders.isEmpty) {
        _sayNothingToOpen(orders, 'no_offered_orders', _openOfferedOrders);
        return;
      }
    }
    final offered = orders;
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => OfferedOrdersScreen(
          orders: offered,
          token: widget.token,
          onRefresh: () {
            context.read<ProviderBloc>().add(
              LoadOfferedOrders(token: widget.token),
            );
            context.read<ProviderBloc>().add(
              LoadProviderStats(token: widget.token),
            );
          },
        ),
      ),
    );
  }

  /// The banner's "عرض الطلبات": the screen of what is waiting, in this
  /// order: new orders, then this driver's offers, then their delivery.
  void _openPendingWork(ProviderStats s) {
    if (s.pendingOrdersCount > 0) {
      _openPendingOrders();
    } else if (s.offeredOrdersCount > 0) {
      _openOfferedOrders();
    } else {
      _openActiveOrders();
    }
  }

  void _openActiveOrders() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BlocProvider.value(
          value: context.read<ProviderBloc>(),
          child: ProviderActiveOrdersScreen(token: widget.token),
        ),
      ),
    ).then((_) {
      if (!mounted) return;
      context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
    });
  }

  void _openOrdersReport() {
    final providerBloc = context.read<ProviderBloc>();
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => RejectedOrdersScreen(token: widget.token),
      ),
    ).then((_) {
      providerBloc.add(LoadProviderStats(token: widget.token));
    });
  }

  Future<void> _refreshDashboard() async {
    if (mounted) {
      setState(() => _adRefreshTick += 1);
    }

    final bloc = context.read<ProviderBloc>();
    bloc.add(LoadProviderStats(token: widget.token));
    bloc.add(LoadPendingOrders(token: widget.token));
    bloc.add(LoadOfferedOrders(token: widget.token));
    await bloc.stream.firstWhere(
      (state) => state is ProviderStatsLoaded || state is ProviderError,
    );
  }

  /// [cards] side by side with equal widths and a small gap between them.
  /// The three counts in one strip, split by thin lines (approved
  /// «واضح وكبير», 2026-12-15).
  static Widget _buildStatsStrip(List<Widget> cells) => SwiforaCard(
    padding: EdgeInsets.zero,
    child: IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < cells.length; i++) ...[
            if (i > 0) const VerticalDivider(width: 1, thickness: 1),
            Expanded(child: cells[i]),
          ],
        ],
      ),
    ),
  );

  int _pendingWorkCount(ProviderStats s) =>
      s.pendingOrdersCount + s.offeredOrdersCount + s.activeOrdersCount;

  Widget _buildDashboard(BuildContext context, ProviderStats s) {
    final theme = Theme.of(context);
    final pendingWorkCount = _pendingWorkCount(s);
    final refreshFailed = () {
      final state = context.read<ProviderBloc>().state;
      return state is ProviderStatsLoaded && state.refreshError != null;
    }();

    // SafeArea(false top) keeps the last action row clear of the system
    // navigation/gesture inset on the bottom edge (UX01-006/007).
    return SafeArea(
      top: false,
      // Centred across, at the top down: centred both ways, a page shorter
      // than the screen sat mid-screen and jumped up as cards arrived.
      child: Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            maxWidth: Responsive.maxReadableContentWidth,
          ),
          child: RefreshIndicator(
            onRefresh: _refreshDashboard,
            child: SingleChildScrollView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: Responsive.pageInsets(context),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // A short greeting (approved «واضح وكبير», 2026-12-15).
                  Text(
                    AppLocalization.get(context, 'driver_greeting'),
                    style: theme.textTheme.headlineMedium,
                  ),
                  const SizedBox(height: AppSpacing.xxs),
                  NameWithBadge(
                    key: const Key('driverHomeFullName'),
                    name: _user.fullName,
                    verified: _user.accountVerified,
                    maxLines: 2,
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: theme.colorScheme.primary,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    AppLocalization.get(context, 'driver_greeting_subtitle'),
                    style: theme.textTheme.bodyMedium,
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  _buildAvailabilityCard(context, s),
                  const SizedBox(height: AppSpacing.sm),
                  // «مواعيد دوامي»: the availability on and off by itself.
                  SwiforaActionRow(
                    tapKey: const Key('providerWorkHours'),
                    icon: Icons.schedule_outlined,
                    tone: AppTone.primary,
                    title: AppLocalization.get(context, 'work_hours_title'),
                    subtitle: AppLocalization.get(
                      context,
                      'work_hours_row_hint',
                    ),
                    onTap: _openWorkHours,
                  ),
                  if (!s.isAvailable) ...[
                    const SizedBox(height: AppSpacing.md),
                    _buildOrdersPausedCard(context, s),
                  ],
                  // Advertisements: right after the main card and before
                  // the orders (same place on the customer's home).
                  AdBannerCarousel(
                    token: widget.token,
                    refreshTick: _adRefreshTick,
                    events: _adEvents,
                  ),
                  const SizedBox(height: AppSpacing.lg),
                  // While reception is paused (by the driver or by a
                  // commission freeze) only new-order work is faded and
                  // disabled. The delivery under way, paying the
                  // commission, invoices, earnings and settings stay usable.
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // A payment is due or the service is frozen:
                      // always shown, whatever the commission-card
                      // setting is.
                      if (s.commissionBilling.asksToPay(
                        s.totalCommissionDue,
                      )) ...[
                        CommissionBillingBanner(
                          billing: s.commissionBilling,
                          dueAmount: s.totalCommissionDue,
                          onPay: () => _openCommissionPayment(s),
                        ),
                        const SizedBox(height: AppSpacing.md),
                      ],
                      if (pendingWorkCount > 0) ...[
                        _pausedWhenUnavailable(
                          s,
                          key: const Key('pausedPendingWorkBanner'),
                          child: _buildPendingWorkBanner(
                            context,
                            s,
                            pendingWorkCount,
                          ),
                        ),
                        const SizedBox(height: AppSpacing.md),
                      ],
                      SwiforaSectionTitle(
                        title: AppLocalization.get(
                          context,
                          'driver_orders_section',
                        ),
                      ),
                      if (refreshFailed)
                        Padding(
                          padding: const EdgeInsetsDirectional.only(
                            bottom: AppSpacing.sm,
                          ),
                          child: Text(
                            AppLocalization.get(context, 'stale_figures_note'),
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: theme.colorScheme.error,
                            ),
                          ),
                        ),
                      // The three counts always, 0 included (the owner,
                      // 2026-12-08): the driver sees at once what waits for
                      // them, and each opens its list.
                      _buildStatsStrip([
                        _pausedWhenUnavailable(
                          s,
                          key: const Key('pausedPendingOrders'),
                          child: _buildStatCard(
                            context,
                            key: const Key('statPendingOrders'),
                            count: s.pendingOrdersCount,
                            label: AppLocalization.get(
                              context,
                              'stat_new_requests',
                            ),
                            semanticTitle: AppLocalization.get(
                              context,
                              'pending_orders_btn',
                            ),
                            tone: AppTone.primary,
                            loading: _loadingList == 'pending',
                            onTap: _openPendingOrders,
                          ),
                        ),
                        _pausedWhenUnavailable(
                          s,
                          key: const Key('pausedOfferedOrders'),
                          child: _buildStatCard(
                            context,
                            key: const Key('statOfferedOrders'),
                            count: s.offeredOrdersCount,
                            label: AppLocalization.get(
                              context,
                              'stat_my_offers',
                            ),
                            semanticTitle: AppLocalization.get(
                              context,
                              'offered_orders_btn',
                            ),
                            tone: AppTone.warning,
                            loading: _loadingList == 'offered',
                            onTap: _openOfferedOrders,
                          ),
                        ),
                        _buildStatCard(
                          context,
                          key: const Key('statActiveOrders'),
                          count: s.activeOrdersCount,
                          label: AppLocalization.get(
                            context,
                            'stat_active_delivery',
                          ),
                          semanticTitle: AppLocalization.get(
                            context,
                            'active_orders_btn',
                          ),
                          tone: AppTone.success,
                          onTap: _openActiveOrders,
                        ),
                      ]),
                      if (s.activeOrdersCount > 0) ...[
                        const SizedBox(height: AppSpacing.md),
                        _buildActiveDeliveryCard(
                          context,
                          s.activeOrdersCount,
                          batch: s.storeBatch,
                        ),
                      ],
                      const SizedBox(height: AppSpacing.md),
                      SwiforaActionRow(
                        tapKey: const Key('ordersReportRow'),
                        icon: Icons.assignment_outlined,
                        tone: AppTone.neutral,
                        title: AppLocalization.get(
                          context,
                          'rejected_orders_btn',
                        ),
                        count: s.ordersReportCount,
                        onTap: _openOrdersReport,
                      ),
                      const SizedBox(height: AppSpacing.lg),
                      KeyedSubtree(
                        key: _financeKey,
                        child: SwiforaSectionTitle(
                          title: AppLocalization.get(
                            context,
                            'financial_summary_section',
                          ),
                        ),
                      ),
                      _buildEarnings(context, s),
                      const SizedBox(height: AppSpacing.md),
                      SwiforaActionRow(
                        tapKey: const Key('earningsHistoryRow'),
                        icon: Icons.calendar_month_outlined,
                        tone: AppTone.success,
                        title: AppLocalization.get(context, 'earnings_history'),
                        subtitle: AppLocalization.get(
                          context,
                          'earnings_history_subtitle',
                        ),
                        onTap: _openEarningsHistory,
                      ),
                      const SizedBox(height: AppSpacing.md),
                      _buildCommissionCard(context, s),
                      const SizedBox(height: AppSpacing.md),
                      const SizedBox(height: AppSpacing.sm),
                      SwiforaSectionTitle(
                        title: AppLocalization.get(
                          context,
                          'work_settings_section',
                        ),
                      ),
                      GovernorateScopeCard(
                        key: ValueKey(
                          '${_user.area}-${_user.governorate}-$_governorateLevel',
                        ),
                        token: widget.token,
                        initialEnabled: _governorateLevel,
                        isProvider: true,
                        governorateName: _user.governorate.trim().isNotEmpty
                            ? _user.governorate
                            : _user.area,
                        onChanged: (enabled) {
                          setState(() => _governorateLevel = enabled);
                          // The server joins the governorate socket room only
                          // when the setting is enabled; reconnect to apply it.
                          SocketService.instance.connect(
                            token: widget.token,
                            area: ApiConfig.detectedArea,
                          );
                          context.read<ProviderBloc>().add(
                            LoadPendingOrders(token: widget.token),
                          );
                          context.read<ProviderBloc>().add(
                            LoadProviderStats(token: widget.token),
                          );
                        },
                      ),
                      const SizedBox(height: AppSpacing.md),
                      CrossGovernorateCard(
                        token: widget.token,
                        initialEnabled: _crossGovOptIn,
                        governorateName: LocationCatalog.localize(
                          context,
                          _user.governorate.trim().isNotEmpty
                              ? _user.governorate
                              : _user.area,
                        ),
                        onChanged: (enabled) {
                          setState(() => _crossGovOptIn = enabled);
                          // Say where the driver is right away.
                          if (enabled) {
                            LocationService.syncToBackend(widget.token);
                          }
                        },
                      ),
                    ],
                  ),
                  // Last on the home (the owner, 2026-12-18).
                  const SizedBox(height: AppSpacing.md),
                  InsuranceWalletRow(token: widget.token, customer: false),
                  const SizedBox(height: AppSpacing.xl),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// One "quick overview" counter that opens its list.
  /// New-order work (new requests, sent offers) faded and disabled while
  /// reception is paused. Nothing else on the page is.
  Widget _pausedWhenUnavailable(
    ProviderStats s, {
    required Key key,
    required Widget child,
  }) {
    return IgnorePointer(
      key: key,
      ignoring: !s.isAvailable,
      child: AnimatedOpacity(
        opacity: s.isAvailable ? 1 : 0.38,
        duration: const Duration(milliseconds: 180),
        child: child,
      ),
    );
  }

  Widget _buildStatCard(
    BuildContext context, {
    required Key key,
    required int count,
    required String label,
    required String semanticTitle,
    required AppTone tone,
    required VoidCallback onTap,
    bool loading = false,
  }) {
    final theme = Theme.of(context);
    final style = appToneStyle(context, tone);
    return Semantics(
      button: true,
      label: '$semanticTitle: $count',
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        key: key,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsetsDirectional.symmetric(
            horizontal: AppSpacing.xs,
            vertical: AppSpacing.md,
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              // The number keeps its place while its list loads.
              Stack(
                alignment: Alignment.center,
                children: [
                  Visibility.maintain(
                    visible: !loading,
                    child: Text(
                      '$count',
                      style: theme.textTheme.headlineLarge?.copyWith(
                        color: style.solid,
                      ),
                    ),
                  ),
                  if (loading) const AppButtonLoadingIndicator(size: 24),
                ],
              ),
              const SizedBox(height: AppSpacing.xxs),
              Text(
                label,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.bodyMedium,
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Shortcut to the delivery in progress (details live in the active
  /// orders screen; the dashboard only knows the count).
  /// The orders of one store with this driver (up to 3, the owner
  /// 2026-12-20): room for more before pick-up, or the full count.
  Widget? _storeBatchNote(BuildContext context, StoreBatch? batch) {
    if (batch == null || (!batch.open && batch.count < 2)) return null;
    final store = batch.displayName;
    if (batch.open) {
      return StoreBatchNote(
        key: const Key('storeBatchOpenNote'),
        text: AppLocalization.get(context, 'store_batch_open')
            .replaceFirst('%1', '${batch.count}')
            .replaceFirst('%2', '${batch.max}')
            .replaceFirst('%3', store),
        action: OutlinedButton.icon(
          key: const Key('storeBatchSeeOrders'),
          onPressed: _openPendingOrders,
          icon: const Icon(Icons.storefront_outlined),
          label: Text(AppLocalization.get(context, 'store_batch_see_orders')),
        ),
      );
    }
    return StoreBatchNote(
      key: const Key('storeBatchFullNote'),
      text: AppLocalization.get(
        context,
        'store_batch_full',
      ).replaceFirst('%1', '${batch.count}').replaceFirst('%2', store),
    );
  }

  Widget _buildActiveDeliveryCard(
    BuildContext context,
    int activeCount, {
    StoreBatch? batch,
  }) {
    final batchNote = _storeBatchNote(context, batch);
    final theme = Theme.of(context);
    if (_activeOrderFor != activeCount) {
      _activeOrderFor = activeCount;
      unawaited(_loadActiveOrder());
    }
    final route = _activeRouteText(context);
    return SwiforaCard(
      borderColor: appToneStyle(context, AppTone.success).border,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const SwiforaIconTile(
                icon: Icons.local_shipping_outlined,
                tone: AppTone.success,
                size: 48,
              ),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      AppLocalization.get(context, 'active_delivery_title'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      route ??
                          AppLocalization.get(context, 'active_delivery_body'),
                      key: const Key('activeDeliveryRoute'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: route == null
                          ? theme.textTheme.bodySmall
                          : theme.textTheme.bodyMedium?.copyWith(
                              fontWeight: FontWeight.w600,
                            ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (batchNote != null) ...[
            const SizedBox(height: AppSpacing.md),
            batchNote,
          ],
          const SizedBox(height: AppSpacing.md),
          ElevatedButton.icon(
            key: const Key('followDeliveryButton'),
            onPressed: _openActiveOrders,
            icon: const Icon(Icons.map_outlined),
            label: Text(AppLocalization.get(context, 'follow_delivery')),
          ),
        ],
      ),
    );
  }

  /// The first delivery under way (started first, else accepted).
  Future<void> _loadActiveOrder() async {
    try {
      final orders = await _providerService.getMyOrders(widget.token);
      Map<String, dynamic>? pick(String status) {
        for (final order in orders) {
          if (order['status'] == status) return order;
        }
        return null;
      }

      final order = pick('fulfilling') ?? pick('accepted');
      if (mounted) setState(() => _activeOrder = order);
    } catch (_) {
      // The card keeps its general line.
    }
  }

  /// "من nimer إلى بيت لحم" (a store order), or "التوصيل إلى: بيت لحم".
  String? _activeRouteText(BuildContext context) {
    final order = _activeOrder;
    if (order == null) return null;
    final to = [
      LocationCatalog.localize(context, (order['area'] ?? '').toString()),
      (order['location'] ?? '').toString().trim(),
    ].where((part) => part.trim().isNotEmpty).join(' · ');
    if (to.isEmpty) return null;
    final store = order['store'];
    final from =
        (store is Map ? store['name'] : order['storeName'])
            ?.toString()
            .trim() ??
        '';
    if (from.isEmpty) {
      return '${AppLocalization.get(context, 'route_deliver_to')}: $to';
    }
    return AppLocalization.get(
      context,
      'active_delivery_route',
    ).replaceAll('%from', from).replaceAll('%to', to);
  }

  Widget _buildOrdersPausedCard(BuildContext context, ProviderStats s) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.warning);
    final hasOrders = s.pendingOrdersCount > 0;
    final message = hasOrders
        ? AppLocalization.get(
            context,
            'orders_paused_pending',
          ).replaceAll('%d', '${s.pendingOrdersCount}')
        : AppLocalization.get(context, 'orders_paused_empty');

    return Material(
      color: tone.background,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadiusDirectional.circular(AppRadius.xl),
        side: BorderSide(color: tone.border),
      ),
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              Icons.pause_circle_outline,
              color: tone.foreground,
              size: AppSizes.iconLg,
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    AppLocalization.get(context, 'orders_paused_title'),
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: tone.foreground,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xs),
                  Text(
                    message,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: tone.foreground,
                      height: 1.45,
                    ),
                  ),
                  const SizedBox(height: AppSpacing.xs),
                  Text(
                    AppLocalization.get(context, 'orders_paused_support_hint'),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: tone.foreground.withValues(alpha: 0.82),
                      fontSize: 11.5,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.md),
            Container(
              constraints: const BoxConstraints(minWidth: 42),
              padding: const EdgeInsetsDirectional.symmetric(
                horizontal: AppSpacing.sm,
                vertical: AppSpacing.xs,
              ),
              decoration: BoxDecoration(
                color: tone.solid,
                borderRadius: BorderRadiusDirectional.circular(AppRadius.pill),
              ),
              child: Text(
                '${s.pendingOrdersCount}',
                textAlign: TextAlign.center,
                style: theme.textTheme.titleMedium?.copyWith(
                  color: tone.onSolid,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// "الإبلاغ": about a customer or a store (audit 2026-12-10).
  void _openReportCustomer() {
    showReportChooser(
      context,
      token: widget.token,
      types: const ['user', 'store'],
    );
  }

  Future<void> _openSupport() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => SupportChatScreen(token: widget.token)),
    );

    if (mounted) {
      _loadSupportUnreadCount();
    }
  }

  /// «مواعيد دوامي»; saved with auto on, the availability may have moved.
  Future<void> _openWorkHours() async {
    final saved = await Navigator.of(context).push<StoreHoursSaved>(
      MaterialPageRoute(
        builder: (_) => DriverWorkHoursScreen(token: widget.token),
      ),
    );
    if (saved == null || !mounted) return;
    context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
  }

  Widget _buildAvailabilityCard(BuildContext context, ProviderStats s) {
    final theme = Theme.of(context);
    final tone = appToneStyle(
      context,
      s.isAvailable ? AppTone.success : AppTone.danger,
    );
    // Says the state itself (the owner, 2026-12-08): "متاح لاستقبال
    // الطلبات" or "متوقف عن استقبال الطلبات", then what it means.
    final title = AppLocalization.get(
      context,
      s.isAvailable ? 'availability_on_title' : 'availability_off_title',
    );
    final section = AppLocalization.get(context, 'availability_title');
    final status = AppLocalization.get(
      context,
      s.isAvailable ? 'availability_on_short' : 'availability_off_short',
    );

    return Semantics(
      button: true,
      toggled: s.isAvailable,
      enabled: !_updatingAvailability,
      label: '$section. $title. $status',
      excludeSemantics: true,
      child: Material(
        color: tone.background,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadiusDirectional.circular(AppRadius.xl),
          side: BorderSide(color: tone.solid, width: 2),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: const Key('providerAvailabilityToggle'),
          onTap: _updatingAvailability
              ? null
              : () => _setAvailability(!s.isAvailable),
          child: Padding(
            padding: const EdgeInsetsDirectional.only(
              start: AppSpacing.lg,
              end: AppSpacing.md,
              top: AppSpacing.md,
              bottom: AppSpacing.md,
            ),
            child: Row(
              children: [
                Icon(
                  s.isAvailable
                      ? Icons.check_circle_rounded
                      : Icons.pause_circle_rounded,
                  color: tone.solid,
                  size: AppSizes.iconMd,
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        title,
                        style: theme.textTheme.titleMedium?.copyWith(
                          color: tone.foreground,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      const SizedBox(height: AppSpacing.xxs),
                      Text(
                        status,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: tone.foreground,
                        ),
                      ),
                    ],
                  ),
                ),
                // Visual state only; the whole row is the tap target.
                ExcludeSemantics(
                  child: IgnorePointer(
                    child: Switch(
                      activeTrackColor: tone.solid,
                      activeThumbColor: tone.onSolid,
                      value: s.isAvailable,
                      onChanged: _updatingAvailability ? null : (_) {},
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

  Widget _buildPendingWorkBanner(
    BuildContext context,
    ProviderStats s,
    int total,
  ) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.warning);

    // The button under the text, full width: beside it the text wrapped
    // onto three lines.
    return SwiforaCard(
      color: tone.background,
      borderColor: tone.border,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  color: tone.solid.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(AppRadius.lg),
                ),
                child: Icon(
                  Icons.notifications_active_outlined,
                  color: tone.solid,
                ),
              ),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      AppLocalization.get(
                        context,
                        'pending_items_alert',
                      ).replaceAll('%d', '$total'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: tone.foreground,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: AppSpacing.xxs),
                    Text(
                      AppLocalization.get(context, 'awaiting_your_price'),
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: tone.foreground,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.md),
          FilledButton(
            key: const Key('viewRequestsButton'),
            style: FilledButton.styleFrom(
              backgroundColor: tone.solid,
              foregroundColor: tone.onSolid,
            ),
            onPressed: () => _openPendingWork(s),
            child: Text(AppLocalization.get(context, 'view_requests')),
          ),
        ],
      ),
    );
  }

  Widget _buildEarnings(BuildContext context, ProviderStats s) {
    final dailyCard = _buildMetricCard(
      context,
      label: AppLocalization.get(context, 'daily_earnings'),
      value: moneyText(s.dailyEarnings),
      tone: AppTone.info,
      footer: _buildMetricFooter(
        context,
        tone: AppTone.info,
        count: '${s.dailyOrderCount}',
        labelKey: 'today_orders',
      ),
    );

    final monthlyCard = _buildMetricCard(
      context,
      label: AppLocalization.get(context, 'monthly_earnings'),
      value: moneyText(s.monthlyEarnings),
      tone: AppTone.success,
      footer: _buildMetricFooter(
        context,
        tone: AppTone.success,
        count: '${s.totalSuccessful}',
        labelKey: 'successful_orders',
      ),
    );

    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth < 330) {
          return Column(
            children: [
              dailyCard,
              const SizedBox(height: AppSpacing.md),
              monthlyCard,
            ],
          );
        }

        return IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: dailyCard),
              const SizedBox(width: AppSpacing.md),
              Expanded(child: monthlyCard),
            ],
          ),
        );
      },
    );
  }

  Widget _buildMetricFooter(
    BuildContext context, {
    required AppTone tone,
    required String count,
    required String labelKey,
  }) {
    final theme = Theme.of(context);
    final toneStyle = appToneStyle(context, tone);

    return Row(
      children: [
        Text(
          count,
          style: theme.textTheme.labelLarge?.copyWith(
            color: toneStyle.foreground,
            fontWeight: FontWeight.bold,
          ),
        ),
        const SizedBox(width: AppSpacing.xs),
        Flexible(
          child: Text(
            AppLocalization.get(context, labelKey).trim(),
            style: theme.textTheme.bodySmall?.copyWith(
              color: toneStyle.foreground,
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildMetricCard(
    BuildContext context, {
    required String label,
    required String value,
    required AppTone tone,
    Widget? footer,
  }) {
    final theme = Theme.of(context);
    final toneStyle = appToneStyle(context, tone);

    return Material(
      color: toneStyle.background,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadiusDirectional.circular(AppRadius.xl),
        side: BorderSide(color: toneStyle.border),
      ),
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: toneStyle.foreground,
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              value,
              style: theme.textTheme.headlineMedium?.copyWith(
                color: toneStyle.foreground,
                fontWeight: FontWeight.bold,
              ),
            ),
            if (footer != null) ...[
              const SizedBox(height: AppSpacing.xs),
              footer,
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildCommissionCard(BuildContext context, ProviderStats s) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.warning);

    return Material(
      key: const Key('driverCommissionCard'),
      color: tone.background,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadiusDirectional.circular(AppRadius.xl),
        side: BorderSide(color: tone.border),
      ),
      child: Padding(
        padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              AppLocalization.get(context, 'platform_commission'),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: tone.foreground,
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              moneyText(s.totalCommissionDue),
              style: theme.textTheme.headlineMedium?.copyWith(
                color: tone.foreground,
                fontWeight: FontWeight.bold,
              ),
            ),
            PayNowLine(
              owed: s.totalCommissionDue,
              payable: s.commissionBilling.payable,
              color: tone.foreground,
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              AppLocalization.get(context, 'commission_due_note'),
              style: theme.textTheme.bodySmall?.copyWith(
                color: tone.foreground.withValues(alpha: 0.84),
              ),
            ),
            // Under one shekel waits for next time (the owner, 2026-12-23).
            if (s.commissionBilling.payableOf(s.totalCommissionDue) >= 1 ||
                s.commissionBilling.isFrozen) ...[
              const SizedBox(height: AppSpacing.md),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  key: const Key('payCommissionButton'),
                  onPressed: () => _openCommissionPayment(s),
                  icon: const Icon(Icons.payments_outlined, size: 20),
                  label: Text(AppLocalization.get(context, 'pay_now')),
                  style: FilledButton.styleFrom(
                    backgroundColor: theme.colorScheme.primary,
                    foregroundColor: theme.colorScheme.onPrimary,
                    padding: const EdgeInsets.symmetric(
                      vertical: AppSpacing.md,
                    ),
                  ),
                ),
              ),
            ],
            const SizedBox(height: AppSpacing.xs),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                key: const Key('driverInvoicesButton'),
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => DriverInvoicesScreen(token: widget.token),
                  ),
                ),
                icon: Icon(
                  Icons.receipt_long_outlined,
                  size: AppSizes.iconSm,
                  color: tone.foreground,
                ),
                label: Text(
                  AppLocalization.get(context, 'my_invoices'),
                  style: TextStyle(
                    color: tone.foreground,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                style: TextButton.styleFrom(
                  minimumSize: const Size(0, AppSizes.minTouchTarget),
                ),
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            Divider(height: 1, color: tone.border),
            const SizedBox(height: AppSpacing.sm),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  Icons.share_outlined,
                  size: 16,
                  color: tone.foreground.withValues(alpha: 0.8),
                ),
                const SizedBox(width: AppSpacing.xs),
                Expanded(
                  child: Text(
                    AppLocalization.get(context, 'recommend_driver_share_hint'),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: tone.foreground.withValues(alpha: 0.86),
                      height: 1.4,
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

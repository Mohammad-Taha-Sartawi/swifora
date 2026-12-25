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
import '../services/date_format.dart';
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
import '../services/app_link_opener.dart';
import '../widgets/cross_governorate_card.dart';
import '../widgets/governorate_scope_card.dart';
import 'commission_payment_screen.dart';
import 'driver_dues_help_screen.dart';
import 'driver_invoices_screen.dart';
import 'driver_papers_screen.dart';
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
import '../widgets/driver_dues_card.dart';
import '../widgets/driver_home_parts.dart';
import '../services/app_features.dart';
import '../services/driver_papers_service.dart';
import '../services/papers_draft.dart';
import '../services/vehicle_papers.dart';

/// The driver's pages behind the bottom navigation: the home, «الأرباح» and
/// «إعدادات العمل» (opened from the home).
enum _DriverSection { home, earnings, workSettings }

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
  // The delivery under way, for its route on the dashboard card. Loaded again
  // with every refresh of the stats: the next delivery has the same count.
  Map<String, dynamic>? _activeOrder;
  ProviderStats? _activeOrderFor;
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

  /// The part of this screen on show; the live updates run under all.
  _DriverSection _section = _DriverSection.home;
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
    // Android closed the app while he was photographing a paper: back to it,
    // with the picture.
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final note = await PapersDraft.note(PapersDraft.driver);
      final taking = note?['taking']?.toString() ?? '';
      if (taking.isNotEmpty && mounted) unawaited(_openPapers());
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
        'earnings': _openEarningsHistory,
        'work_hours': () => unawaited(_openWorkHours()),
        'insurance_wallet': () => openInsuranceWallet(context, widget.token),
      },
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
          } else {
            // His papers were accepted, or a stop for them began or ended:
            // the vehicle may have changed.
            unawaited(_refreshCurrentUser());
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
      // The team refused his papers without a stop: only this says so.
      SocketService.instance.onNotificationNew.listen((notice) {
        if (!mounted || !isPapersNotice(notice)) return;
        context.read<ProviderBloc>().add(
          LoadProviderStats(token: widget.token),
        );
      }),
    ]);
    // Frozen for an unpaid commission, or a refused request to delete the
    // account: the red window.
    listenForImportantNotices(SocketService.instance.onNotificationNew);

    _broadcastSub = SocketService.instance.onBroadcast.listen((_) {
      if (!mounted) return;
      // A message from the dashboard: refresh the list and show it as a
      // pop-up (it stays pinned in the notifications for 7 days). It does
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
      if (text.isEmpty) return;
      final notice = {'title': message.title, ...message.data};
      final papers = isPapersNotice(notice);
      AppFeedback.info(
        context,
        text,
        actionLabel: papers
            ? AppLocalization.get(context, 'live_open_action')
            : null,
        onAction: papers ? () => _openFromPush(notice) : null,
      );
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
    if (AppLinkOpener.home == _adEvents.links) AppLinkOpener.home = null;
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
      // Back from the earnings or the work settings: the home first.
      child: PopScope(
        canPop: _section == _DriverSection.home,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) _show(_DriverSection.home);
        },
        child: Scaffold(
          bottomNavigationBar: SwiforaBottomNav(
            selectedIndex: _section == _DriverSection.earnings ? 2 : 0,
            items: [
              SwiforaNavItem(
                icon: Icons.home_outlined,
                selectedIcon: Icons.home_rounded,
                labelKey: 'nav_home',
                onTap: () => _show(_DriverSection.home),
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
                onTap: () => _show(_DriverSection.earnings),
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
                    child: DemoSwitchBar(
                      user: widget.user,
                      token: widget.token,
                    ),
                  ),
                if (_section == _DriverSection.home)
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
                          onPressed: _openReportCustomer,
                        ),
                      ],
                    ),
                  ),
                // Until the sign-up email's link is opened.
                if (_section == _DriverSection.home)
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
                            return switch (_section) {
                              _DriverSection.home => _buildDashboard(
                                context,
                                state.stats,
                              ),
                              _DriverSection.earnings => _buildEarningsPage(
                                context,
                                state.stats,
                              ),
                              _DriverSection.workSettings =>
                                _buildWorkSettingsPage(context),
                            };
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
    if (!AppFeatures.instance.isOn(AppFeature.ratings)) return;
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
  AppLinkOpener get broadcastLinks => _adEvents.links;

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
      onAppTour: () {
        // The tour lights the home's own buttons.
        _show(_DriverSection.home);
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) AppTour.show(context, steps: AppTourSteps.driver);
        });
      },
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

  void _show(_DriverSection section) {
    if (_section != section) setState(() => _section = section);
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
    // The new orders opened: they stop ringing, here and from the server.
    NewOrderSound.seen('order');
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

  /// One of this screen's pages: centred, top down, pulled to refresh, clear
  /// of the system inset; [action] stays under it while it scrolls.
  Widget _page(
    BuildContext context, {
    required List<Widget> children,
    Widget? action,
  }) {
    return SafeArea(
      top: false,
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
                  onRefresh: _refreshDashboard,
                  child: SingleChildScrollView(
                    key: PageStorageKey('driver_${_section.name}'),
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: Responsive.pageInsets(context),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: children,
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
    );
  }

  /// The home (the look the owner approved 2026-12-23): on one screen, with
  /// one big button at the bottom. The money and the work settings have their
  /// own pages.
  Widget _buildDashboard(BuildContext context, ProviderStats s) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final refreshFailed = () {
      final state = context.read<ProviderBloc>().state;
      return state is ProviderStatsLoaded && state.refreshError != null;
    }();
    const gap = SizedBox(height: AppSpacing.md);

    return _page(
      context,
      action: _buildMainAction(context, s),
      children: [
        NameWithBadge(
          key: const Key('driverHomeFullName'),
          name: _user.fullName,
          verified: _user.accountVerified,
          maxLines: 1,
          style: theme.textTheme.titleMedium?.copyWith(
            color: theme.colorScheme.primary,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        DriverAvailabilityStrip(
          available: s.isAvailable,
          updating: _updatingAvailability,
          onChanged: _setAvailability,
        ),
        gap,
        // A payment is due or the service is frozen: always first.
        if (s.commissionBilling.asksToPay(s.totalCommissionDue)) ...[
          CommissionBillingBanner(
            billing: s.commissionBilling,
            dueAmount: s.totalCommissionDue,
            onPay: () => _openCommissionPayment(s),
          ),
          gap,
        ],
        if (_papersRow(s) case final row?) ...[row, gap],
        _buildNowCard(context, s),
        // Advertisements: right after the main card and before the orders
        // (same place on the customer's home).
        AdBannerCarousel(
          token: widget.token,
          refreshTick: _adRefreshTick,
          events: _adEvents,
        ),
        gap,
        if (refreshFailed)
          Padding(
            padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
            child: Text(
              t('stale_figures_note'),
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
          ),
        // The three counts always, 0 included (the owner, 2026-12-08): the
        // driver sees at once what waits for them, and each opens its list.
        // While reception is paused only new-order work is faded and
        // disabled; the delivery under way stays usable.
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: _pausedWhenUnavailable(
                  s,
                  key: const Key('pausedPendingOrders'),
                  child: DriverCountTile(
                    tapKey: const Key('statPendingOrders'),
                    count: s.pendingOrdersCount,
                    label: t('stat_new_requests'),
                    semanticTitle: t('pending_orders_btn'),
                    tone: AppTone.warning,
                    loading: _loadingList == 'pending',
                    onTap: _openPendingOrders,
                  ),
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: _pausedWhenUnavailable(
                  s,
                  key: const Key('pausedOfferedOrders'),
                  child: DriverCountTile(
                    tapKey: const Key('statOfferedOrders'),
                    count: s.offeredOrdersCount,
                    label: t('stat_my_offers'),
                    semanticTitle: t('offered_orders_btn'),
                    tone: AppTone.neutral,
                    loading: _loadingList == 'offered',
                    onTap: _openOfferedOrders,
                  ),
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: DriverCountTile(
                  tapKey: const Key('statActiveOrders'),
                  count: s.activeOrdersCount,
                  label: t('stat_active_delivery'),
                  semanticTitle: t('active_orders_btn'),
                  tone: AppTone.primary,
                  onTap: _openActiveOrders,
                ),
              ),
            ],
          ),
        ),
        gap,
        SwiforaActionRow(
          tapKey: const Key('driverWorkSettingsRow'),
          icon: Icons.tune_rounded,
          tone: AppTone.primary,
          title: t('work_settings_section'),
          subtitle: t('work_settings_hint'),
          onTap: () => _show(_DriverSection.workSettings),
        ),
      ],
    );
  }

  /// What is going on now, in the order that matters to the driver: the
  /// delivery with them, being off, new orders, or nothing yet.
  Widget _buildNowCard(BuildContext context, ProviderStats s) {
    String t(String key) => AppLocalization.get(context, key);
    final today = Text(
      t('driver_today_line')
          .replaceAll('{amount}', moneyNumber(s.dailyEarnings))
          .replaceAll('{n}', '${s.dailyOrderCount}'),
      key: const Key('driverTodayLine'),
      style: const TextStyle(fontWeight: FontWeight.w800),
    );

    if (s.activeOrdersCount == 0) {
      // The one just delivered is never shown for the next one.
      _activeOrderFor = null;
      _activeOrder = null;
    }
    if (s.activeOrdersCount > 0) {
      if (!identical(_activeOrderFor, s)) {
        _activeOrderFor = s;
        unawaited(_loadActiveOrder());
      }
      final (from, to) = _activeRoute(context);
      final batchNote = _storeBatchNote(context, s.storeBatch);
      return DriverNowCard(
        key: const Key('driverNowActive'),
        tone: AppTone.primary,
        title: t('driver_now_active_title'),
        children: [
          if (s.activeOrdersCount > 1)
            Text(
              t(
                'driver_now_active_count',
              ).replaceAll('{n}', '${s.activeOrdersCount}'),
            ),
          if (to.isEmpty) Text(t('active_delivery_body')),
          if (to.isNotEmpty && from.isNotEmpty)
            DriverPlaceLine(icon: Icons.storefront_outlined, text: from),
          if (to.isNotEmpty)
            DriverPlaceLine(
              key: const Key('activeDeliveryRoute'),
              icon: Icons.place_outlined,
              text: to,
            ),
          ?batchNote,
        ],
      );
    }
    if (!s.isAvailable) {
      final frozen = s.commissionBilling.isFrozen;
      return DriverNowCard(
        key: const Key('driverNowOff'),
        title: t(frozen ? 'driver_now_frozen_title' : 'driver_now_off_title'),
        children: [
          if (!frozen) Text(t('driver_now_off_body')),
          if (s.pendingOrdersCount > 0)
            Text(
              t(
                'driver_now_off_waiting',
              ).replaceAll('{n}', '${s.pendingOrdersCount}'),
            ),
          today,
        ],
      );
    }
    if (s.pendingOrdersCount > 0) {
      final area = _latestPendingArea(context);
      return DriverNowCard(
        key: const Key('driverNowNew'),
        tone: AppTone.warning,
        count: s.pendingOrdersCount,
        title: t(
          s.pendingOrdersCount == 1 ||
                  (s.pendingOrdersCount > 10 &&
                      AppLocalization.of(context) == 'ar')
              ? 'driver_now_new_title_one'
              : 'driver_now_new_title',
        ),
        children: [
          if (area.isNotEmpty)
            Text(t('driver_now_new_last').replaceAll('{area}', area)),
        ],
      );
    }
    return DriverNowCard(
      key: const Key('driverNowNone'),
      title: t('driver_now_none_title'),
      children: [
        Text(
          s.offeredOrdersCount > 0
              ? t(
                  'driver_now_offers',
                ).replaceAll('{n}', '${s.offeredOrdersCount}')
              : t('driver_now_none_body'),
        ),
        today,
      ],
    );
  }

  /// The area the newest waiting order goes to; '' until the list loads.
  String _latestPendingArea(BuildContext context) {
    final state = context.read<ProviderBloc>().state;
    final orders = state is ProviderStatsLoaded ? state.pendingOrders : null;
    if (orders == null || orders.isEmpty) return '';
    String at(Map<String, dynamic> order) =>
        order['createdAt']?.toString() ?? '';
    final newest = orders.reduce((a, b) => at(b).compareTo(at(a)) > 0 ? b : a);
    final area = (newest['area'] ?? '').toString().trim();
    return area.isEmpty ? '' : LocationCatalog.localize(context, area);
  }

  /// The big button: the next thing to do.
  Widget _buildMainAction(BuildContext context, ProviderStats s) {
    String t(String key) => AppLocalization.get(context, key);
    if (s.activeOrdersCount > 0) {
      return DriverMainAction(
        buttonKey: const Key('followDeliveryButton'),
        icon: Icons.map_outlined,
        label: t('follow_delivery'),
        onPressed: _openActiveOrders,
      );
    }
    if (s.commissionBilling.isFrozen) {
      return DriverMainAction(
        buttonKey: const Key('mainPayButton'),
        icon: Icons.payments_outlined,
        label: t('pay_now'),
        onPressed: () => _openCommissionPayment(s),
      );
    }
    if (!s.isAvailable) {
      return DriverMainAction(
        buttonKey: const Key('startReceivingButton'),
        label: t('driver_action_start'),
        busy: _updatingAvailability,
        onPressed: () => _setAvailability(true),
      );
    }
    if (s.pendingOrdersCount > 0) {
      return DriverMainAction(
        buttonKey: const Key('viewRequestsButton'),
        icon: Icons.notifications_active_rounded,
        tone: AppTone.warning,
        label: t('driver_action_view'),
        busy: _loadingList == 'pending',
        onPressed: _openPendingOrders,
      );
    }
    return DriverMainAction(
      buttonKey: const Key('waitingForOrders'),
      label: t('driver_action_waiting'),
    );
  }

  Widget _pageTitle(BuildContext context, String key, {bool back = false}) {
    final title = Semantics(
      header: true,
      child: Text(
        AppLocalization.get(context, key),
        style: Theme.of(
          context,
        ).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w800),
      ),
    );
    return Padding(
      padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.md),
      child: back
          ? Row(
              children: [
                BackButton(onPressed: () => _show(_DriverSection.home)),
                const SizedBox(width: AppSpacing.xs),
                Expanded(child: title),
              ],
            )
          : title,
    );
  }

  /// «الأرباح»: what came in, what is owed line by line, and their papers.
  Widget _buildEarningsPage(BuildContext context, ProviderStats s) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    const gap = SizedBox(height: AppSpacing.md);
    void open(Widget screen) => Navigator.push(
      context,
      MaterialPageRoute<void>(builder: (_) => screen),
    );
    return _page(
      context,
      children: [
        _pageTitle(context, 'nav_earnings'),
        _buildEarnings(context, s),
        gap,
        DriverDuesCard(
          stats: s,
          onPay: () => _openCommissionPayment(s),
          onHelp: () => open(DriverDuesHelpScreen(dues: s.dues!)),
        ),
        gap,
        SwiforaActionRow(
          tapKey: const Key('driverInvoicesButton'),
          icon: Icons.receipt_long_outlined,
          tone: AppTone.primary,
          title: t('my_invoices'),
          onTap: () => open(DriverInvoicesScreen(token: widget.token)),
        ),
        gap,
        SwiforaActionRow(
          tapKey: const Key('earningsHistoryRow'),
          icon: Icons.calendar_month_outlined,
          tone: AppTone.primary,
          title: t('earnings_history'),
          subtitle: t('earnings_history_subtitle'),
          onTap: _openEarningsHistory,
        ),
        gap,
        InsuranceWalletRow(token: widget.token),
        gap,
        Row(
          children: [
            Icon(
              Icons.share_outlined,
              size: AppSizes.iconSm,
              color: theme.colorScheme.onSurfaceVariant,
            ),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              child: Text(
                t('recommend_driver_share_hint'),
                style: theme.textTheme.bodySmall,
              ),
            ),
          ],
        ),
      ],
    );
  }

  /// «إعدادات العمل»: the hours, and how far orders come from.
  Widget _buildWorkSettingsPage(BuildContext context) {
    const gap = SizedBox(height: AppSpacing.md);
    return _page(
      context,
      children: [
        _pageTitle(context, 'work_settings_section', back: true),
        // «مواعيد دوامي»: the availability on and off by itself.
        SwiforaActionRow(
          tapKey: const Key('providerWorkHours'),
          icon: Icons.schedule_outlined,
          tone: AppTone.primary,
          title: AppLocalization.get(context, 'work_hours_title'),
          subtitle: AppLocalization.get(context, 'work_hours_row_hint'),
          onTap: _openWorkHours,
        ),
        gap,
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
            // The server joins the governorate socket room only when the
            // setting is enabled; reconnect to apply it.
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
        gap,
        CrossGovernorateCard(
          token: widget.token,
          initialEnabled: _crossGovOptIn,
          forbiddenReason: _user.crossGovernorateForbidden,
          governorateName: LocationCatalog.localize(
            context,
            _user.governorate.trim().isNotEmpty
                ? _user.governorate
                : _user.area,
          ),
          onChanged: (enabled) {
            setState(() => _crossGovOptIn = enabled);
            // Say where the driver is right away.
            if (enabled) LocationService.syncToBackend(widget.token);
          },
        ),
      ],
    );
  }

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
      if (mounted && _activeOrderFor != null) {
        setState(() => _activeOrder = order);
      }
    } catch (_) {
      // The card keeps its general line until the next refresh.
    }
  }

  /// Where the delivery under way is from (a store's order) and to.
  (String, String) _activeRoute(BuildContext context) {
    final order = _activeOrder;
    if (order == null) return ('', '');
    final to = [
      LocationCatalog.localize(context, (order['area'] ?? '').toString()),
      (order['location'] ?? '').toString().trim(),
    ].where((part) => part.trim().isNotEmpty).join(' · ');
    final store = order['store'];
    final from =
        (store is Map ? store['name'] : order['storeName'])
            ?.toString()
            .trim() ??
        '';
    return (from, to);
  }

  /// "الإبلاغ": about a customer or a store (audit 2026-12-10).
  void _openReportCustomer() {
    showReportChooser(
      context,
      token: widget.token,
      types: const ['user', 'store'],
      recentOrders: () async {
        final lists = await Future.wait([
          _providerService.getMyOrders(widget.token),
          _providerService.getRejectedOrders(widget.token),
        ]);
        return driverReportOrders(lists[0], lists[1]);
      },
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

  /// His vehicle and its papers: orders stopped for a licence that ran out,
  /// the team's day for them or that orders stopped, refused, not sent yet,
  /// or with the team. Nothing once they are accepted.
  Widget? _papersRow(ProviderStats s) {
    String t(String key) => AppLocalization.get(context, key);
    final state = s.papersState;
    final waiting = state == PapersState.waiting;
    final over = s.licenceOver.isNotEmpty;
    final due = waiting || over ? null : s.papersDue;
    final refused = state == PapersState.refused;
    final dueText = due == null
        ? null
        : t(
            due.frozen ? 'papers_due_frozen' : 'papers_due_day',
          ).replaceFirst('{date}', due.dayText);
    final (tone, title, subtitle) = switch (state) {
      _ when over && waiting => (
        AppTone.warning,
        t('papers_home_waiting_title'),
        t('papers_licence_over_waiting'),
      ),
      _ when over => (
        AppTone.danger,
        t(refused ? 'papers_refused_title' : 'papers_licence_over_title'),
        t(
          'papers_licence_over',
        ).replaceFirst('{date}', formatServerDate(s.licenceOver)),
      ),
      _ when due != null || refused => (
        due?.frozen == true || (refused && due == null)
            ? AppTone.danger
            : AppTone.warning,
        t(refused ? 'papers_refused_title' : 'papers_due_title'),
        dueText ?? t('papers_home_refused_text'),
      ),
      PapersState.missing => (
        AppTone.primary,
        t('papers_home_missing_title'),
        t('papers_home_missing_text'),
      ),
      PapersState.waiting => (
        AppTone.info,
        t('papers_home_waiting_title'),
        t('papers_home_waiting_text'),
      ),
      _ => (null, '', ''),
    };
    if (tone == null) return null;
    return SwiforaActionRow(
      tapKey: Key(due != null ? 'driverPapersDue' : 'driverPapersState'),
      icon: Icons.folder_shared_outlined,
      tone: tone,
      emphasized: over || !waiting,
      title: title,
      subtitle: subtitle,
      onTap: _openPapers,
    );
  }

  /// «وثائقي»; a paper sent may end the stop, so the page is read again.
  Future<void> _openPapers() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => DriverPapersScreen(token: widget.token),
      ),
    );
    if (!mounted) return;
    context.read<ProviderBloc>().add(LoadProviderStats(token: widget.token));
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
}

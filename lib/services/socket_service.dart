import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import 'api_config.dart';
import 'important_notice.dart';
import 'session_token.dart';

class SocketService {
  static SocketService? _instance;
  io.Socket? _socket;

  final _newOrderController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _newOfferController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _offerAcceptedController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _offerNotSelectedController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _offerCancelledController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _offerWithdrawnController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _acceptanceRevokedController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _providerProfileUpdatedController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _orderStatusController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _deliveryConfirmationRequestedController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _deliveryConfirmationResultController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _notifCountController = StreamController<int>.broadcast();
  final _ratingReceivedController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _orderChatController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _storeOrderChatController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _notificationNewController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _supportReplyController =
      StreamController<Map<String, dynamic>>.broadcast();
  // The support team saw the user's lines (`support_read`): blue ticks.
  final _supportReadController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _broadcastController =
      StreamController<Map<String, dynamic>>.broadcast();
  final _accountDeletedController = StreamController<void>.broadcast();
  final _sessionRevokedController = StreamController<void>.broadcast();
  final _connectedController = StreamController<void>.broadcast();

  // "Something changed, reload it" events, sent by the server when the data
  // changes (often from the dashboard): see services/liveUpdates.js.
  late final Map<String, StreamController<void>> _liveControllers = {
    'ads_changed': StreamController<void>.broadcast(),
    'drivers_changed': StreamController<void>.broadcast(),
    'account_changed': StreamController<void>.broadcast(),
    'earnings_changed': StreamController<void>.broadcast(),
    'location_refresh_requested': StreamController<void>.broadcast(),
    // Orders from stores: one of this account's changed (both sides), and
    // a new one reached this store (it plays the new-order sound).
    'store_orders_changed': StreamController<void>.broadcast(),
    'store_order_new': StreamController<void>.broadcast(),
    // The store's account with the platform changed (a notice, a freeze,
    // a payment).
    'store_billing_changed': StreamController<void>.broadcast(),
    // A store opened or closed, or what customers see of it changed; a
    // store's list changed (the owner, 2026-12-17: seen at once).
    'stores_changed': StreamController<void>.broadcast(),
    'store_menu_changed': StreamController<void>.broadcast(),
    'features_changed': StreamController<void>.broadcast(),
    'legal_changed': StreamController<void>.broadcast(),
  };

  /// A store opened or closed, or its name, photos or hours changed: the
  /// customer's stores lists and store page read it again.
  Stream<void> get onStoresChanged =>
      _liveControllers['stores_changed']!.stream;

  /// A store's list (items, prices, sections) changed: its page reads it
  /// again.
  Stream<void> get onStoreMenuChanged =>
      _liveControllers['store_menu_changed']!.stream;

  /// The owner turned a feature of the app off or on (AppFeatures).
  Stream<void> get onFeaturesChanged =>
      _liveControllers['features_changed']!.stream;

  /// The owner asks to accept the new terms, or took it back.
  Stream<void> get onLegalChanged => _liveControllers['legal_changed']!.stream;

  /// One of this account's store orders changed (the customer's or the
  /// store's side): reload it.
  Stream<void> get onStoreOrdersChanged =>
      _liveControllers['store_orders_changed']!.stream;

  /// A new order reached this store.
  Stream<void> get onStoreOrderNew =>
      _liveControllers['store_order_new']!.stream;

  /// The store's account with the platform changed: reload it.
  Stream<void> get onStoreBillingChanged =>
      _liveControllers['store_billing_changed']!.stream;

  /// The server wants this driver's location now (an order from another
  /// governorate is about to be sent out).
  Stream<void> get onLocationRefreshRequested =>
      _liveControllers['location_refresh_requested']!.stream;

  /// Ads were added, edited, paused or removed in the dashboard.
  Stream<void> get onAdsChanged => _liveControllers['ads_changed']!.stream;

  /// Drivers' availability changed (customers' "drivers available" figure).
  Stream<void> get onDriversChanged =>
      _liveControllers['drivers_changed']!.stream;

  /// This user's own account was changed (e.g. edited by an admin).
  Stream<void> get onAccountChanged =>
      _liveControllers['account_changed']!.stream;

  /// A commission payment was recorded for this driver.
  Stream<void> get onEarningsChanged =>
      _liveControllers['earnings_changed']!.stream;

  /// Delivers a live event as if the server had sent it (tests only).
  @visibleForTesting
  void debugReceiveLiveEvent(String event) =>
      _liveControllers[event]?.add(null);

  Stream<Map<String, dynamic>> get onNewOrder => _newOrderController.stream;
  Stream<Map<String, dynamic>> get onNewOffer => _newOfferController.stream;
  Stream<Map<String, dynamic>> get onOfferAccepted =>
      _offerAcceptedController.stream;
  Stream<Map<String, dynamic>> get onOfferNotSelected =>
      _offerNotSelectedController.stream;
  Stream<Map<String, dynamic>> get onOfferCancelled =>
      _offerCancelledController.stream;

  /// A driver took back their price offer (the customer's side).
  Stream<Map<String, dynamic>> get onOfferWithdrawn =>
      _offerWithdrawnController.stream;

  /// The customer took back the acceptance of this driver's offer.
  Stream<Map<String, dynamic>> get onAcceptanceRevoked =>
      _acceptanceRevokedController.stream;
  Stream<Map<String, dynamic>> get onProviderProfileUpdated =>
      _providerProfileUpdatedController.stream;
  Stream<Map<String, dynamic>> get onOrderStatusChanged =>
      _orderStatusController.stream;
  Stream<Map<String, dynamic>> get onDeliveryConfirmationRequested =>
      _deliveryConfirmationRequestedController.stream;
  Stream<Map<String, dynamic>> get onDeliveryConfirmationResult =>
      _deliveryConfirmationResultController.stream;
  Stream<int> get onNotificationCount => _notifCountController.stream;

  /// A customer rated this driver: `{orderId, rating}`.
  Stream<Map<String, dynamic>> get onRatingReceived =>
      _ratingReceivedController.stream;

  /// Delivers a rating as if the server had sent it (tests only).
  @visibleForTesting
  void debugReceiveRating(Map<String, dynamic> event) =>
      _ratingReceivedController.add(event);

  /// Delivers an order status change as if the server had sent it (tests only).
  @visibleForTesting
  void debugReceiveNewOrder(Map<String, dynamic> event) =>
      _newOrderController.add(event);

  @visibleForTesting
  void debugReceiveOrderStatus(Map<String, dynamic> event) =>
      _orderStatusController.add(event);

  /// A message in an order's chat: `{orderId, message}`.
  Stream<Map<String, dynamic>> get onOrderChatMessage =>
      _orderChatController.stream;

  /// Delivers an order chat message as if the server had sent it (tests only).
  @visibleForTesting
  void debugReceiveOrderChatMessage(Map<String, dynamic> event) =>
      _orderChatController.add(event);

  /// A message in a store order's chat (customer and store): `{orderId, message}`.
  Stream<Map<String, dynamic>> get onStoreOrderChatMessage =>
      _storeOrderChatController.stream;

  /// Delivers a store order chat message as if the server had sent it (tests only).
  @visibleForTesting
  void debugReceiveStoreOrderChatMessage(Map<String, dynamic> event) =>
      _storeOrderChatController.add(event);

  /// A new notification for this account, as it is written: `{id, type,
  /// orderId, title, body}`. The open app may open its screen.
  Stream<Map<String, dynamic>> get onNotificationNew =>
      _notificationNewController.stream;

  /// Delivers a new notification as if the server had sent it (tests only).
  @visibleForTesting
  void debugReceiveNotificationNew(Map<String, dynamic> event) =>
      _notificationNewController.add(event);
  Stream<Map<String, dynamic>> get onSupportReply =>
      _supportReplyController.stream;
  Stream<Map<String, dynamic>> get onSupportRead =>
      _supportReadController.stream;
  @visibleForTesting
  void debugReceiveSupportRead(Map<String, dynamic> event) =>
      _supportReadController.add(event);
  @visibleForTesting
  void debugReceiveSupportReply(Map<String, dynamic> event) =>
      _supportReplyController.add(event);
  Stream<Map<String, dynamic>> get onBroadcast => _broadcastController.stream;
  Stream<void> get onAccountDeleted => _accountDeletedController.stream;
  Stream<void> get onSessionRevoked => _sessionRevokedController.stream;
  Stream<void> get onConnected => _connectedController.stream;

  /// The live connection came (back) up, as if the socket had reported it
  /// (tests only).
  @visibleForTesting
  void debugConnected() => _connectedController.add(null);

  /// Delivers a dashboard message as if the server had sent it (tests only).
  @visibleForTesting
  void debugReceiveBroadcast(Map<String, dynamic> event) =>
      _broadcastController.add(event);

  bool get isConnected => _socket?.connected ?? false;

  static SocketService get instance {
    // Widget tests install a no-op override so no real socket is opened.
    final override = _instanceOverride;
    if (override != null) {
      return override;
    }

    _instance ??= SocketService._();
    return _instance!;
  }

  static SocketService? _instanceOverride;

  /// Installs a test double; pass null to restore the real singleton.
  @visibleForTesting
  static set testInstance(SocketService? value) => _instanceOverride = value;

  SocketService._();

  /// Constructor for test doubles only (real code uses the [instance]
  /// singleton and never constructs this class directly).
  @visibleForTesting
  SocketService.forTest();

  void connect({required String token, String? area}) {
    disconnect();

    final uri = ApiConfig.serverUrl;
    _socket = io.io(
      uri,
      io.OptionBuilder()
          .setAuth({'token': token})
          .setQuery({'area': area ?? ''})
          .setTransports(['websocket', 'polling'])
          // socket_io_client caches one Manager per URI and hands back the
          // previous socket, including its auth payload. Without a fresh
          // Manager, the first connection after logout reused the revoked
          // token, the server rejected it, and the new login was ended as
          // "session revoked" until the app was restarted.
          .enableForceNew()
          .enableAutoConnect()
          .build(),
    );
    // Read on every (re)connect: after the session is renewed in the
    // background a reconnect uses the fresh token, not the expired one.
    _socket!.auth = (void Function(dynamic) send) =>
        send({'token': SessionToken.resolve(token)});

    _socket!.onConnect((_) {
      _connectedController.add(null);
    });

    _socket!.onDisconnect((reason) {
      _handleDisconnect(reason);
    });

    _socket!.onConnectError(_handleConnectError);

    _socket!.on('new_order', (data) {
      if (data is Map) {
        _newOrderController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('new_offer', (data) {
      if (data is Map) {
        _newOfferController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('offer_accepted', (data) {
      if (data is Map) {
        _offerAcceptedController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('offer_not_selected', (data) {
      if (data is Map) {
        _offerNotSelectedController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('offer_cancelled', (data) {
      if (data is Map) {
        _offerCancelledController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('offer_withdrawn', (data) {
      if (data is Map) {
        _offerWithdrawnController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('acceptance_revoked', (data) {
      if (data is Map) {
        _acceptanceRevokedController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('provider_profile_updated', (data) {
      if (data is Map) {
        _providerProfileUpdatedController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('order_status_changed', (data) {
      if (data is Map) {
        _orderStatusController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('delivery_confirmation_requested', (data) {
      if (data is Map) {
        _deliveryConfirmationRequestedController.add(
          Map<String, dynamic>.from(data),
        );
      }
    });

    _socket!.on('delivery_confirmation_result', (data) {
      if (data is Map) {
        _deliveryConfirmationResultController.add(
          Map<String, dynamic>.from(data),
        );
      }
    });

    _socket!.on('notification_count', (data) {
      if (data is Map && data['unreadCount'] is int) {
        _notifCountController.add(data['unreadCount'] as int);
      }
    });

    _socket!.on('rating_received', (data) {
      if (data is Map) {
        _ratingReceivedController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('order_chat_message', (data) {
      if (data is Map) {
        _orderChatController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('store_order_chat_message', (data) {
      if (data is Map) {
        _storeOrderChatController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('notification_new', (data) {
      if (data is Map) {
        _notificationNewController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('support_reply', (data) {
      if (data is Map) {
        _supportReplyController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('support_read', (data) {
      if (data is Map) {
        _supportReadController.add(Map<String, dynamic>.from(data));
      }
    });

    _socket!.on('broadcast', (data) {
      if (data is Map) {
        _broadcastController.add(Map<String, dynamic>.from(data));
      }
    });

    // The team froze the account: why, just before the connection is
    // closed; the sign-in screen shows it in the red window.
    _socket!.on('account_frozen', (data) {
      final message = data is Map ? data['message'] : null;
      ImportantNotice.keep(
        ImportantNotice(
          ImportantNoticeKind.frozen,
          message is String ? message : '',
        ),
      );
    });

    _socket!.on('account_deleted', (_) {
      ImportantNotice.keep(const ImportantNotice(ImportantNoticeKind.deleted));
      _accountDeletedController.add(null);
    });

    for (final entry in _liveControllers.entries) {
      _socket!.on(entry.key, (_) => entry.value.add(null));
    }

    _socket!.connect();
  }

  // A disconnect by the server is not proof the session is gone: the server
  // also ended the connection when the token it was opened with expired,
  // although the session had been renewed in the background since. So the
  // app connects again: the handshake carries the current token
  // ([SessionToken.resolve]) and the server refuses it only when the
  // session really is revoked, which [_handleConnectError] reports. A
  // server that keeps ending the connection is taken as a revoked session.
  static const _maxServerReconnects = 3;
  static const _serverReconnectWindow = Duration(minutes: 1);
  final List<DateTime> _serverDisconnects = [];

  /// Replaces the real reconnect in tests.
  @visibleForTesting
  void Function()? reconnectForTest;

  void _handleDisconnect(dynamic reason, {DateTime? now}) {
    if (reason != 'io server disconnect') return;
    final at = now ?? DateTime.now();
    _serverDisconnects.removeWhere(
      (time) => at.difference(time) > _serverReconnectWindow,
    );
    _serverDisconnects.add(at);
    if (_serverDisconnects.length > _maxServerReconnects) {
      _serverDisconnects.clear();
      _sessionRevokedController.add(null);
      return;
    }
    final reconnect = reconnectForTest;
    if (reconnect != null) {
      reconnect();
    } else {
      _socket?.connect();
    }
  }

  void _handleConnectError(dynamic error) {
    final message = error.toString().toLowerCase();

    if (message.contains('invalid authentication') ||
        message.contains('authentication required')) {
      _sessionRevokedController.add(null);
    }
  }

  /// Delivers a disconnect as if the socket had reported it (tests only).
  @visibleForTesting
  void debugDisconnected(String reason, {DateTime? now}) =>
      _handleDisconnect(reason, now: now);

  /// Delivers a connection error as if the socket had reported it (tests
  /// only).
  @visibleForTesting
  void debugConnectError(Object error) => _handleConnectError(error);

  void disconnect() {
    _serverDisconnects.clear();
    _socket?.disconnect();
    _socket?.dispose();
    _socket = null;
  }

  void dispose() {
    disconnect();
    _newOrderController.close();
    _newOfferController.close();
    _offerAcceptedController.close();
    _offerNotSelectedController.close();
    _offerCancelledController.close();
    _offerWithdrawnController.close();
    _acceptanceRevokedController.close();
    _providerProfileUpdatedController.close();
    _orderStatusController.close();
    _deliveryConfirmationRequestedController.close();
    _deliveryConfirmationResultController.close();
    _notifCountController.close();
    _orderChatController.close();
    _storeOrderChatController.close();
    _supportReplyController.close();
    _supportReadController.close();
    _broadcastController.close();
    _accountDeletedController.close();
    _sessionRevokedController.close();
    _connectedController.close();
    _instance = null;
  }
}

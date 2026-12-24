// UX-01 remediation test fixture: an in-memory Replacement ApiClient adapter.
//
// Flutter's widget-test binding installs `_MockHttpOverrides`, which intercepts
// every HttpClient and returns mock 400 responses even for runAsync blocks.
// Real loopback HTTP is therefore impossible inside `WidgetTester`. Instead of
// a socket mock, tests install a `Dio` HttpClientAdapter: requests are served
// from immutable fixture data with deterministic delays, all clock-driven by
// the test's fake async time.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

/// Recorded fixture+stub used by the remediation widget tests.
class MockApi {
  // -------- mutable per-test fixtures --------

  Map<String, dynamic> statsJson = _defaultStats();

  List<Map<String, dynamic>> pendingOrders = [];

  List<Map<String, dynamic>> offeredOrders = [];

  /// The driver's own orders (accepted / fulfilling), `/api/provider/orders`.
  List<Map<String, dynamic>> activeOrders = [];

  /// The customer's own orders, `GET /api/orders`.
  List<Map<String, dynamic>> customerOrders = [];

  /// Bodies of `POST /api/orders` (new orders).
  final List<Map<String, dynamic>> createdOrders = [];

  /// When true, a new order is received (kept in [createdOrders]) but the
  /// answer is an error, as when the answer is lost.
  bool createOrderFails = false;

  /// Ratings the customer sent: `POST /api/orders/<id>/rating` →
  /// `{orderId, ...body}`.
  final List<Map<String, dynamic>> ratingsSent = [];

  /// Deliveries the customer did not confirm:
  /// `PUT /api/orders/<id>/reject-delivery` → `{orderId, ...body}`.
  final List<Map<String, dynamic>> rejectedDeliveries = [];

  /// The customer's saved texts, `/api/users/frequent-items`.
  List<String> frequentItems = [];

  /// When set, saving or removing a frequent item fails with this code.
  String? frequentItemsFailCode;

  /// When true, loading the frequent items fails (500).
  bool frequentItemsLoadFails = false;

  /// Bodies of `POST /api/feedback` (suggestions and feedback).
  final List<Map<String, dynamic>> feedbackSent = [];

  /// When true, sending feedback fails (500).
  bool feedbackFails = false;

  /// `GET /api/users/away-drivers`: drivers of the customer's governorate
  /// in other governorates (null answers 404).
  Map<String, dynamic>? awayDrivers;

  /// `GET /api/users/available-providers`: drivers near the customer
  /// (null answers 404).
  int? availableDrivers;

  /// `GET /api/store-orders`: the customer's store orders (null answers
  /// 404).
  List<Map<String, dynamic>>? customerStoreOrders;

  /// `GET /api/provider/rejected-orders`: the driver's orders report.
  List<Map<String, dynamic>> driverReport = [];

  /// Trip updates sent by the driver: `/api/orders/<id>/fulfilling|complete`.
  final List<String> tripUpdates = [];

  /// Offers the driver withdrew: `/api/provider/orders/<id>/withdraw-offer`.
  final List<String> withdrawnOffers = [];

  /// When true, withdrawing answers "the offer is no longer open" (409).
  bool withdrawConflict = false;

  /// Accepted offers the customer took back:
  /// `/api/offers/<id>/revoke-acceptance`.
  final List<String> revokedAcceptances = [];

  /// When true, taking back answers "the delivery already started" (409).
  bool revokeConflict = false;

  /// Orders the customer cancelled, with the body sent:
  /// `/api/offers/<id>/cancel` → `{orderId, ...body}`.
  final List<Map<String, dynamic>> cancelledOrders = [];

  /// «عدّل الطلب»: what each edit sent (PUT /orders/:id/content).
  final List<Map<String, dynamic>> editedOrders = [];

  /// When true, cancelling answers "the delivery already started" (409).
  bool cancelConflict = false;

  /// Offers on each order, `GET /api/offers/order/<id>`.
  Map<String, List<Map<String, dynamic>>> offersByOrder = {};

  /// The next this many offer-list loads fail (500).
  int offersLoadFailures = 0;

  /// Extra wait before the cancel (`/api/offers/<id>/cancel`) and accept
  /// (`/api/offers/<id>/accept`) requests are handled.
  Duration cancelDelay = Duration.zero;
  Duration acceptDelay = Duration.zero;

  /// Offers the customer accepted: `/api/offers/<offerId>/accept`.
  final List<String> acceptedOffers = [];

  /// When set, accepting answers this conflict code (409).
  String? acceptConflictCode;

  /// Broadcast pop-ups confirmed by the user (`/api/notifications/<id>/ack`).
  final List<String> acknowledgedNotifications = [];

  int supportUnreadCount = 0;

  /// `/api/chat/history`: the support chat's lines.
  List<Map<String, dynamic>> supportHistory = [];

  int statsRequests = 0;

  /// Requests with no answer at all, as without internet: every one, or
  /// those whose path starts with one of [offlinePaths].
  bool offline = false;
  Set<String> offlinePaths = {};

  /// How many times each `METHOD path` was asked for.
  final Map<String, int> requests = {};

  /// `GET /api/stores/sections` (null answers 404).
  List<Map<String, dynamic>>? storeSections;

  /// Optional artificial latency so tests can observe genuine loading states.
  Duration responseDelay = Duration.zero;

  /// Notifications served by `/api/notifications`.
  List<Map<String, dynamic>> notifications = [];

  final List<Map<String, dynamic>> availabilityCalls = [];

  final List<Map<String, dynamic>> contactCalls = [];

  /// "I can't deliver" sent by the driver (`orderId`, `reason`):
  /// `/api/orders/<id>/cannot-deliver`.
  final List<Map<String, dynamic>> cannotDeliverCalls = [];

  /// Whether the driver may still use it this week
  /// (`/api/provider/cannot-deliver-status`).
  bool cannotDeliverAllowed = true;

  /// The customer's answers to "did the order arrive?" (`orderId`,
  /// `received`): `/api/orders/<id>/delivery-return`.
  final List<Map<String, dynamic>> deliveryReturnAnswers = [];

  /// Order chats by order id: `{open, role, status, messages}`
  /// (`/api/order-chat/<id>`); a missing one answers 404.
  Map<String, Map<String, dynamic>> chats = {};

  /// `/api/order-chat/summary`: `{orderId: {total, unread}}`.
  Map<String, Map<String, dynamic>> chatSummary = {};

  /// Messages sent: `{orderId, text, image}` (image: a picture was attached).
  final List<Map<String, dynamic>> chatSent = [];

  /// When true, sending a chat message fails (500) and nothing is kept.
  bool chatSendFails = false;

  /// Artificial latency applied to the support-contact endpoint so tests can
  /// observe the dialog's in-flight loading state before it dismisses.
  Duration contactDelay = Duration.zero;

  // -------- construction --------

  MockApi();

  void reset() {
    statsJson = _defaultStats();
    pendingOrders = [];
    offeredOrders = [];
    supportUnreadCount = 0;
    supportHistory = [];
    statsRequests = 0;
    offline = false;
    offlinePaths = {};
    requests.clear();
    storeSections = null;
    responseDelay = Duration.zero;
    notifications = [];
    availabilityCalls.clear();
    activeOrders = [];
    customerOrders = [];
    cannotDeliverCalls.clear();
    cannotDeliverAllowed = true;
    deliveryReturnAnswers.clear();
    chats = {};
    chatSummary = {};
    chatSent.clear();
    chatSendFails = false;
    createdOrders.clear();
    createOrderFails = false;
    ratingsSent.clear();
    rejectedDeliveries.clear();
    feedbackSent.clear();
    feedbackFails = false;
    frequentItems = [];
    frequentItemsFailCode = null;
    frequentItemsLoadFails = false;
    awayDrivers = null;
    availableDrivers = null;
    customerStoreOrders = null;
    driverReport = [];
    tripUpdates.clear();
    withdrawnOffers.clear();
    withdrawConflict = false;
    revokedAcceptances.clear();
    revokeConflict = false;
    cancelledOrders.clear();
    editedOrders.clear();
    cancelConflict = false;
    offersByOrder = {};
    offersLoadFailures = 0;
    cancelDelay = Duration.zero;
    acceptDelay = Duration.zero;
    acceptedOffers.clear();
    acceptConflictCode = null;
    acknowledgedNotifications.clear();
    contactCalls.clear();
    contactDelay = Duration.zero;
  }

  static Map<String, dynamic> _defaultStats() => {
    'dailyEarnings': 0.0,
    'monthlyEarnings': 0.0,
    'totalSuccessful': 0,
    'dailyOrderCount': 0,
    'dailyCommission': 0.0,
    'monthlyCommission': 0.0,
    'pendingOrdersCount': 0,
    'offeredOrdersCount': 0,
    'ordersReportCount': 0,
    'activeOrdersCount': 0,
    'isAvailable': true,
  };

  /// The [HttpClientAdapter] to install via
  /// `MobileApiClient.testAdapter = mockApi.adapter`.
  HttpClientAdapter get adapter => _MockApiAdapter._(this);
}

class _MockApiAdapter implements HttpClientAdapter {
  _MockApiAdapter._(this._api);

  final MockApi _api;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? bodyStream,
    Future<void>? cancelToken,
  ) async {
    if (_api.responseDelay > Duration.zero) {
      await Future<void>.delayed(_api.responseDelay);
    }

    final path = options.uri.path;
    _api.requests.update(
      '${options.method} $path',
      (count) => count + 1,
      ifAbsent: () => 1,
    );
    if (_api.offline || _api.offlinePaths.any(path.startsWith)) {
      throw DioException.connectionError(
        requestOptions: options,
        reason: 'no internet',
      );
    }

    final body =
        await (bodyStream?.expand((chunk) => chunk).toList() ??
            Future<List<int>>.value(const []));
    Map<String, dynamic>? decoded;

    if (body.isNotEmpty) {
      try {
        decoded = jsonDecode(utf8.decode(body)) as Map<String, dynamic>?;
      } catch (_) {
        decoded = _formFields(utf8.decode(body, allowMalformed: true));
      }
    }

    return _respondFor(options.uri.path, decoded, options.method);
  }

  /// The text fields of a multipart form, and `hasImage` when it carries a
  /// file named `image`; null when [raw] is not a form.
  static Map<String, dynamic>? _formFields(String raw) {
    if (!raw.toLowerCase().contains('content-disposition: form-data')) {
      return null;
    }
    final fields = <String, dynamic>{'hasImage': raw.contains('name="image"')};
    final field = RegExp(r'name="(\w+)"\r\n\r\n([\s\S]*?)\r\n--');
    for (final match in field.allMatches(raw)) {
      fields[match.group(1)!] = match.group(2);
    }
    return fields;
  }

  Future<ResponseBody> _respondFor(
    String path,
    Map<String, dynamic>? decoded,
    String method,
  ) async {
    Object? data;
    int status = 200;

    switch (path) {
      case '/api/orders' when method == 'GET':
        data = _api.customerOrders;
      case '/api/orders' when method == 'POST':
        _api.createdOrders.add(decoded ?? {});
        if (_api.createOrderFails) {
          status = 500;
          data = {'error': 'Server error'};
          break;
        }
        data = {
          '_id': 'new-order-${_api.createdOrders.length}',
          'status': 'pending',
          ...?decoded,
        };
        status = 201;
      case '/api/users/frequent-items':
        if (method == 'GET' && _api.frequentItemsLoadFails) {
          status = 500;
          data = {'error': 'Server error'};
          break;
        }
        if (method != 'GET' && _api.frequentItemsFailCode != null) {
          status = _api.frequentItemsFailCode == 'ERROR' ? 500 : 400;
          data = {'error': 'refused', 'code': _api.frequentItemsFailCode};
          break;
        }
        final item = decoded?['item']?.toString().trim() ?? '';
        if (method == 'POST' && !_api.frequentItems.contains(item)) {
          _api.frequentItems = [..._api.frequentItems, item];
        }
        if (method == 'DELETE') {
          _api.frequentItems = [
            for (final saved in _api.frequentItems)
              if (saved != item) saved,
          ];
        }
        data = {'items': _api.frequentItems};
      case '/api/feedback' when method == 'POST':
        if (_api.feedbackFails) {
          status = 500;
          data = {'error': 'Server error'};
        } else {
          _api.feedbackSent.add(decoded ?? {});
          status = 201;
          data = {'success': true, 'id': 'fb-${_api.feedbackSent.length}'};
        }
      case '/api/users/away-drivers' when _api.awayDrivers != null:
        data = _api.awayDrivers;
      case '/api/users/available-providers' when _api.availableDrivers != null:
        data = {'count': _api.availableDrivers};
      case '/api/stores/sections' when _api.storeSections != null:
        data = {'sections': _api.storeSections};
      case '/api/store-orders' when _api.customerStoreOrders != null:
        data = {'orders': _api.customerStoreOrders};
      case '/api/provider/stats':
        _api.statsRequests++;
        data = _api.statsJson;
      case '/api/provider/pending-orders':
        data = _api.pendingOrders;
      case '/api/provider/rejected-orders':
        data = _api.driverReport;
      case '/api/provider/offered-orders':
        data = _api.offeredOrders;
      case '/api/provider/orders':
        data = _api.activeOrders;
      case '/api/provider/cannot-deliver-status':
        data = {
          'allowed': _api.cannotDeliverAllowed,
          'used': _api.cannotDeliverAllowed ? 0 : 3,
          'limit': 3,
          'days': 7,
        };
      case final p
          when p.startsWith('/api/orders/') && p.endsWith('/cannot-deliver'):
        final orderId = p.split('/')[3];
        _api.cannotDeliverCalls.add({
          'orderId': orderId,
          'reason': decoded?['reason'],
        });
        final order = _api.activeOrders.firstWhere(
          (o) => o['_id'] == orderId,
          orElse: () => const {},
        );
        final started = order['status'] == 'fulfilling';
        // Before the start the order is no longer the driver's.
        if (!started) _api.activeOrders.removeWhere((o) => o['_id'] == orderId);
        data = {
          'success': true,
          'stage': started ? 'after_start' : 'before_start',
          'message': started
              ? 'Your report reached the team.'
              : 'The order went back to the customer.',
        };
      case final p
          when p.startsWith('/api/orders/') && p.endsWith('/delivery-return'):
        final orderId = p.split('/')[3];
        final received = decoded?['received'] == true;
        _api.deliveryReturnAnswers.add({
          'orderId': orderId,
          'received': received,
        });
        for (final order in _api.customerOrders) {
          if (order['_id'] != orderId) continue;
          order['deliveryReturnQuestion'] = null;
          if (received) order['status'] = 'completed';
        }
        data = {'success': true, 'completed': received, 'message': 'Thanks.'};
      case '/api/order-chat/summary':
        data = _api.chatSummary;
      case final p
          when p.startsWith('/api/order-chat/') && p.contains('/images/'):
        // Not a real picture: the chat shows its "could not show" state.
        data = 'not-an-image';
      case final p
          when p.startsWith('/api/order-chat/') && p.endsWith('/messages'):
        final orderId = p.split('/')[3];
        final sent = {
          'orderId': orderId,
          'text': decoded?['text'] ?? '',
          'image': decoded?['hasImage'] == true,
        };
        final chat = _api.chats[orderId];
        if (_api.chatSendFails) {
          status = 500;
          data = {'error': 'Server error'};
          break;
        }
        _api.chatSent.add(sent);
        if (chat == null || chat['open'] != true) {
          status = 409;
          data = {'code': 'CHAT_CLOSED', 'message': 'The order is closed.'};
        } else {
          final n = _api.chatSent.length;
          final message = {
            '_id': 'sent-$n',
            'sender': chat['role'],
            'text': sent['text'],
            'imageId': sent['image'] == true ? 'img-$n' : null,
            'createdAt': '2026-11-19T18:30:00.000Z',
          };
          (chat['messages'] as List).add(message);
          status = 201;
          data = message;
        }
      case final p when p.startsWith('/api/order-chat/'):
        final chat = _api.chats[p.split('/')[3]];
        if (chat == null) {
          status = 404;
          data = {'code': 'CHAT_NOT_AVAILABLE'};
        } else {
          data = chat;
        }
      case final p
          when p.startsWith('/api/offers/') && p.endsWith('/revoke-acceptance'):
        final orderId = p.split('/')[3];
        if (_api.revokeConflict) {
          status = 409;
          data = {
            'conflict': true,
            'code': 'DELIVERY_STARTED',
            'message': 'The driver has already started the delivery.',
          };
        } else {
          _api.revokedAcceptances.add(orderId);
          for (final order in _api.customerOrders) {
            if (order['_id'] == orderId) order['status'] = 'pending';
          }
          data = {'success': true};
        }
      case final p when p.startsWith('/api/offers/order/') && method == 'GET':
        if (_api.offersLoadFailures > 0) {
          _api.offersLoadFailures--;
          status = 500;
          data = {'error': 'Server error'};
        } else {
          data = _api.offersByOrder[p.split('/')[4]] ?? const [];
        }
      case final p
          when p.startsWith('/api/offers/') &&
              p.endsWith('/accept') &&
              method == 'POST':
        if (_api.acceptDelay > Duration.zero) {
          await Future<void>.delayed(_api.acceptDelay);
        }
        final offerId = p.split('/')[3];
        if (_api.acceptConflictCode != null) {
          status = 409;
          data = {
            'conflict': true,
            'code': _api.acceptConflictCode,
            'message': 'The offer is no longer available.',
          };
        } else {
          _api.acceptedOffers.add(offerId);
          for (final entry in _api.offersByOrder.entries) {
            if (!entry.value.any((offer) => offer['_id'] == offerId)) continue;
            for (final offer in entry.value) {
              if (offer['_id'] == offerId) {
                offer['status'] = 'accepted';
              } else if (offer['status'] == 'pending') {
                offer['status'] = 'rejected';
              }
            }
            for (final order in _api.customerOrders) {
              if (order['_id'] == entry.key) order['status'] = 'accepted';
            }
          }
          data = {'message': 'Offer accepted'};
        }
      case final p
          when p.startsWith('/api/orders/') &&
              p.endsWith('/content') &&
              method == 'PUT':
        final orderId = p.split('/')[3];
        _api.editedOrders.add({'orderId': orderId, ...?decoded});
        final order = _api.customerOrders.firstWhere(
          (o) => o['_id'] == orderId,
          orElse: () => {'_id': orderId, 'status': 'pending'},
        );
        order.addAll({...?decoded});
        data = order;
      case final p
          when p.startsWith('/api/orders/') &&
              p.split('/').length == 4 &&
              method == 'GET':
        final orderId = p.split('/')[3];
        data = _api.customerOrders.firstWhere(
          (o) => o['_id'] == orderId,
          orElse: () => {'_id': orderId, 'status': 'pending'},
        );
      case final p when p.startsWith('/api/offers/') && p.endsWith('/cancel'):
        if (_api.cancelDelay > Duration.zero) {
          await Future<void>.delayed(_api.cancelDelay);
        }
        final orderId = p.split('/')[3];
        if (_api.cancelConflict) {
          status = 409;
          data = {
            'conflict': true,
            'code': 'DELIVERY_STARTED',
            'message': 'The driver has already started the delivery.',
          };
        } else {
          _api.cancelledOrders.add({'orderId': orderId, ...?decoded});
          for (final order in _api.customerOrders) {
            if (order['_id'] == orderId) order['status'] = 'cancelled';
          }
          for (final offer in _api.offersByOrder[orderId] ?? const []) {
            if (offer['status'] == 'pending') offer['status'] = 'rejected';
          }
          data = {'success': true};
        }
      case final p
          when p.startsWith('/api/provider/orders/') &&
              p.endsWith('/withdraw-offer'):
        final orderId = p.split('/')[4];
        if (_api.withdrawConflict) {
          status = 409;
          data = {'conflict': true, 'code': 'OFFER_NOT_AVAILABLE'};
        } else {
          _api.withdrawnOffers.add(orderId);
          _api.offeredOrders.removeWhere((o) => o['_id'] == orderId);
          data = {'success': true, 'orderStatus': 'pending'};
        }
      case final p
          when p.startsWith('/api/notifications/') && p.endsWith('/ack'):
        _api.acknowledgedNotifications.add(p.split('/')[3]);
        data = {'acknowledgedAt': DateTime.now().toIso8601String()};
      case final p
          when p.startsWith('/api/orders/') &&
              p.endsWith('/rating') &&
              method == 'POST':
        _api.ratingsSent.add({'orderId': p.split('/')[3], ...?decoded});
        data = {'success': true};
      case final p
          when p.startsWith('/api/orders/') &&
              p.endsWith('/reject-delivery') &&
              method == 'PUT':
        _api.rejectedDeliveries.add({'orderId': p.split('/')[3], ...?decoded});
        data = {'_id': p.split('/')[3], 'status': 'fulfilling'};
      case final p
          when p.startsWith('/api/orders/') &&
              (p.endsWith('/fulfilling') || p.endsWith('/complete')):
        _api.tripUpdates.add(p);
        data = const <String, dynamic>{};
      case '/api/notifications':
        data = _api.notifications;
      case '/api/notifications/unread-count':
        data = {'count': 0};
      case '/api/chat/history':
        data = _api.supportHistory;
      case '/api/chat/unread-count':
        data = {'count': _api.supportUnreadCount};
      case '/api/provider/availability':
        _api.availabilityCalls.add(decoded ?? {});
        data = const <String, dynamic>{};
      case '/api/chat/contact':
        if (_api.contactDelay > Duration.zero) {
          await Future<void>.delayed(_api.contactDelay);
        }
        _api.contactCalls.add(decoded ?? {});
        data = const <String, dynamic>{};
      case final p
          when method == 'GET' &&
              p.startsWith('/api/orders/') &&
              p.split('/').length == 4 &&
              _api.customerOrders.any((o) => o['_id'] == p.split('/').last):
        data = _api.customerOrders.firstWhere(
          (o) => o['_id'] == p.split('/').last,
        );
      default:
        status = 404;
        data = {'error': 'unexpected path in test: $path'};
    }

    return ResponseBody.fromString(
      jsonEncode(data),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  Future<void> close({bool force = false}) async {}
}

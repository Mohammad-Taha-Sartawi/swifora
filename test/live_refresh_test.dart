// What a waiting screen missed while the app was away (audit 2026-12-23):
// the screens load again when the app comes back and when the live
// connection comes back, silently; a load that fails keeps what was shown.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/order_detail_screen.dart';
import 'package:swifora/screens/order_offers_screen.dart';
import 'package:swifora/screens/order_price_change_screen.dart';
import 'package:swifora/screens/pending_orders_screen.dart';
import 'package:swifora/screens/provider_active_orders_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/screens/notifications_screen.dart';
import 'package:swifora/screens/profile_screen.dart';
import 'package:swifora/screens/shop_sections_screen.dart';
import 'package:swifora/screens/store_billing_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/new_order_sound.dart';
import 'package:swifora/services/poll_gate.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';

import 'ux03_screen_harness.dart';

StoreOrderItem _storeOrder(
  String id, {
  StoreOrderStatus status = StoreOrderStatus.pending,
  String customer = 'Customer One',
}) => StoreOrderItem.fromJson({
  'id': id,
  'status': status.name,
  'description': 'Order $id',
  'storeName': 'Bakery',
  'storeId': 's1',
  'customerName': customer,
  'createdAt': DateTime.now().toIso8601String(),
});

/// Counts what is asked; [orders] is what the server has now.
class _Orders extends StoreOrderService {
  List<StoreOrderItem> orders = [];
  bool offline = false;
  int listCalls = 0;
  int oneCalls = 0;
  int mineCalls = 0;

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async {
    if (tab == StoreOrderTab.newOrders) listCalls++;
    if (offline) throw const StoreRequestException('no internet');
    return StoreOrderList(
      orders: tab == StoreOrderTab.newOrders ? List.of(orders) : const [],
      pending: orders.length,
    );
  }

  @override
  Future<StoreOrderItem> one(String token, String id) async {
    oneCalls++;
    if (offline) throw const StoreRequestException('no internet');
    return orders.firstWhere((order) => order.id == id);
  }

  @override
  Future<List<StoreOrderItem>> mine(String token) async {
    mineCalls++;
    if (offline) throw const StoreRequestException('no internet');
    return List.of(orders);
  }
}

class _Stores extends StoreService {
  int meCalls = 0;
  int billingCalls = 0;
  bool offline = false;

  @override
  Future<StoreProfile> me(String token) async {
    meCalls++;
    if (offline) throw const StoreRequestException('no internet');
    return const StoreProfile(
      id: 's1',
      name: 'Bakery',
      sectionName: 'Food',
      description: '',
      phone: '0599123456',
      governorate: 'Ramallah',
      area: 'Al-Bireh',
      lat: 31.9,
      lng: 35.2,
      ownerName: 'Owner',
      open: true,
    );
  }

  @override
  Future<StoreBilling> billing(String token) async {
    billingCalls++;
    if (offline) throw const StoreRequestException('no internet');
    return StoreBilling.fromJson(const {'plan': 'percent', 'owed': 12.5});
  }
}

void main() {
  late Ux03Harness harness;
  var now = DateTime(2026, 12, 23, 9);

  setUp(() {
    // The tour of the home was seen already.
    SharedPreferences.setMockInitialValues({
      for (final id in ['1', '2', '9']) 'app_tour_seen_$id': true,
    });
    harness = Ux03Harness();
    harness.api.reset();
    now = DateTime(2026, 12, 23, 9);
    PollGate.debugNow = () => now;
  });
  tearDown(() {
    PollGate.debugNow = DateTime.now;
    harness.dispose();
  });

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 60));
    }
  }

  Future<void> open(WidgetTester tester, Widget screen) async {
    await tester.pumpWidget(
      harness.app(
        screen,
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
  }

  Future<void> close(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 4));
  }

  void leave(WidgetTester tester) {
    for (final state in const [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
  }

  void comeBack(WidgetTester tester) {
    for (final state in const [
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
  }

  testWidgets(
    'the store\'s orders: a new one shows on resume, on reconnect and every '
    '30 seconds, and only while the app is in front',
    (tester) async {
      final orders = _Orders();
      await open(
        tester,
        StoreOrdersScreen(token: 't', service: orders, storeService: _Stores()),
      );
      expect(find.byKey(const Key('storeOrder-o1')), findsNothing);

      // Arrived while the store was in another app: no event reached it.
      leave(tester);
      await tester.pump();
      orders.orders = [_storeOrder('o1')];
      comeBack(tester);
      await settle(tester);
      expect(find.byKey(const Key('storeOrder-o1')), findsOneWidget);

      // Arrived while the live connection was down.
      orders.orders = [_storeOrder('o1'), _storeOrder('o2')];
      SocketService.instance.debugConnected();
      await settle(tester);
      expect(find.byKey(const Key('storeOrder-o2')), findsOneWidget);

      // By itself, at most 30 seconds later.
      final before = orders.listCalls;
      now = now.add(const Duration(seconds: 30));
      await tester.pump(const Duration(seconds: 30));
      await settle(tester);
      expect(orders.listCalls, before + 1);

      // Not while the app is in the background.
      leave(tester);
      now = now.add(const Duration(minutes: 2));
      await tester.pump(const Duration(minutes: 2));
      expect(orders.listCalls, before + 1);
      comeBack(tester);
      await settle(tester);
      await close(tester);
    },
  );

  testWidgets('a failed refresh keeps the store\'s orders, no spinner', (
    tester,
  ) async {
    final orders = _Orders()..orders = [_storeOrder('o1')];
    await open(
      tester,
      StoreOrdersScreen(token: 't', service: orders, storeService: _Stores()),
    );
    orders.offline = true;
    SocketService.instance.debugConnected();
    await tester.pump();
    expect(find.byType(CircularProgressIndicator), findsNothing);
    await settle(tester);
    expect(find.byKey(const Key('storeOrder-o1')), findsOneWidget);
    await close(tester);
  });

  testWidgets('a price being typed survives a background refresh', (
    tester,
  ) async {
    final orders = _Orders()..orders = [_storeOrder('o1')];
    await open(
      tester,
      StoreOrdersScreen(token: 't', service: orders, storeService: _Stores()),
    );
    await tester.tap(find.byKey(const Key('storeOrderPrice-o1')));
    await settle(tester);
    await tester.enterText(find.byType(TextField).first, '37');
    SocketService.instance.debugConnected();
    await settle(tester);
    expect(find.text('37'), findsOneWidget);
    await close(tester);
  });

  testWidgets('a store order follows the store after resume and reconnect', (
    tester,
  ) async {
    final orders = _Orders()..orders = [_storeOrder('o1')];
    await open(
      tester,
      StoreOrderScreen(token: 't', orderId: 'o1', service: orders),
    );
    final calls = orders.oneCalls;
    leave(tester);
    comeBack(tester);
    await settle(tester);
    expect(orders.oneCalls, calls + 1);
    orders.orders = [_storeOrder('o1', status: StoreOrderStatus.preparing)];
    SocketService.instance.debugConnected();
    await settle(tester);
    expect(orders.oneCalls, calls + 2);
    expect(find.text('The store is preparing your order'), findsWidgets);
    await close(tester);

    await open(tester, CustomerStoreOrdersScreen(token: 't', service: orders));
    final mine = orders.mineCalls;
    SocketService.instance.debugConnected();
    await settle(tester);
    expect(orders.mineCalls, mine + 1);
    await close(tester);
  });

  testWidgets('the store\'s home reads its counts again on reconnect', (
    tester,
  ) async {
    final orders = _Orders();
    final stores = _Stores();
    await open(
      tester,
      StoreHomeScreen(
        user: UserModel(
          id: '9',
          fullName: 'Owner',
          email: 'o@example.test',
          phone: '0599123456',
          role: 'store',
          area: 'Al-Bireh',
          publicId: 'STO-9',
        ),
        token: 't',
        service: stores,
        orderService: orders,
        live: false,
      ),
    );
    orders.orders = [_storeOrder('o1')];
    final calls = orders.listCalls;
    SocketService.instance.debugConnected();
    await settle(tester);
    expect(orders.listCalls, calls + 1);
    // Offline: the store stays on screen.
    stores.offline = true;
    orders.offline = true;
    SocketService.instance.debugConnected();
    await settle(tester);
    expect(find.text('Bakery'), findsWidgets);
    await close(tester);
  });

  testWidgets('a dashboard message pops up in the open store app', (
    tester,
  ) async {
    harness.api.notifications = [
      {
        '_id': 'b1',
        'type': 'broadcast',
        'title': 'To all stores',
        'body': 'Tomorrow is a holiday',
        'read': false,
        'createdAt': '2026-12-23T08:00:00.000Z',
      },
    ];
    await open(
      tester,
      StoreHomeScreen(
        user: UserModel(
          id: '9',
          fullName: 'Owner',
          email: 'o@example.test',
          phone: '0599123456',
          role: 'store',
          area: 'Al-Bireh',
          publicId: 'STO-9',
        ),
        token: 't',
        service: _Stores(),
        orderService: _Orders(),
        live: false,
      ),
    );
    expect(find.text('Tomorrow is a holiday'), findsNothing);
    SocketService.instance.debugReceiveBroadcast(const {});
    await settle(tester);
    expect(find.text('Tomorrow is a holiday'), findsOneWidget);
    await tester.pump(const Duration(seconds: 6));
    await tester.tap(find.byKey(const Key('broadcastConfirmButton')));
    await settle(tester);
    expect(harness.api.acknowledgedNotifications, ['b1']);
    await close(tester);
  });

  testWidgets('the store\'s account with the platform reloads', (tester) async {
    final stores = _Stores();
    await open(tester, StoreBillingScreen(token: 't', service: stores));
    final calls = stores.billingCalls;
    leave(tester);
    comeBack(tester);
    await settle(tester);
    expect(stores.billingCalls, calls + 1);
    await close(tester);
  });

  group('offers', () {
    Map<String, dynamic> offer(String id, {int seconds = 180}) => {
      '_id': id,
      'orderId': 'order-1',
      'providerId': {'_id': 'driver-$id', 'fullName': 'Driver $id'},
      'price': 20,
      'status': 'pending',
      'createdAt': DateTime.now().toIso8601String(),
      'expiresAt': DateTime.now()
          .add(Duration(seconds: seconds))
          .toIso8601String(),
    };

    testWidgets('one that came meanwhile shows on reconnect, no spinner', (
      tester,
    ) async {
      harness.api.offersByOrder = {
        'order-1': [offer('a')],
      };
      await open(
        tester,
        const OrderOffersScreen(token: 't', orderId: 'order-1'),
      );
      harness.api.offersByOrder = {
        'order-1': [offer('a'), offer('b')],
      };
      harness.api.responseDelay = const Duration(milliseconds: 100);
      SocketService.instance.debugConnected();
      await tester.pump(const Duration(milliseconds: 50));
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(find.text('Driver a'), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 200));
      await settle(tester);
      // The list builds lazily: the second one is right under the first.
      await tester.drag(find.byType(ListView), const Offset(0, -300));
      await settle(tester);
      expect(find.text('Driver b'), findsOneWidget);
      await close(tester);
    });

    testWidgets('a reload keeps the place in the list, also when it fails', (
      tester,
    ) async {
      harness.api.offersByOrder = {
        'order-1': [for (var i = 0; i < 8; i++) offer('$i')],
      };
      await open(
        tester,
        const OrderOffersScreen(token: 't', orderId: 'order-1'),
      );
      await tester.drag(find.byType(ListView), const Offset(0, -900));
      await settle(tester);
      double place() => tester
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position
          .pixels;
      final before = place();
      expect(before, greaterThan(0));
      SocketService.instance.debugConnected();
      await settle(tester);
      expect(place(), before);

      harness.api.offersLoadFailures = 1;
      SocketService.instance.debugConnected();
      await settle(tester);
      expect(find.byKey(const Key('staleNoteRetry')), findsOneWidget);
      expect(find.byType(Card), findsWidgets);
      await tester.tap(find.byKey(const Key('staleNoteRetry')));
      await settle(tester);
      expect(find.byKey(const Key('staleNoteRetry')), findsNothing);
      await close(tester);
    });

    testWidgets('waiting for the first offer: pull down asks again', (
      tester,
    ) async {
      await open(
        tester,
        const OrderOffersScreen(token: 't', orderId: 'order-1'),
      );
      int asked() => harness.api.requests['GET /api/offers/order/order-1'] ?? 0;
      final before = asked();
      await tester.fling(
        find.byType(SingleChildScrollView),
        const Offset(0, 300),
        1000,
      );
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      await tester.pump(const Duration(seconds: 1));
      await settle(tester);
      expect(asked(), before + 1);
      // The refresh ended (an equally empty answer still ends it).
      expect(find.byType(RefreshProgressIndicator), findsNothing);
      await close(tester);
    });

    testWidgets('the time left counts down without redrawing the list', (
      tester,
    ) async {
      harness.api.offersByOrder = {
        'order-1': [offer('a')],
      };
      await open(
        tester,
        const OrderOffersScreen(token: 't', orderId: 'order-1'),
      );
      expect(find.textContaining('2:'), findsWidgets);
      final list = tester.widget(find.byType(ListView));
      await tester.pump(const Duration(seconds: 1));
      await tester.pump(const Duration(seconds: 1));
      expect(identical(tester.widget(find.byType(ListView)), list), isTrue);
      await close(tester);
    });
  });

  group('the driver', () {
    Map<String, dynamic> order(String id, [String status = 'accepted']) => {
      '_id': id,
      'type': 'product',
      'description': 'Order $id',
      'status': status,
      'price': 20,
      'createdAt': DateTime.now().toIso8601String(),
    };

    testWidgets('active orders stay when a refresh fails, and come back', (
      tester,
    ) async {
      harness.api.activeOrders = [order('1')];
      await open(tester, const ProviderActiveOrdersScreen(token: 't'));
      expect(find.textContaining('Order 1'), findsOneWidget);

      harness.api.offline = true;
      SocketService.instance.debugConnected();
      await tester.pump();
      expect(find.byType(CircularProgressIndicator), findsNothing);
      await settle(tester);
      expect(find.textContaining('Order 1'), findsOneWidget);
      expect(find.byKey(const Key('staleNoteRetry')), findsOneWidget);

      harness.api.offline = false;
      harness.api.activeOrders = [order('1', 'fulfilling')];
      leave(tester);
      comeBack(tester);
      await settle(tester);
      expect(find.byKey(const Key('staleNoteRetry')), findsNothing);
      expect(find.textContaining('Order 1'), findsOneWidget);
      await close(tester);
    });

    testWidgets('an order screen reloads on reconnect', (tester) async {
      await open(
        tester,
        const OrderDetailScreen(token: 't', orderId: 'order-1'),
      );
      int asked() => harness.api.requests['GET /api/orders/order-1'] ?? 0;
      final before = asked();
      SocketService.instance.debugConnected();
      await settle(tester);
      expect(asked(), before + 1);
      await close(tester);
    });

    testWidgets('the price question reloads on reconnect', (tester) async {
      await open(
        tester,
        const OrderPriceChangeScreen(token: 't', orderId: 'order-1'),
      );
      int asked() => harness.api.requests['GET /api/orders/order-1'] ?? 0;
      final before = asked();
      SocketService.instance.debugConnected();
      await settle(tester);
      expect(asked(), before + 1);
      await close(tester);
    });

    testWidgets('«no new orders» only when the server said so', (tester) async {
      await open(
        tester,
        ProviderHomeScreen(user: Ux03Harness.provider, token: 't'),
      );
      final stat = find.byKey(const Key('statPendingOrders'));
      await tester.ensureVisible(stat);
      await settle(tester);
      harness.api.responseDelay = const Duration(milliseconds: 200);
      await tester.tap(stat);
      await tester.pump(const Duration(milliseconds: 50));
      expect(
        find.descendant(
          of: stat,
          matching: find.byType(CircularProgressIndicator),
        ),
        findsOneWidget,
      );
      await tester.pump(const Duration(milliseconds: 300));
      await settle(tester);
      expect(find.text('No new orders'), findsOneWidget);
      await tester.pump(const Duration(seconds: 5));
      await settle(tester);

      harness.api.responseDelay = Duration.zero;
      harness.api.offlinePaths = {'/api/provider/pending-orders'};
      await tester.tap(stat);
      await settle(tester);
      expect(find.text('No new orders'), findsNothing);
      expect(
        find.text("Couldn't refresh the orders. Try again."),
        findsOneWidget,
      );
      await close(tester);
    });
  });

  group('the customer\'s home', () {
    Widget home([UserModel? user]) => HomeScreen(
      user: user ?? Ux03Harness.customer,
      role: 'customer',
      token: 't',
    );

    testWidgets('the shop row survives a failed request', (tester) async {
      harness.api.storeSections = [
        {'id': 'sec1', 'name': 'Restaurants'},
      ];
      await open(tester, home());
      final row = find.byKey(const Key('shopEntryRow'));
      expect(row, findsOneWidget);
      harness.api.offline = true;
      SocketService.instance.debugConnected();
      await settle(tester);
      expect(row, findsOneWidget);
      await close(tester);
    });

    testWidgets('no internet at first: it comes with the connection', (
      tester,
    ) async {
      harness.api.storeSections = [
        {'id': 'sec1', 'name': 'Restaurants'},
      ];
      harness.api.offline = true;
      await open(tester, home());
      final row = find.byKey(const Key('shopEntryRow'));
      expect(row, findsNothing);
      harness.api.offline = false;
      SocketService.instance.debugConnected();
      await settle(tester);
      expect(row, findsOneWidget);
      await close(tester);
    });
  });

  testWidgets('the shop gets the phone and governorate as they are now', (
    tester,
  ) async {
    harness.api.storeSections = [
      {'id': 'sec1', 'name': 'Restaurants'},
    ];
    await open(
      tester,
      HomeScreen(user: Ux03Harness.customer, role: 'customer', token: 't'),
    );
    await tester.tap(find.text('Account').last);
    await settle(tester);
    await tester.tap(find.byIcon(Icons.person_outline).last);
    await settle(tester);
    // Changed on the profile screen, after signing in.
    final profile = tester.widget<ProfileScreen>(find.byType(ProfileScreen));
    profile.onUserUpdated!(
      UserModel(
        id: '1',
        fullName: 'Customer One',
        email: 'customer@example.test',
        phone: '0599999999',
        role: 'customer',
        area: 'Nablus',
        governorate: 'نابلس',
        publicId: 'CUS-1',
      ),
    );
    await tester.pageBack();
    await settle(tester);
    await settle(tester);
    await tester.ensureVisible(find.byKey(const Key('shopEntryRow')));
    await tester.tap(find.byKey(const Key('shopEntryRow')));
    await settle(tester);
    final shop = tester.widget<ShopSectionsScreen>(
      find.byType(ShopSectionsScreen),
    );
    expect(shop.customerPhone, '0599999999');
    expect(shop.governorate, 'نابلس');
    await close(tester);
  });

  group('notifications', () {
    testWidgets('stay on screen when marking or reloading fails', (
      tester,
    ) async {
      harness.api.notifications = [
        {
          '_id': 'n1',
          'type': 'other',
          'title': 'Hello',
          'body': 'A note',
          'read': false,
          'createdAt': '2026-12-23T08:00:00.000Z',
        },
      ];
      await open(tester, const NotificationsScreen(token: 't'));
      expect(find.text('Hello'), findsOneWidget);
      harness.api.offline = true;
      await tester.tap(find.text('Mark All as Read'));
      await tester.pump();
      expect(find.byType(CircularProgressIndicator), findsNothing);
      await settle(tester);
      expect(find.text('Hello'), findsOneWidget);
      expect(find.byType(SnackBar), findsOneWidget);
      expect(tester.takeException(), isNull);
      await close(tester);
    });
  });

  // The owner, 2026-12-24: a new order rings every 15 seconds until it is
  // opened. A list that opens by itself did not open it: a touch on it does.
  group('a new order rings until it is opened', () {
    final devicePlayer = NewOrderSound.player;
    late int played;
    late List<String> seen;
    setUp(() {
      played = 0;
      seen = [];
      NewOrderSound.player = () async => played++;
      NewOrderSound.seenReporter = seen.add;
    });
    tearDown(() {
      NewOrderSound.stopRepeating();
      NewOrderSound.player = devicePlayer;
      NewOrderSound.seenReporter = null;
    });

    void storeOrderArrives() {
      SocketService.instance.debugReceiveLiveEvent('store_order_new');
      SocketService.instance.debugReceiveNotificationNew({
        'type': 'store_new_order',
        'orderId': 'o1',
        'title': 'New order',
      });
    }

    testWidgets('the store\'s list opened by itself goes on ringing', (
      tester,
    ) async {
      final orders = _Orders();
      await open(
        tester,
        StoreHomeScreen(
          user: UserModel(
            id: '9',
            fullName: 'Owner',
            email: 'o@example.test',
            phone: '0599123456',
            role: 'store',
            area: 'Al-Bireh',
            publicId: 'STO-9',
          ),
          token: 't',
          service: _Stores(),
          orderService: orders,
          live: false,
        ),
      );
      orders.orders = [_storeOrder('o1')];
      storeOrderArrives();
      await settle(tester);
      await settle(tester);
      expect(find.byKey(const Key('storeOrder-o1')), findsOneWidget);
      expect(played, 1);
      expect(seen, isEmpty);
      await tester.pump(NewOrderSound.repeatEvery);
      expect(played, 2);

      // The store touches the order: seen, here and at the server.
      await tester.tap(find.text('Order o1').first);
      await settle(tester);
      expect(seen, ['store_order']);
      await tester.pump(NewOrderSound.repeatEvery * 2);
      expect(played, 2);
      await close(tester);
    });

    testWidgets('its list already open: a touch there silences it', (
      tester,
    ) async {
      final orders = _Orders()..orders = [_storeOrder('o1')];
      await open(
        tester,
        StoreOrdersScreen(token: 't', service: orders, storeService: _Stores()),
      );
      // Nothing rings: a touch reports nothing.
      await tester.tap(find.text('Order o1').first);
      expect(seen, isEmpty);
      NewOrderSound.playAndRepeat();
      // On another tab the order is not on the screen.
      await tester.tap(find.byType(Tab).at(2));
      await settle(tester);
      expect(NewOrderSound.isRepeating, isFalse);
      expect(seen, ['store_order']);
      NewOrderSound.playAndRepeat();
      await tester.tapAt(tester.getCenter(find.byType(TabBarView)));
      expect(NewOrderSound.isRepeating, isTrue);
      expect(seen, ['store_order']);
      NewOrderSound.stopRepeating();
      await close(tester);
    });

    testWidgets('the driver\'s list on the screen: a touch silences it', (
      tester,
    ) async {
      harness.api.pendingOrders = const [];
      await open(
        tester,
        const PendingOrdersScreen(orders: [], token: 'test-token'),
      );
      NewOrderSound.playAndRepeat();
      await tester.pump(NewOrderSound.repeatEvery);
      expect(played, 2);
      await tester.tapAt(tester.getCenter(find.byType(Scaffold).first));
      expect(NewOrderSound.isRepeating, isFalse);
      expect(seen, ['order']);
      await close(tester);
    });

    testWidgets('a load older than the return to the app is not the fresh '
        'list: it loads again, and only then does a touch count', (
      tester,
    ) async {
      int asked() =>
          harness.api.requests['GET /api/provider/pending-orders'] ?? 0;
      harness.api.pendingOrders = const [];
      await open(
        tester,
        const PendingOrdersScreen(orders: [], token: 'test-token'),
      );
      final before = asked();
      harness.api.responseDelay = const Duration(milliseconds: 200);
      SocketService.instance.debugConnected();
      await tester.pump(const Duration(milliseconds: 50));
      leave(tester);
      comeBack(tester);
      // The load from before the return is in; the next one is on its way
      // (the test server counts a request when it answers it).
      await tester.pump(const Duration(milliseconds: 160));
      await tester.pump(const Duration(milliseconds: 20));
      expect(asked(), before + 1);
      final middle = tester.getCenter(find.byType(Scaffold).first);
      await tester.tapAt(middle);
      expect(seen, isEmpty, reason: 'a new order may be missing from it');
      await settle(tester);
      expect(asked(), before + 2);
      await tester.tapAt(middle);
      expect(seen, ['order']);
      await close(tester);
    });

    testWidgets('opened from the list of notifications', (tester) async {
      Map<String, dynamic> notice(String id, String type) => {
        '_id': id,
        'type': type,
        'title': 'Notice $id',
        'body': '',
        'orderId': 'o1',
        'read': false,
        'createdAt': '2026-12-23T08:00:00.000Z',
      };
      harness.api.notifications = [
        notice('n1', 'store_new_order'),
        notice('n2', 'other'),
      ];
      await open(tester, const NotificationsScreen(token: 't'));
      NewOrderSound.playAndRepeat();
      await tester.tap(find.text('Notice n2'));
      await settle(tester);
      expect(seen, isEmpty);
      await tester.tapAt(const Offset(5, 5));
      await settle(tester);
      await tester.tap(find.text('Notice n1'));
      await tester.pump();
      expect(seen, ['store_order']);
      expect(NewOrderSound.isRepeating, isFalse);
      await close(tester);
    });
  });

  testWidgets('one refresh at a time; asked meanwhile, once more after', (
    tester,
  ) async {
    final orders = _SlowOrders();
    await open(tester, CustomerStoreOrdersScreen(token: 't', service: orders));
    orders.gate.complete(const []);
    await settle(tester);
    orders.gate = Completer();
    final before = orders.mineCalls;
    for (var i = 0; i < 4; i++) {
      SocketService.instance.debugConnected();
    }
    await tester.pump();
    expect(orders.mineCalls, before + 1);
    orders.gate.complete(const []);
    await settle(tester);
    expect(orders.mineCalls, before + 2);
    await close(tester);
  });
}

class _SlowOrders extends _Orders {
  Completer<List<StoreOrderItem>> gate = Completer();

  @override
  Future<List<StoreOrderItem>> mine(String token) {
    mineCalls++;
    return gate.future;
  }
}

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../bloc/offer/offer_bloc.dart';
import '../screens/driver_papers_screen.dart';
import '../screens/my_orders_screen.dart';
import '../screens/notifications_screen.dart';
import '../screens/order_detail_screen.dart';
import '../screens/order_offers_screen.dart';
import '../screens/order_price_change_screen.dart';
import '../screens/rejected_orders_screen.dart';
import '../screens/support_chat_screen.dart';
import '../screens/order_chat_screen.dart';
import '../screens/store_billing_screen.dart';
import '../screens/store_catalog_screen.dart';
import '../screens/store_order_screen.dart';
import '../screens/store_orders_screen.dart';
import '../screens/store_ratings_screen.dart';
import 'driver_papers_service.dart';
import 'store_order_service.dart';
import 'store_service.dart';

/// Screen to open for a notification, shared by the in-app notifications
/// list and push-notification taps so both behave the same.
abstract final class NotificationRouter {
  /// Driver notifications that open the order detail.
  static const providerOrderTypes = {
    'new_order',
    'offer_accepted',
    'delivery_confirmed',
    'delivery_rejected',
    'new_rating',
    // The customer's answer to the driver's new price.
    'order_price_accepted',
    'order_price_refused',
  };

  /// Customer notifications that open the order's offers. "Your order is
  /// in progress" (order_pending) and "your order is complete" have their
  /// own lists: by then the offers are settled and the order can no longer
  /// be cancelled there.
  static const customerOrderTypes = {
    'new_offer',
    'driver_taken',
    // A driver wrote a new price on their offer.
    'offer_price_changed',
    // No offer within 30 minutes: the offers page offers resend and cancel.
    'order_no_offers',
    // No driver can take it (all turned it down, or none available): the
    // same choice.
    'order_no_drivers',
    // The store pressed "جاهز للتسليم": the delivery order's offers.
    'store_order_ready',
    // No offer 10 minutes after it was ready: sent wider, offers to come.
    'store_order_waiting_driver',
  };

  /// A store's notifications about its orders, and the tab each opens.
  static const storeOrderTabs = {
    'store_new_order': StoreOrderTab.newOrders,
    // The customer changed it before the store answered (2026-12-20).
    'store_order_customer_edited': StoreOrderTab.newOrders,
    'store_order_agreed': StoreOrderTab.preparing,
    'store_order_price_accepted': StoreOrderTab.preparing,
    'store_order_price_refused': StoreOrderTab.preparing,
    'store_order_cancelled': StoreOrderTab.past,
    'store_order_expired_store': StoreOrderTab.past,
    // The hand-over (the delivery of a ready order).
    'store_driver_accepted': StoreOrderTab.withDriver,
    'store_driver_released': StoreOrderTab.withDriver,
    'store_order_no_driver': StoreOrderTab.withDriver,
    'store_goods_returning': StoreOrderTab.withDriver,
    'store_order_picked_up': StoreOrderTab.past,
    'store_order_delivered': StoreOrderTab.past,
    'store_delivery_cancelled': StoreOrderTab.past,
    // «استلام من المحل»: an hour after ready and the customer has not come.
    'store_pickup_waiting': StoreOrderTab.pickup,
    // «بوصّلها أنا»: an hour on its way and not closed yet.
    'store_own_delivery_waiting': StoreOrderTab.ownDelivery,
  };

  /// A store's notices about what it owes the platform: its account.
  static const storeBillingTypes = {
    'store_billing_due',
    'store_billing_frozen',
    'store_billing_confirmed',
    // The team changed the store's plan (audit 2026-12-10).
    'store_billing_changed',
  };

  /// Customer notifications about a store order that open it (its id).
  static const customerStoreOrderTypes = {
    'store_order_priced',
    'store_order_price_change',
    'store_order_refused',
    'store_order_expired',
    // The store or the team ended it (audit 2026-12-10: it used to share
    // the store's type and open the store's orders).
    'store_order_cancelled_customer',
    // An order from the store's list: confirmed (straight to preparing),
    // or its lines edited by the store (owner 2026-12-15).
    'store_order_confirmed',
    'store_order_edited',
    // «استلام من المحل»: ready to collect, handed over, or cancelled
    // because the customer did not come. (Never 'store_order_ready': that
    // one opens the delivery offers.)
    'store_pickup_ready',
    'store_pickup_done',
    'store_pickup_no_show',
    // «بوصّلها أنا»: the store is on its way with it.
    'store_delivery_on_way',
  };

  /// What opens its screen by itself when it arrives while the app is open
  /// (as a new offer opens the offers): the customer's store order steps
  /// (a price to agree to, a new price to answer, refused, ended, ready).
  static const customerLiveTypes = {
    ...customerStoreOrderTypes,
    'store_order_ready',
    // The driver asks for a new price after the offer was accepted.
    'order_price_change',
  };

  /// The store's: every step of its orders opens the right tab.
  static Set<String> get storeLiveTypes => storeOrderTabs.keys.toSet();

  /// The screen a live [type] opens, as its list tag (VisibleListScreen),
  /// so it is not opened again over itself.
  static String liveTagFor(String type, String orderId) {
    if (storeOrderTabs.containsKey(type)) return 'store:orders';
    if (type == 'order_price_change') return 'order_price:$orderId';
    if (customerOrderTypes.contains(type)) return 'offers:$orderId';
    return 'store_order:$orderId';
  }

  /// The page for [type]/[orderId], or null when the notification has no
  /// order-specific screen (the caller then shows its details instead).
  /// [notice], and for an older one [title]: a driver's papers are known by it.
  static Widget? pageFor({
    required String type,
    required String orderId,
    required String token,
    String title = '',
    String notice = '',
  }) {
    if (isPapersNotice({'type': type, 'title': title, 'notice': notice})) {
      return DriverPapersScreen(token: token);
    }
    // No order: the store's account with the platform.
    if (storeBillingTypes.contains(type)) {
      return StoreBillingScreen(token: token);
    }
    // A picture not accepted, an item hidden by the team: «قائمتي».
    if (type == 'store_catalog') return StoreCatalogScreen(token: token);
    if (orderId.isEmpty) return null;

    if (type == 'delivery_confirmation') {
      return MyOrdersScreen(
        token: token,
        statuses: const {'fulfilling'},
        titleKey: 'in_progress_orders_btn',
      );
    }
    if (type == 'order_pending') {
      return MyOrdersScreen(
        token: token,
        statuses: const {'accepted', 'fulfilling'},
        titleKey: 'in_progress_orders_btn',
      );
    }
    // The driver rated the customer: the customer's orders report.
    if (type == 'order_completed' || type == 'customer_rated') {
      return MyOrdersScreen(
        token: token,
        titleKey: 'orders_report',
        readOnlyReport: true,
      );
    }
    // The driver reported a problem after starting: the order in delivery.
    if (type == 'delivery_issue') {
      return MyOrdersScreen(
        token: token,
        statuses: const {'accepted', 'fulfilling'},
        titleKey: 'in_progress_orders_btn',
      );
    }
    if (type == 'delivery_returned') {
      return MyOrdersScreen(
        token: token,
        statuses: const {'pending', 'offered', 'expired'},
        titleKey: 'offers_title',
      );
    }
    if (type == 'order_chat') {
      return OrderChatScreen(token: token, orderId: orderId);
    }
    if (type == 'order_price_change') {
      return OrderPriceChangeScreen(token: token, orderId: orderId);
    }
    if (type == 'store_new_rating') {
      return StoreRatingsScreen(token: token);
    }
    if (type == 'store_order_chat') {
      return OrderChatScreen(token: token, orderId: orderId, store: true);
    }
    final storeTab = storeOrderTabs[type];
    if (storeTab != null) {
      return StoreOrdersScreen(
        token: token,
        initialTab: storeTab,
        storeService: StoreService(),
      );
    }
    if (customerStoreOrderTypes.contains(type)) {
      return StoreOrderScreen(token: token, orderId: orderId);
    }
    if (type == 'offer_not_selected') {
      return RejectedOrdersScreen(token: token);
    }
    if (providerOrderTypes.contains(type)) {
      return OrderDetailScreen(token: token, orderId: orderId);
    }
    if (customerOrderTypes.contains(type)) {
      return BlocProvider(
        create: (_) => OfferBloc(),
        child: OrderOffersScreen(token: token, orderId: orderId),
      );
    }
    return null;
  }

  /// The screen for a tapped push notification. A support-team reply opens
  /// the support chat; notifications without an order screen (broadcasts,
  /// report replies, …) open the notifications list, where the full text is
  /// shown.
  static Widget pushPageFor({
    required Map<String, dynamic> data,
    required String token,
  }) {
    final type = (data['type'] ?? '').toString();
    final orderId = (data['orderId'] ?? '').toString();
    if (type == 'support_reply') return SupportChatScreen(token: token);
    if (isPapersNotice(data)) return DriverPapersScreen(token: token);
    return pageFor(type: type, orderId: orderId, token: token) ??
        NotificationsScreen(token: token);
  }

  /// Opens the screen for a tapped push notification ([pushPageFor]).
  static Future<void> openFromPush(
    BuildContext context, {
    required Map<String, dynamic> data,
    required String token,
  }) {
    final page = pushPageFor(data: data, token: token);
    return Navigator.push(context, MaterialPageRoute(builder: (_) => page));
  }
}

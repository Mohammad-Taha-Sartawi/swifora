import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../bloc/offer/offer_bloc.dart';
import '../screens/my_orders_screen.dart';
import '../screens/notifications_screen.dart';
import '../screens/order_detail_screen.dart';
import '../screens/order_offers_screen.dart';
import '../screens/rejected_orders_screen.dart';
import '../screens/support_chat_screen.dart';
import '../screens/order_chat_screen.dart';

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
  };

  /// Customer notifications that open the order's offers. "Your order is
  /// in progress" (order_pending) and "your order is complete" have their
  /// own lists: by then the offers are settled and the order can no longer
  /// be cancelled there.
  static const customerOrderTypes = {
    'new_offer',
    'driver_taken',
    // No offer within 30 minutes: the offers page offers resend and cancel.
    'order_no_offers',
  };

  /// The page for [type]/[orderId], or null when the notification has no
  /// order-specific screen (the caller then shows its details instead).
  static Widget? pageFor({
    required String type,
    required String orderId,
    required String token,
  }) {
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
    if (type == 'order_completed') {
      return MyOrdersScreen(
        token: token,
        titleKey: 'orders_report',
        readOnlyReport: true,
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

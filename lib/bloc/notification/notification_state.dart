import 'package:equatable/equatable.dart';
import '../../models/notification_model.dart';

abstract class NotificationState extends Equatable {
  @override
  List<Object?> get props => [];
}

class NotificationInitial extends NotificationState {}

class NotificationLoading extends NotificationState {}

class NotificationsLoaded extends NotificationState {
  final List<NotificationModel> notifications;
  final int unreadCount;

  /// The last reload failed: this is the list from before it.
  final bool stale;

  /// Why "mark all as read" did not go through, for a short message.
  final String? actionError;

  /// Which load this is: the same list loaded again is a new state, so
  /// whoever waits for the reload (pull to refresh) hears it ended.
  final int round;

  NotificationsLoaded({
    required this.notifications,
    required this.unreadCount,
    this.stale = false,
    this.actionError,
    this.round = 0,
  });

  @override
  List<Object?> get props => [
    notifications,
    unreadCount,
    stale,
    actionError,
    round,
  ];
}

class NotificationError extends NotificationState {
  final String message;
  NotificationError({required this.message});
  @override
  List<Object?> get props => [message];
}

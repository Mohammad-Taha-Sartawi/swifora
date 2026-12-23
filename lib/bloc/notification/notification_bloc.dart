import 'package:flutter_bloc/flutter_bloc.dart';
import 'notification_event.dart';
import 'notification_state.dart';
import '../../services/notification_service.dart';
import '../../services/error_text.dart';

class NotificationBloc extends Bloc<NotificationEvent, NotificationState> {
  final NotificationService _s = NotificationService();

  /// The session [_shown] was loaded for: this bloc lives as long as the
  /// app, and another account never sees the earlier one's list.
  String? _token;
  NotificationsLoaded? _shown;
  int _round = 0;

  NotificationBloc() : super(NotificationInitial()) {
    on<LoadNotifications>(_onLoad);
    on<MarkNotificationRead>(_onMarkRead);
    on<MarkAllNotificationsRead>(_onMarkAll);
  }

  /// The list on screen for [token], if there is one: it stays there while
  /// it is loaded again, and also when that fails.
  NotificationsLoaded? _shownFor(String token) =>
      _token == token ? _shown : null;

  Future<void> _onLoad(
    LoadNotifications e,
    Emitter<NotificationState> emit,
  ) async {
    if (_shownFor(e.token) == null) emit(NotificationLoading());
    try {
      final n = await _s.getNotifications(e.token);
      final u = await _s.getUnreadCount(e.token);
      final loaded = NotificationsLoaded(
        notifications: n,
        unreadCount: u,
        round: ++_round,
      );
      _token = e.token;
      _shown = loaded;
      emit(loaded);
    } catch (ex) {
      final shown = _shownFor(e.token);
      emit(
        shown == null
            ? NotificationError(message: ErrorText.of(ex))
            : NotificationsLoaded(
                notifications: shown.notifications,
                unreadCount: shown.unreadCount,
                stale: true,
                round: ++_round,
              ),
      );
    }
  }

  Future<void> _onMarkRead(
    MarkNotificationRead e,
    Emitter<NotificationState> emit,
  ) async {
    try {
      await _s.markRead(e.token, e.id);
    } catch (_) {
      // Offline: it stays unread, and its screen opened all the same.
      return;
    }
    add(LoadNotifications(token: e.token));
  }

  Future<void> _onMarkAll(
    MarkAllNotificationsRead e,
    Emitter<NotificationState> emit,
  ) async {
    try {
      await _s.markAllRead(e.token);
    } catch (ex) {
      final shown = _shownFor(e.token);
      if (shown != null) {
        emit(
          NotificationsLoaded(
            notifications: shown.notifications,
            unreadCount: shown.unreadCount,
            stale: shown.stale,
            actionError: ErrorText.of(ex),
            round: ++_round,
          ),
        );
      }
      return;
    }
    add(LoadNotifications(token: e.token));
  }
}

import 'dart:async';
import '../services/poll_gate.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../bloc/notification/notification_bloc.dart';
import '../bloc/notification/notification_event.dart';
import '../bloc/notification/notification_state.dart';
import '../services/responsive.dart';
import '../services/app_link_opener.dart';
import '../services/new_order_sound.dart';
import '../services/notification_router.dart';
import '../services/push_notification_service.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';
import '../bloc/app/app_bloc.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_stale_note.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_status_badge.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/broadcast_popup.dart';
import '../widgets/brand/swifora_brand.dart';
import '../services/list_screen_navigation.dart';

class NotificationsScreen extends StatefulWidget {
  final String token;
  const NotificationsScreen({super.key, required this.token});
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen>
    with ListScreenNavigation {
  Timer? _refreshTimer;
  final PollGate _poll = PollGate();

  @override
  void initState() {
    super.initState();
    context.read<NotificationBloc>().add(
      LoadNotifications(token: widget.token),
    );
    _refreshTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (mounted && _poll.shouldRun(context)) {
        context.read<NotificationBloc>().add(
          LoadNotifications(token: widget.token),
        );
      }
    });
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    super.dispose();
  }

  @override
  String get listScreenTag => 'notifications';

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    final isAr = context.watch<AppBloc>().state.locale.languageCode == 'ar';
    final scheme = Theme.of(context).colorScheme;
    final pinnedTone = appToneStyle(context, AppTone.warning);
    return Directionality(
      textDirection: isAr ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(AppLocalization.get(context, 'notifications')),
          centerTitle: true,
          actions: [
            TextButton(
              onPressed: () => context.read<NotificationBloc>().add(
                MarkAllNotificationsRead(token: widget.token),
              ),
              child: Text(AppLocalization.get(context, 'mark_all_read')),
            ),
          ],
        ),
        body: SafeArea(
          top: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: BlocConsumer<NotificationBloc, NotificationState>(
                listenWhen: (_, state) =>
                    state is NotificationsLoaded && state.actionError != null,
                listener: (context, state) => AppFeedback.error(
                  context,
                  (state as NotificationsLoaded).actionError!,
                ),
                builder: (context, state) {
                  trackListItems(
                    state is NotificationsLoaded
                        ? state.notifications.length
                        : null,
                  );
                  if (state is NotificationLoading ||
                      state is NotificationInitial) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  if (state is NotificationsLoaded) {
                    if (state.notifications.isEmpty) {
                      return AppEmptyState(
                        icon: Icons.notifications_none_outlined,
                        title: AppLocalization.get(context, 'no_notifications'),
                        message: AppLocalization.get(
                          context,
                          'no_notifications_hint',
                        ),
                      );
                    }
                    final list = RefreshIndicator(
                      onRefresh: () async {
                        final bloc = context.read<NotificationBloc>();
                        bloc.add(LoadNotifications(token: widget.token));
                        await bloc.stream.firstWhere(
                          (s) => s is! NotificationLoading,
                        );
                      },
                      child: ListView.builder(
                        padding: EdgeInsets.symmetric(
                          horizontal: Responsive.paddingHorizontal(context),
                          vertical: Responsive.paddingVertical(context),
                        ),
                        itemCount: state.notifications.length,
                        itemBuilder: (_, i) {
                          final n = state.notifications[i];
                          final isPinned = n.pinned;
                          // A row with a tinted icon tile; unread ones
                          // tinted teal (approved «واضح وكبير», 2026-12-15).
                          return Card(
                            margin: const EdgeInsets.only(
                              bottom: AppSpacing.sm,
                            ),
                            elevation: 0,
                            color: isPinned
                                ? pinnedTone.background
                                : (n.read
                                      ? scheme.surfaceContainerLow
                                      : scheme.primaryContainer.withValues(
                                          alpha: 0.45,
                                        )),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadiusDirectional.circular(
                                AppRadius.lg,
                              ),
                              side: BorderSide(
                                color: isPinned
                                    ? pinnedTone.border
                                    : scheme.outlineVariant,
                                width: isPinned ? 1.5 : 1,
                              ),
                            ),
                            child: ListTile(
                              contentPadding:
                                  const EdgeInsetsDirectional.symmetric(
                                    horizontal: AppSpacing.md,
                                    vertical: AppSpacing.xs,
                                  ),
                              leading: SwiforaIconTile(
                                icon: _iconForType(n.type),
                                tone: isPinned
                                    ? AppTone.warning
                                    : n.read
                                    ? AppTone.neutral
                                    : AppTone.primary,
                                size: 44,
                              ),
                              title: Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      n.title,
                                      style: Theme.of(
                                        context,
                                      ).textTheme.titleMedium,
                                    ),
                                  ),
                                  if (isPinned)
                                    Padding(
                                      padding: const EdgeInsetsDirectional.only(
                                        start: AppSpacing.xs,
                                      ),
                                      child: AppStatusBadge(
                                        label: AppLocalization.get(
                                          context,
                                          'pinned',
                                        ),
                                        tone: AppTone.warning,
                                        icon: Icons.push_pin,
                                      ),
                                    ),
                                ],
                              ),
                              subtitle: Text(
                                n.body,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodyMedium,
                              ),
                              trailing: n.read && !isPinned
                                  ? null
                                  : isPinned
                                  ? Icon(
                                      Icons.push_pin,
                                      size: 16,
                                      color: pinnedTone.foreground,
                                    )
                                  : AppStatusBadge(
                                      label: AppLocalization.get(
                                        context,
                                        'unread',
                                      ),
                                      tone: AppTone.info,
                                    ),
                              onTap: () {
                                if (!n.read) {
                                  context.read<NotificationBloc>().add(
                                    MarkNotificationRead(
                                      token: widget.token,
                                      id: n.id,
                                    ),
                                  );
                                }
                                _openNotification(context, n);
                              },
                            ),
                          );
                        },
                      ),
                    );
                    if (!state.stale) return list;
                    return Column(
                      children: [
                        AppStaleNote(
                          onRetry: () => context.read<NotificationBloc>().add(
                            LoadNotifications(token: widget.token),
                          ),
                        ),
                        Expanded(child: list),
                      ],
                    );
                  }
                  if (state is NotificationError) {
                    return AppErrorState(
                      message: state.message,
                      onRetry: () => context.read<NotificationBloc>().add(
                        LoadNotifications(token: widget.token),
                      ),
                    );
                  }
                  return const SizedBox();
                },
              ),
            ),
          ),
        ),
      ),
    );
  }

  IconData _iconForType(String type) {
    switch (type) {
      case 'new_offer':
        return Icons.monetization_on;
      case 'offer_accepted':
        return Icons.check_circle;
      case 'offer_not_selected':
        return Icons.block_outlined;
      case 'driver_taken':
        return Icons.person_off_outlined;
      case 'new_order':
        return Icons.assignment_outlined;
      case 'order_pending':
        return Icons.delivery_dining;
      case 'order_completed':
        return Icons.check_circle_outline;
      case 'delivery_confirmation':
        return Icons.assignment_turned_in_outlined;
      case 'delivery_confirmed':
        return Icons.verified_outlined;
      case 'delivery_rejected':
        return Icons.report_gmailerrorred_outlined;
      case 'new_rating':
      case 'customer_rated':
        return Icons.star_outline_rounded;
      case 'report_reply':
        return Icons.support_agent;
      case 'feedback_reply':
        return Icons.lightbulb_outline;
      case 'broadcast':
        return Icons.campaign;
      case 'order_cancelled':
        return Icons.cancel_outlined;
      case 'order_no_offers':
        return Icons.hourglass_disabled_outlined;
      case 'acceptance_revoked':
        return Icons.remove_done_rounded;
      case 'delivery_returned':
        return Icons.assignment_return_outlined;
      default:
        return Icons.notifications;
    }
  }

  void _openNotification(BuildContext context, dynamic n) {
    // A new order opened from here too: it stops ringing.
    final ringKind = PushNotificationService.ringKindOfType(n.type.toString());
    if (ringKind != null) NewOrderSound.seen(ringKind);
    final page = NotificationRouter.pageFor(
      type: n.type.toString(),
      orderId: n.orderId.toString(),
      token: widget.token,
      title: n.title.toString(),
      notice: n.notice.toString(),
    );
    if (page == null) {
      _showDetail(context, n);
      return;
    }
    Navigator.push(context, MaterialPageRoute(builder: (_) => page));
  }

  void _showDetail(BuildContext context, dynamic n) {
    // A group message's button, when this home can open it.
    final links = AppLinkOpener.home;
    final canOpen =
        n.buttonLabel.isNotEmpty && (links?.canOpen(n.link) ?? false);
    showDialog(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Row(
          children: [
            Icon(
              _iconForType(n.type),
              color: n.pinned
                  ? appToneStyle(dialogContext, AppTone.warning).foreground
                  : Theme.of(dialogContext).colorScheme.primary,
              size: 24,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(n.title, style: const TextStyle(fontSize: 16)),
            ),
          ],
        ),
        content: SingleChildScrollView(
          child: BroadcastContent(
            image: n.image,
            body: n.body,
            style: const TextStyle(fontSize: 14, height: 1.6),
          ),
        ),
        actions: [
          if (canOpen)
            FilledButton(
              key: const Key('broadcastOpenButton'),
              onPressed: () {
                Navigator.pop(dialogContext);
                links!.open(n.link);
              },
              child: Text(n.buttonLabel),
            ),
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(AppLocalization.get(context, 'ok')),
          ),
        ],
      ),
    );
  }
}

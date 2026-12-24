import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../bloc/notification/notification_bloc.dart';
import '../../bloc/notification/notification_state.dart';
import '../../screens/contact_us_screen.dart';
import '../../screens/notifications_screen.dart';
import '../../screens/legal_document_screen.dart';
import '../../screens/settings_screen.dart';
import '../../services/legal_service.dart';
import '../../services/localization_service.dart';
import '../../services/theme_service.dart';
import '../ui/app_tone.dart';
import '../ui/verified_badge.dart';
import 'swifora_brand.dart';

/// Header pieces and the account menu shared by the approved Customer Home
/// and Driver Dashboard. Everything that used to sit in the AppBar (profile,
/// theme, language, settings, logout) stays one tap away in [showSwiforaAccountSheet].

Future<void> openSwiforaNotifications(BuildContext context, String token) {
  return Navigator.push(
    context,
    MaterialPageRoute(
      builder: (_) => BlocProvider.value(
        value: context.read<NotificationBloc>(),
        child: NotificationsScreen(token: token),
      ),
    ),
  );
}

/// Notifications bell with the unread count.
class SwiforaNotificationButton extends StatelessWidget {
  final String token;
  final double size;

  const SwiforaNotificationButton({
    super.key,
    required this.token,
    this.size = SwiforaHeaderAction.size,
  });

  @override
  Widget build(BuildContext context) {
    return BlocBuilder<NotificationBloc, NotificationState>(
      builder: (context, state) {
        final unread = state is NotificationsLoaded ? state.unreadCount : 0;
        final tooltip = AppLocalization.get(context, 'notifications');
        return SwiforaRoundButton(
          tooltip: tooltip,
          badgeCount: unread,
          badgeLabel:
              '$tooltip. ${AppLocalization.get(context, 'unread_notifications').replaceAll('%d', '$unread')}',
          onPressed: () => openSwiforaNotifications(context, token),
          size: size,
          child: const Icon(Icons.notifications_none_rounded),
        );
      },
    );
  }
}

/// A header action next to the notifications (support, report). The account
/// menu is in the bottom bar ("Account"), so the header has no initial-letter
/// button.
class SwiforaHeaderAction extends StatelessWidget {
  static const double size = 48;

  final IconData icon;
  final String tooltip;
  final VoidCallback onPressed;
  final int badgeCount;
  final String? badgeLabel;

  const SwiforaHeaderAction({
    super.key,
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.badgeCount = 0,
    this.badgeLabel,
  });

  @override
  Widget build(BuildContext context) {
    return SwiforaRoundButton(
      tooltip: tooltip,
      badgeCount: badgeCount,
      badgeLabel: badgeLabel,
      onPressed: onPressed,
      size: size,
      child: Icon(icon),
    );
  }
}

Future<void> showSwiforaAccountSheet(
  BuildContext context, {
  required String fullName,
  bool accountVerified = false,
  required VoidCallback onProfile,
  required Future<void> Function() onLogout,
  VoidCallback? onDeleteAccount,
  VoidCallback? onFeedback,
  VoidCallback? onAppTour,
  List<Widget> extraTiles = const [],
}) {
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheetContext) {
      final theme = Theme.of(sheetContext);
      final scheme = theme.colorScheme;

      // Rows with a tinted icon tile and a chevron (approved «واضح وكبير»,
      // 2026-12-15).
      Widget tile({
        required IconData icon,
        required String label,
        required VoidCallback onTap,
        bool danger = false,
        Key? key,
        String? trailing,
      }) {
        return ListTile(
          key: key,
          leading: SwiforaIconTile(
            icon: icon,
            tone: danger ? AppTone.danger : AppTone.primary,
            size: 44,
          ),
          title: Text(
            label,
            style: theme.textTheme.titleMedium?.copyWith(
              color: danger ? scheme.error : null,
            ),
          ),
          trailing: trailing == null
              ? Icon(Icons.chevron_right, color: scheme.onSurfaceVariant)
              : Text(trailing, style: theme.textTheme.labelLarge),
          onTap: onTap,
        );
      }

      // Scrolls on short phones: the rows (with «دليل الاستخدام», 2026-12-17)
      // can be taller than the sheet.
      return SafeArea(
        child: SingleChildScrollView(
          child: Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              AppSpacing.sm,
              0,
              AppSpacing.sm,
              AppSpacing.lg,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.lg,
                    vertical: AppSpacing.sm,
                  ),
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: NameWithBadge(
                      name: fullName,
                      verified: accountVerified,
                      maxLines: 2,
                      style: theme.textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
                tile(
                  icon: Icons.person_outline,
                  label: AppLocalization.get(sheetContext, 'profile'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    onProfile();
                  },
                ),
                ...extraTiles,
                // The tour of the home screen's buttons, again.
                if (onAppTour != null)
                  tile(
                    key: const Key('accountAppTour'),
                    icon: Icons.tips_and_updates_outlined,
                    label: AppLocalization.get(sheetContext, 'app_tour_menu'),
                    onTap: () {
                      Navigator.pop(sheetContext);
                      onAppTour();
                    },
                  ),
                if (onFeedback != null)
                  tile(
                    key: const Key('accountFeedback'),
                    icon: Icons.lightbulb_outline,
                    label: AppLocalization.get(sheetContext, 'feedback_title'),
                    onTap: () {
                      Navigator.pop(sheetContext);
                      onFeedback();
                    },
                  ),
                tile(
                  key: const Key('accountContactUs'),
                  icon: Icons.contact_phone_outlined,
                  label: AppLocalization.get(sheetContext, 'contact_us_title'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    ContactUsScreen.show(context);
                  },
                ),
                // Language and appearance are changed in Settings only.
                tile(
                  key: const Key('accountSettings'),
                  icon: Icons.settings_outlined,
                  label: AppLocalization.get(sheetContext, 'settings'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    Navigator.push(
                      context,
                      MaterialPageRoute(builder: (_) => const SettingsScreen()),
                    );
                  },
                ),
                tile(
                  key: const Key('accountPrivacyPolicy'),
                  icon: Icons.privacy_tip_outlined,
                  label: AppLocalization.get(sheetContext, 'privacy_policy'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    LegalDocumentScreen.open(context, LegalService.privacy);
                  },
                ),
                tile(
                  key: const Key('accountTermsOfUse'),
                  icon: Icons.description_outlined,
                  label: AppLocalization.get(sheetContext, 'terms_of_use'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    LegalDocumentScreen.open(context, LegalService.terms);
                  },
                ),
                if (onDeleteAccount != null)
                  tile(
                    key: const Key('accountDeleteAccount'),
                    danger: true,
                    icon: Icons.person_remove_outlined,
                    label: AppLocalization.get(sheetContext, 'delete_account'),
                    onTap: () {
                      Navigator.pop(sheetContext);
                      onDeleteAccount();
                    },
                  ),
                const SizedBox(height: AppSpacing.md),
                Padding(
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.md,
                  ),
                  child: Tooltip(
                    message: AppLocalization.get(sheetContext, 'logout'),
                    child: OutlinedButton.icon(
                      key: const Key('accountLogout'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: scheme.error,
                        side: BorderSide(color: scheme.error, width: 2),
                      ),
                      icon: const Icon(Icons.logout),
                      label: Text(AppLocalization.get(sheetContext, 'logout')),
                      onPressed: () async {
                        Navigator.pop(sheetContext);
                        await onLogout();
                      },
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
}

/// One destination of the approved bottom navigation.
class SwiforaNavItem {
  final IconData icon;
  final IconData selectedIcon;
  final String labelKey;
  final VoidCallback? onTap;

  const SwiforaNavItem({
    required this.icon,
    required this.selectedIcon,
    required this.labelKey,
    this.onTap,
  });
}

/// Bottom navigation. The first item is the current home screen, unless
/// [selectedIndex] says otherwise; the others open their existing screens (or
/// the account menu), so routes and back behaviour stay as they were.
class SwiforaBottomNav extends StatelessWidget {
  final List<SwiforaNavItem> items;

  final int selectedIndex;

  const SwiforaBottomNav({
    super.key,
    required this.items,
    this.selectedIndex = 0,
  });

  @override
  Widget build(BuildContext context) {
    return NavigationBar(
      selectedIndex: selectedIndex,
      onDestinationSelected: (index) => items[index].onTap?.call(),
      destinations: [
        for (final item in items)
          NavigationDestination(
            // The app's tour finds the destinations by these keys.
            key: Key('nav_${item.labelKey}'),
            icon: Icon(item.icon),
            selectedIcon: Icon(item.selectedIcon),
            label: AppLocalization.get(context, item.labelKey),
          ),
      ],
    );
  }
}

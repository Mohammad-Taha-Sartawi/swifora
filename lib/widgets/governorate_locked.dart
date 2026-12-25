// A driver's or a store's governorate (the owner, 2026-12-25): shown with a
// lock, since only the team changes it, and the way to ask for it.
import 'package:flutter/material.dart';

import '../screens/support_chat_screen.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';

/// The governorate as a field that cannot be changed.
class GovernorateLockedField extends StatelessWidget {
  const GovernorateLockedField({super.key, required this.name});

  final String name;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return MergeSemantics(
      child: InputDecorator(
        key: const Key('governorateLocked'),
        decoration: InputDecoration(
          labelText: AppLocalization.get(context, 'governorate'),
          fillColor: scheme.surfaceContainerHigh,
          suffixIcon: Icon(Icons.lock_rounded, color: scheme.onSurface),
        ),
        child: Text(name),
      ),
    );
  }
}

/// «المحافظة ثابتة...» and «احكي مع الدعم».
class GovernorateLockedNote extends StatelessWidget {
  const GovernorateLockedNote({super.key, required this.token});

  final String token;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(AppSpacing.md),
          decoration: BoxDecoration(
            color: scheme.primaryContainer,
            borderRadius: BorderRadius.circular(AppRadius.lg),
          ),
          child: Text(
            AppLocalization.get(context, 'governorate_fixed'),
            style: theme.textTheme.bodyMedium?.copyWith(
              color: scheme.onPrimaryContainer,
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        ElevatedButton.icon(
          key: const Key('governorateSupport'),
          onPressed: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => SupportChatScreen(token: token),
            ),
          ),
          icon: const Icon(Icons.support_agent_rounded),
          label: Text(AppLocalization.get(context, 'talk_to_support')),
        ),
      ],
    );
  }
}

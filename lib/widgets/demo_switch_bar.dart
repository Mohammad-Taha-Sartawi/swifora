import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../bloc/auth/auth_bloc.dart';
import '../bloc/auth/auth_event.dart';
import '../bloc/auth/auth_state.dart';
import '../models/user_model.dart';
import '../screens/role_home.dart';
import '../services/auth_service.dart';
import '../services/error_text.dart';
import '../services/localization_service.dart';
import 'ui/app_tone.dart';

/// «حساب عرض» (the owner, 2026-12-18): one username opens a customer, a
/// driver and a store closed on themselves, for someone who explains the
/// app. This bar, on top of each of their homes, moves between the three
/// with one tap. Nothing for any other account.
class DemoSwitchBar extends StatefulWidget {
  const DemoSwitchBar({
    super.key,
    required this.user,
    required this.token,
    this.auth,
  });

  final UserModel user;
  final String token;

  /// Tests pass their own.
  final AuthService? auth;

  @override
  State<DemoSwitchBar> createState() => _DemoSwitchBarState();
}

class _DemoSwitchBarState extends State<DemoSwitchBar> {
  bool _busy = false;

  Future<void> _switchTo(String role) async {
    if (_busy || role == widget.user.role) return;
    setState(() => _busy = true);
    final bloc = context.read<AuthBloc>();
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    try {
      final session = await (widget.auth ?? AuthService()).demoSwitch(
        widget.token,
        role,
      );
      bloc.add(AuthResponseReceivedEvent(session));
      final state = await bloc.stream.firstWhere(
        (s) => s is AuthSuccess || s is AuthError,
      );
      if (state is AuthSuccess) {
        navigator.pushAndRemoveUntil(
          MaterialPageRoute(
            builder: (_) => roleHomeFor(state.user, state.token),
          ),
          (_) => false,
        );
        return;
      }
      if (state is AuthError) throw Exception(state.message);
    } catch (e) {
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text(ErrorText.of(e))));
      setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.user.demo) return const SizedBox.shrink();
    final tone = appToneStyle(context, AppTone.warning);
    final roles = <(String, String, IconData)>[
      ('customer', 'demo_bar_customer', Icons.person_outline),
      ('provider', 'demo_bar_driver', Icons.delivery_dining_outlined),
      ('store', 'demo_bar_store', Icons.storefront_outlined),
    ];
    return Container(
      key: const Key('demoSwitchBar'),
      margin: const EdgeInsetsDirectional.only(bottom: 12),
      padding: const EdgeInsetsDirectional.all(10),
      decoration: BoxDecoration(
        color: tone.background,
        border: Border.all(color: tone.border),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.theater_comedy_outlined, color: tone.foreground),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  AppLocalization.get(context, 'demo_bar_title'),
                  style: TextStyle(
                    color: tone.foreground,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              if (_busy)
                SizedBox.square(
                  dimension: 18,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: tone.foreground,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              for (final (index, (role, label, icon)) in roles.indexed) ...[
                if (index > 0) const SizedBox(width: 8),
                Expanded(
                  child: _RoleButton(
                    key: Key('demoSwitch:$role'),
                    label: AppLocalization.get(context, label),
                    icon: icon,
                    selected: role == widget.user.role,
                    tone: tone,
                    onTap: _busy ? null : () => _switchTo(role),
                  ),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}

class _RoleButton extends StatelessWidget {
  const _RoleButton({
    super.key,
    required this.label,
    required this.icon,
    required this.selected,
    required this.tone,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final AppToneStyle tone;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final foreground = selected ? tone.onSolid : scheme.onSurface;
    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: selected ? tone.solid : scheme.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: BorderSide(color: selected ? tone.solid : tone.border),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: selected ? null : onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(icon, size: 20, color: foreground),
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      label,
                      maxLines: 1,
                      softWrap: false,
                      overflow: TextOverflow.fade,
                      style: TextStyle(
                        color: foreground,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

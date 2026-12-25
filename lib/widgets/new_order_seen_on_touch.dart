import 'package:flutter/material.dart';

import '../services/new_order_sound.dart';

/// Around a list of new orders: while one rings, the first touch on the
/// list is what opens it (the owner, 2026-12-24: it rings until it is
/// opened). The list may have opened by itself, or been on the screen
/// already, with nobody looking at it.
class NewOrderSeenOnTouch extends StatelessWidget {
  /// Whose new orders ring: 'order' (a driver's) or 'store_order'.
  final String kind;

  /// Whether the new orders are what the screen shows now.
  final bool Function()? shown;
  final Widget child;

  const NewOrderSeenOnTouch({
    super.key,
    required this.kind,
    this.shown,
    required this.child,
  });

  @override
  Widget build(BuildContext context) => Listener(
    behavior: HitTestBehavior.translucent,
    onPointerDown: (_) {
      if (NewOrderSound.isRepeating && (shown?.call() ?? true)) {
        NewOrderSound.seen(kind);
      }
    },
    child: child,
  );
}

import 'package:flutter/material.dart';

import '../services/new_order_sound.dart';

/// Around a list of new orders: while one rings, the first touch on the
/// list is what opens it (the owner, 2026-12-24: it rings until it is
/// opened). The list may have opened by itself, or been on the screen
/// already, with nobody looking at it.
///
/// So is the first touch after coming back to the app: in the background
/// only the server rings (services/orderRings.js), and it goes on until it
/// is told.
class NewOrderSeenOnTouch extends StatefulWidget {
  /// Whose new orders ring: 'order' (a driver's) or 'store_order'.
  final String kind;

  /// Whether the new orders are what the screen shows now.
  final bool Function()? shown;

  /// How many times the list was loaded: back in the app, a touch counts
  /// once it is loaded again, with what arrived meanwhile.
  final int Function() loads;
  final Widget child;

  const NewOrderSeenOnTouch({
    super.key,
    required this.kind,
    this.shown,
    required this.loads,
    required this.child,
  });

  @override
  State<NewOrderSeenOnTouch> createState() => _NewOrderSeenOnTouchState();
}

class _NewOrderSeenOnTouchState extends State<NewOrderSeenOnTouch> {
  late final AppLifecycleListener _lifecycle;

  /// The loads at the return to the app, until the touch after it.
  int? _loadsAtReturn;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onResume: () => _loadsAtReturn = widget.loads(),
    );
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  bool get _freshSinceReturn {
    final before = _loadsAtReturn;
    return before != null && widget.loads() != before;
  }

  @override
  Widget build(BuildContext context) => Listener(
    behavior: HitTestBehavior.translucent,
    onPointerDown: (_) {
      if (!NewOrderSound.isRepeating && !_freshSinceReturn) return;
      if (!(widget.shown?.call() ?? true)) return;
      _loadsAtReturn = null;
      NewOrderSound.seen(widget.kind);
    },
    child: widget.child,
  );
}

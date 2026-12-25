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

  /// The loads of the list are numbered: [asked] is the last one sent,
  /// [loaded] the one on the screen. Back in the app, a touch counts once
  /// the screen shows a load sent after the return: an older one may miss
  /// what arrived meanwhile.
  final int Function() asked;
  final int Function() loaded;
  final Widget child;

  const NewOrderSeenOnTouch({
    super.key,
    required this.kind,
    this.shown,
    required this.asked,
    required this.loaded,
    required this.child,
  });

  @override
  State<NewOrderSeenOnTouch> createState() => _NewOrderSeenOnTouchState();
}

class _NewOrderSeenOnTouchState extends State<NewOrderSeenOnTouch> {
  late final AppLifecycleListener _lifecycle;

  /// The last load sent before the return to the app, until the touch
  /// after it.
  int? _askedBeforeReturn;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      // The last state before «resumed» is «inactive»: by «resumed» itself
      // the screen may have sent its new load already.
      onInactive: () => _askedBeforeReturn = widget.asked(),
    );
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  bool get _freshSinceReturn {
    final before = _askedBeforeReturn;
    return before != null && widget.loaded() > before;
  }

  @override
  Widget build(BuildContext context) => Listener(
    behavior: HitTestBehavior.translucent,
    onPointerDown: (_) {
      if (!NewOrderSound.isRepeating && !_freshSinceReturn) return;
      if (!(widget.shown?.call() ?? true)) return;
      _askedBeforeReturn = null;
      NewOrderSound.seen(widget.kind);
    },
    child: widget.child,
  );
}

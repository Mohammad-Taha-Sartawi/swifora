import 'package:flutter/material.dart';

import '../../screens/maintenance_screen.dart';
import '../../services/maintenance_service.dart';

/// Covers the whole app with the maintenance screen while maintenance mode
/// is on (services/maintenance_service.dart): when a request is refused for
/// maintenance, and when the app starts or comes back to the foreground and
/// the server says it is on.
///
/// The app stays mounted under the screen, so the pages, the open forms and
/// the session are as they were; it only cannot be touched or focused. When
/// a check says it is over the screen goes and [onEnded] runs (the app then
/// retries what failed on its way, such as restoring the saved session).
class MaintenanceGate extends StatefulWidget {
  const MaintenanceGate({
    super.key,
    required this.child,
    this.service,
    this.onEnded,
  });

  final Widget child;
  final MaintenanceService? service;
  final VoidCallback? onEnded;

  @override
  State<MaintenanceGate> createState() => _MaintenanceGateState();
}

class _MaintenanceGateState extends State<MaintenanceGate>
    with WidgetsBindingObserver {
  MaintenanceService get _service =>
      widget.service ?? MaintenanceService.instance;

  bool _wasActive = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _wasActive = _service.active;
    _service.notice.addListener(_changed);
    // At start: the app may open while maintenance is already on.
    WidgetsBinding.instance.addPostFrameCallback((_) => _service.check());
  }

  @override
  void didUpdateWidget(MaintenanceGate oldWidget) {
    super.didUpdateWidget(oldWidget);
    final old = oldWidget.service ?? MaintenanceService.instance;
    if (old != _service) {
      old.notice.removeListener(_changed);
      _service.notice.addListener(_changed);
      _wasActive = _service.active;
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _service.notice.removeListener(_changed);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _service.check();
  }

  void _changed() {
    final active = _service.active;
    if (active && !_wasActive) {
      // The keyboard closes; what was typed stays in its field.
      FocusManager.instance.primaryFocus?.unfocus();
    }
    final ended = _wasActive && !active;
    _wasActive = active;
    if (mounted) setState(() {});
    if (ended) widget.onEnded?.call();
  }

  @override
  Widget build(BuildContext context) {
    final notice = _service.notice.value;
    // The app is always the first child, so it keeps its state when the
    // screen comes and goes.
    return Stack(
      fit: StackFit.expand,
      children: [
        ExcludeFocus(excluding: notice != null, child: widget.child),
        if (notice != null)
          BlockSemantics(
            child: MaintenanceScreen(
              message: notice.message,
              onRetry: _service.check,
            ),
          ),
      ],
    );
  }
}

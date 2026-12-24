import 'dart:async';

import 'package:flutter/material.dart';

import '../../services/app_features.dart';
import '../../services/socket_service.dart';

/// Shows [child] while [feature] is on, and [whenOff] (nothing, unless
/// given; it gets the owner's words) while the owner has it off. It changes
/// at once, on an open screen too.
class FeatureOn extends StatelessWidget {
  const FeatureOn(this.feature, {super.key, required this.child, this.whenOff});

  final AppFeature feature;
  final Widget child;
  final Widget Function(BuildContext context, String message)? whenOff;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
    valueListenable: AppFeatures.instance.off,
    builder: (context, off, _) {
      final message = off[feature];
      if (message == null) return child;
      return whenOff?.call(context, message) ?? const SizedBox.shrink();
    },
  );
}

/// Keeps [AppFeatures] up to date for the whole app: at start, when the app
/// or the live connection comes back, and when the owner changes one.
class FeatureWatcher extends StatefulWidget {
  const FeatureWatcher({super.key, required this.child});

  final Widget child;

  @override
  State<FeatureWatcher> createState() => _FeatureWatcherState();
}

class _FeatureWatcherState extends State<FeatureWatcher>
    with WidgetsBindingObserver {
  final _subs = <StreamSubscription<void>>[];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final socket = SocketService.instance;
    for (final signal in [socket.onFeaturesChanged, socket.onConnected]) {
      _subs.add(signal.listen((_) => _refresh()));
    }
    WidgetsBinding.instance.addPostFrameCallback((_) => _refresh());
  }

  void _refresh() => unawaited(AppFeatures.instance.refresh());

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    for (final sub in _subs) {
      sub.cancel();
    }
    AppFeatures.instance.stopWaiting();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

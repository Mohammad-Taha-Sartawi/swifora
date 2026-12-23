import 'dart:async';

import 'package:flutter/widgets.dart';

import 'poll_gate.dart';
import 'socket_service.dart';

class _ResumeObserver with WidgetsBindingObserver {
  _ResumeObserver(this.onResume);

  final VoidCallback onResume;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) onResume();
  }
}

/// Keeps a waiting screen up to date with what it missed: it reloads when
/// the app comes back to the front and when the live connection comes back
/// (events sent meanwhile never arrive), and every [liveRefreshEvery] while
/// the screen is the one in front, when it asks for that.
///
/// [refreshLive] must be silent: it keeps what is on screen, shows no
/// loading sign and touches nothing the user is typing. One refresh runs at
/// a time; asked again meanwhile, it runs once more at the end.
mixin LiveRefresh<T extends StatefulWidget> on State<T> {
  /// Loads the screen's data again, silently.
  Future<void> refreshLive();

  /// How often to reload while the screen is open and the app is in front;
  /// null for only on resume and on reconnect.
  Duration? get liveRefreshEvery => null;

  late final _ResumeObserver _liveLifecycle = _ResumeObserver(_runLiveRefresh);
  StreamSubscription<void>? _liveConnected;
  Timer? _liveTimer;
  bool _liveRunning = false;
  bool _liveAgain = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(_liveLifecycle);
    _liveConnected = SocketService.instance.onConnected.listen(
      (_) => _runLiveRefresh(),
    );
    final every = liveRefreshEvery;
    if (every != null) {
      // A little under the timer's step, so a tick never comes "too early".
      final gate = PollGate(whenLive: every - const Duration(seconds: 2));
      _liveTimer = Timer.periodic(every, (_) {
        if (mounted && gate.shouldRun(context)) _runLiveRefresh();
      });
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(_liveLifecycle);
    _liveConnected?.cancel();
    _liveTimer?.cancel();
    super.dispose();
  }

  Future<void> _runLiveRefresh() async {
    if (!mounted) return;
    if (_liveRunning) {
      _liveAgain = true;
      return;
    }
    _liveRunning = true;
    try {
      do {
        _liveAgain = false;
        await refreshLive();
      } while (_liveAgain && mounted);
    } catch (_) {
      // Still offline: the screen keeps what it shows.
    } finally {
      _liveRunning = false;
    }
  }
}

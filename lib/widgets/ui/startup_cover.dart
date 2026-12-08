import 'dart:async';

import 'package:flutter/material.dart';

/// What the app shows while it checks the saved session at start: the same
/// logo on the same colour as the native splash, so the splash seems to stay
/// until the person's home screen (or the sign-in form) is ready.
///
/// A small spinner appears only if the check takes long (a slow network), so
/// a quick start shows no flicker.
class StartupCover extends StatefulWidget {
  const StartupCover({super.key});

  /// The native splash colour (flutter_native_splash.yaml).
  static const background = Color(0xFF031432);

  /// How long the check may take before the spinner appears.
  static const spinnerDelay = Duration(milliseconds: 1200);

  @override
  State<StartupCover> createState() => _StartupCoverState();
}

class _StartupCoverState extends State<StartupCover> {
  Timer? _timer;
  bool _showSpinner = false;

  @override
  void initState() {
    super.initState();
    _timer = Timer(StartupCover.spinnerDelay, () {
      if (mounted) setState(() => _showSpinner = true);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      key: const Key('startupCover'),
      label: 'Swifora',
      liveRegion: true,
      child: ColoredBox(
        color: StartupCover.background,
        child: Stack(
          alignment: Alignment.center,
          children: [
            // The Android 12+ splash draws this image in a 240 dp box.
            Image.asset(
              'assets/branding/splash_logo_android12.png',
              width: 240,
              height: 240,
              excludeFromSemantics: true,
              errorBuilder: (_, _, _) =>
                  const SizedBox(width: 240, height: 240),
            ),
            Align(
              alignment: const Alignment(0, 0.55),
              child: AnimatedOpacity(
                opacity: _showSpinner ? 1 : 0,
                duration: const Duration(milliseconds: 250),
                child: const SizedBox(
                  width: 24,
                  height: 24,
                  child: CircularProgressIndicator(
                    strokeWidth: 2.5,
                    color: Colors.white70,
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

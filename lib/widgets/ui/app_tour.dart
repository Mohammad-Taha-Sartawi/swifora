import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../models/user_model.dart';
import '../../services/localization_service.dart';
import '../../services/theme_service.dart';
import '../../services/user_service.dart';

/// One step of the app's tour: the button with [target] as its key is lit
/// and the rest of the screen dimmed, with [title] and [body] beside it.
/// A step whose button is not on the screen (no shop yet, say) is left out.
class AppTourStep {
  const AppTourStep({
    required this.target,
    required this.titleAr,
    required this.titleEn,
    required this.bodyAr,
    required this.bodyEn,
  });

  final Key target;
  final String titleAr;
  final String titleEn;
  final String bodyAr;
  final String bodyEn;

  String title(bool arabic) => arabic ? titleAr : titleEn;
  String body(bool arabic) => arabic ? bodyAr : bodyEn;
}

/// The tour of the home screen's buttons (the owner, 2026-12-17, layout
/// «أ»): shown once to every account, new or old, after it signs in; kept as
/// seen on the account (the server's appTourSeenAt) and on this phone, so a
/// failed save does not show it again here. «دليل الاستخدام» in the account
/// menu replays it.
abstract final class AppTour {
  static String _seenKey(String userId) => 'app_tour_seen_$userId';

  /// Whether a tour is on the screen now (one at a time).
  static bool _showing = false;

  /// Tests: no waiting before the tour starts.
  @visibleForTesting
  static Duration startDelay = const Duration(milliseconds: 1500);

  /// Tests: the save on the account.
  @visibleForTesting
  static Future<void> Function(String token)? debugSaveSeen;

  /// Shows the tour on [context]'s screen once the screen has settled, if
  /// this account has not seen it yet. Waits while a window (a message from
  /// the team, say) is on top of the screen.
  static Future<void> startIfNew(
    BuildContext context, {
    required UserModel user,
    required String token,
    required List<AppTourStep> steps,
  }) async {
    if (user.appTourSeen || user.id.isEmpty) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool(_seenKey(user.id)) == true) return;
    } catch (_) {
      // No local store: the account's answer stands.
    }
    await Future<void>.delayed(startDelay);
    // Up to a minute for windows on top to close.
    for (var i = 0; i < 60; i++) {
      if (!context.mounted) return;
      if (ModalRoute.of(context)?.isCurrent ?? true) break;
      await Future<void>.delayed(const Duration(seconds: 1));
    }
    if (!context.mounted || !(ModalRoute.of(context)?.isCurrent ?? true)) {
      return;
    }
    await show(context, steps: steps);
    await markSeen(user.id, token);
  }

  /// Remembers the tour as seen, here and on the account.
  static Future<void> markSeen(String userId, String token) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_seenKey(userId), true);
    } catch (_) {}
    try {
      final save = debugSaveSeen;
      if (save != null) {
        await save(token);
      } else {
        await UserService().setAppTourSeen(token);
      }
    } catch (_) {
      // Kept on this phone; the account is told next time it is replayed.
    }
  }

  /// Shows the tour now (also from «دليل الاستخدام»). Completes when it is
  /// finished or skipped.
  static Future<void> show(
    BuildContext context, {
    required List<AppTourStep> steps,
  }) async {
    if (_showing || !context.mounted) return;
    _showing = true;
    try {
      await showGeneralDialog<void>(
        context: context,
        barrierDismissible: false,
        barrierColor: Colors.transparent,
        barrierLabel: AppLocalization.get(context, 'app_tour_title'),
        transitionDuration: const Duration(milliseconds: 180),
        pageBuilder: (_, _, _) =>
            _AppTourOverlay(screenContext: context, steps: steps),
        transitionBuilder: (_, animation, _, child) =>
            FadeTransition(opacity: animation, child: child),
      );
    } finally {
      _showing = false;
    }
  }

  /// The element with [key] under [root], or null.
  static Element? _find(BuildContext root, Key key) {
    Element? found;
    void visit(Element element) {
      if (found != null) return;
      if (element.widget.key == key) {
        found = element;
        return;
      }
      element.visitChildren(visit);
    }

    (root as Element).visitChildren(visit);
    return found;
  }
}

class _AppTourOverlay extends StatefulWidget {
  const _AppTourOverlay({required this.screenContext, required this.steps});

  final BuildContext screenContext;
  final List<AppTourStep> steps;

  @override
  State<_AppTourOverlay> createState() => _AppTourOverlayState();
}

class _AppTourOverlayState extends State<_AppTourOverlay> {
  /// The steps whose buttons are on the screen.
  late final List<AppTourStep> _steps;
  int _index = 0;
  Rect? _hole;

  @override
  void initState() {
    super.initState();
    _steps = widget.steps
        .where((s) => AppTour._find(widget.screenContext, s.target) != null)
        .toList();
    WidgetsBinding.instance.addPostFrameCallback((_) => _goTo(0));
  }

  Future<void> _goTo(int index) async {
    if (!mounted) return;
    if (_steps.isEmpty || index >= _steps.length) {
      Navigator.of(context).pop();
      return;
    }
    final element = AppTour._find(widget.screenContext, _steps[index].target);
    if (element == null) {
      // Gone since the tour began: the next one.
      _steps.removeAt(index);
      return _goTo(index);
    }
    try {
      await Scrollable.ensureVisible(
        element,
        alignment: 0.4,
        duration: const Duration(milliseconds: 250),
      );
    } catch (_) {}
    if (!mounted) return;
    final box = element.renderObject;
    if (box is! RenderBox || !box.attached || !box.hasSize) {
      _steps.removeAt(index);
      return _goTo(index);
    }
    final topLeft = box.localToGlobal(Offset.zero);
    setState(() {
      _index = index;
      _hole = (topLeft & box.size).inflate(6);
    });
  }

  void _close() => Navigator.of(context).pop();

  @override
  Widget build(BuildContext context) {
    final hole = _hole;
    final arabic = AppLocalization.isArabic(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final size = MediaQuery.sizeOf(context);
    final padding = MediaQuery.paddingOf(context);

    return PopScope(
      // The phone's back button skips the tour.
      canPop: true,
      child: Material(
        type: MaterialType.transparency,
        child: Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(
                // Taps on the dimmed screen do nothing: «التالي» or «تخطي».
                onTap: () {},
                child: CustomPaint(
                  painter: _DimPainter(
                    hole: hole,
                    dim: Colors.black.withValues(alpha: 0.72),
                    ring: scheme.primary,
                  ),
                ),
              ),
            ),
            if (hole != null && _steps.isNotEmpty)
              _bubble(context, hole, size, padding, arabic, theme),
          ],
        ),
      ),
    );
  }

  Widget _bubble(
    BuildContext context,
    Rect hole,
    Size size,
    EdgeInsets padding,
    bool arabic,
    ThemeData theme,
  ) {
    final step = _steps[_index];
    final last = _index == _steps.length - 1;
    final scheme = theme.colorScheme;
    // Under the button when there is room, above it otherwise.
    final below =
        size.height - hole.bottom - padding.bottom > 230 ||
        hole.top - padding.top < size.height - hole.bottom - padding.bottom;
    const margin = AppSpacing.lg;
    final width = math.min(size.width - margin * 2, 420.0);
    final left = (size.width - width) / 2;
    final count = AppLocalization.get(
      context,
      'app_tour_count',
    ).replaceAll('%n', '${_index + 1}').replaceAll('%t', '${_steps.length}');

    final card = Container(
      key: const Key('appTourBubble'),
      width: width,
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(color: scheme.primary, width: 2),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  step.title(arabic),
                  key: const Key('appTourTitle'),
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                    color: scheme.primary,
                  ),
                ),
              ),
              Text(count, style: theme.textTheme.labelMedium),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(step.body(arabic), style: theme.textTheme.bodyLarge),
          const SizedBox(height: AppSpacing.md),
          Row(
            children: [
              if (!last)
                TextButton(
                  key: const Key('appTourSkip'),
                  onPressed: _close,
                  child: Text(AppLocalization.get(context, 'app_tour_skip')),
                ),
              const Spacer(),
              if (_index > 0)
                TextButton(
                  key: const Key('appTourBack'),
                  onPressed: () => _goTo(_index - 1),
                  child: Text(AppLocalization.get(context, 'app_tour_back')),
                ),
              const SizedBox(width: AppSpacing.xs),
              FilledButton(
                key: const Key('appTourNext'),
                onPressed: last ? _close : () => _goTo(_index + 1),
                child: Text(
                  AppLocalization.get(
                    context,
                    last ? 'app_tour_done' : 'app_tour_next',
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );

    return Positioned(
      left: left,
      top: below ? hole.bottom + AppSpacing.md : null,
      bottom: below ? null : size.height - hole.top + AppSpacing.md,
      child: Semantics(liveRegion: true, child: card),
    );
  }
}

/// The dimmed screen with a lit, ringed hole around the button.
class _DimPainter extends CustomPainter {
  _DimPainter({required this.hole, required this.dim, required this.ring});

  final Rect? hole;
  final Color dim;
  final Color ring;

  @override
  void paint(Canvas canvas, Size size) {
    final h = hole;
    if (h == null) {
      canvas.drawRect(Offset.zero & size, Paint()..color = dim);
      return;
    }
    final lit = RRect.fromRectAndRadius(h, const Radius.circular(AppRadius.md));
    // The screen with the button's shape cut out by even-odd filling: drawn
    // the same on every phone and on the web. Path.combine was not: on some
    // the cut was lost and the button stayed dimmed (the owner, 2026-12-18),
    // on the web the dimming was lost.
    final path = Path()
      ..fillType = PathFillType.evenOdd
      ..addRect(Offset.zero & size)
      ..addRRect(lit);
    canvas.drawPath(path, Paint()..color = dim);
    canvas.drawRRect(
      lit,
      Paint()
        ..color = ring
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3,
    );
  }

  @override
  bool shouldRepaint(_DimPainter old) =>
      old.hole != hole || old.dim != dim || old.ring != ring;
}

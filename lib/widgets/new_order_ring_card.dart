import 'dart:async';

import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/new_order_sound.dart';
import '../services/theme_service.dart';
import 'ui/app_tone.dart';

/// The gold card while a new order rings (the owner, 2026-12-18): «طلب جديد
/// قريب منك» (or the store's «طلب جديد لمتجرك»), the seconds to the next ring
/// (every 15 seconds until it is opened, 2026-12-24), «افتح الطلب» and
/// «سكّت». Nothing while it does not ring.
class NewOrderRingCard extends StatefulWidget {
  /// The title's localization key.
  final String titleKey;
  final VoidCallback onOpen;

  /// Whose new orders ring: 'order' (a driver's) or 'store_order'; «سكّت»
  /// tells the server they were seen (NewOrderSound.seen).
  final String ringKind;

  const NewOrderRingCard({
    super.key,
    required this.titleKey,
    required this.onOpen,
    this.ringKind = 'order',
  });

  @override
  State<NewOrderRingCard> createState() => _NewOrderRingCardState();
}

class _NewOrderRingCardState extends State<NewOrderRingCard> {
  Timer? _tick;

  /// The seconds to the next ring.
  int _left = 0;
  DateTime? _since;

  @override
  void initState() {
    super.initState();
    NewOrderSound.ringingSince.addListener(_changed);
    _changed();
  }

  @override
  void dispose() {
    NewOrderSound.ringingSince.removeListener(_changed);
    _tick?.cancel();
    super.dispose();
  }

  void _changed() {
    final since = NewOrderSound.ringingSince.value;
    final ringing = since != null;
    final every = NewOrderSound.repeatEvery.inSeconds;
    if (ringing && since != _since) _left = every;
    _since = since;
    if (ringing && _tick == null) {
      // 15, 14 ... 1, then 15 again as it rings.
      _tick = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() => _left = _left > 1 ? _left - 1 : every);
      });
    } else if (!ringing) {
      _tick?.cancel();
      _tick = null;
    }
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    if (NewOrderSound.ringingSince.value == null) {
      return const SizedBox.shrink();
    }
    final theme = Theme.of(context);
    final gold = appToneStyle(context, AppTone.accent);
    String t(String key) => AppLocalization.get(context, key);
    final left = _left;
    return Semantics(
      liveRegion: true,
      child: Container(
        key: const Key('newOrderRingCard'),
        padding: const EdgeInsetsDirectional.all(AppSpacing.md),
        decoration: BoxDecoration(
          color: gold.background,
          border: Border.all(color: gold.solid, width: 2),
          borderRadius: BorderRadius.circular(AppRadius.lg),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(
                  Icons.notifications_active_rounded,
                  color: gold.foreground,
                  size: 28,
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    t(widget.titleKey),
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: gold.foreground,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                Container(
                  key: const Key('newOrderRingLeft'),
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.sm,
                    vertical: AppSpacing.xxs,
                  ),
                  decoration: ShapeDecoration(
                    color: gold.solid,
                    shape: const StadiumBorder(),
                  ),
                  child: Text(
                    t('seconds_short').replaceAll('{n}', '$left'),
                    style: theme.textTheme.labelLarge?.copyWith(
                      color: Colors.black,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            Row(
              children: [
                Expanded(
                  flex: 3,
                  child: SizedBox(
                    height: 48,
                    child: ElevatedButton.icon(
                      key: const Key('newOrderRingOpen'),
                      onPressed: () {
                        NewOrderSound.stopRepeating();
                        widget.onOpen();
                      },
                      icon: const Icon(Icons.open_in_new_rounded),
                      label: Text(t('new_order_ring_open')),
                    ),
                  ),
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  flex: 2,
                  child: SizedBox(
                    height: 48,
                    child: OutlinedButton.icon(
                      key: const Key('newOrderRingSilence'),
                      onPressed: () => NewOrderSound.seen(widget.ringKind),
                      icon: const Icon(Icons.volume_off_rounded),
                      label: Text(t('new_order_ring_silence')),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

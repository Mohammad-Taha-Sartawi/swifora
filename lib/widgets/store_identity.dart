import 'package:flutter/material.dart';

import 'ui/copyable_id.dart';
import 'ui/verified_badge.dart';

/// A store's name with the blue badge when the team verified it, as
/// customers' and drivers' names have it.
class StoreNameWithBadge extends StatelessWidget {
  const StoreNameWithBadge({
    super.key,
    required this.name,
    required this.verified,
    this.style,
    this.center = false,
    this.maxLines = 1,
  });

  final String name;
  final bool verified;
  final TextStyle? style;
  final bool center;
  final int maxLines;

  @override
  Widget build(BuildContext context) {
    final line = NameWithBadge(
      name: name,
      verified: verified,
      style: style,
      maxLines: maxLines,
      textAlign: center ? TextAlign.center : null,
    );
    return center ? Center(child: line) : line;
  }
}

/// "ID 1234567890" under a store's name; a tap copies it.
class StoreIdText extends StatelessWidget {
  const StoreIdText({super.key, required this.publicId, this.center = false});

  final String publicId;
  final bool center;

  @override
  Widget build(BuildContext context) {
    if (publicId.isEmpty) return const SizedBox.shrink();
    final text = CopyableId(
      id: publicId,
      child: Text(
        'ID $publicId',
        key: const Key('storePublicId'),
        textDirection: TextDirection.ltr,
        style: Theme.of(context).textTheme.bodySmall?.copyWith(
          color: Theme.of(context).colorScheme.onSurfaceVariant,
        ),
      ),
    );
    return center ? Center(child: text) : text;
  }
}

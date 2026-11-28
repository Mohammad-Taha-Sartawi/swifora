import 'package:flutter/material.dart';

import '../../services/localization_service.dart';
import '../../services/theme_service.dart';

/// The blue "verified account" badge an admin grants to a customer or a
/// driver. It sits right after the person's name (and after the ID in the
/// person's own profile). Screen readers hear "Verified account".
class VerifiedBadge extends StatelessWidget {
  const VerifiedBadge({super.key, this.size = 16});

  final double size;

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final label = AppLocalization.get(context, 'verified_account');
    return Tooltip(
      message: label,
      child: Semantics(
        label: label,
        excludeSemantics: true,
        child: Icon(
          Icons.verified_rounded,
          key: const Key('verifiedBadge'),
          size: size,
          color: dark ? AppColors.darkVerified : AppColors.verified,
        ),
      ),
    );
  }
}

/// A person's name followed by the [VerifiedBadge] when [verified]. The name
/// keeps its own style and ellipsis; the badge never gets pushed out.
class NameWithBadge extends StatelessWidget {
  const NameWithBadge({
    super.key,
    required this.name,
    required this.verified,
    this.style,
    this.maxLines = 1,
    this.badgeSize,
    this.textAlign,
  });

  final String name;
  final bool verified;
  final TextStyle? style;
  final int maxLines;
  final double? badgeSize;
  final TextAlign? textAlign;

  @override
  Widget build(BuildContext context) {
    final text = Text(
      name,
      style: style,
      maxLines: maxLines,
      overflow: TextOverflow.ellipsis,
      textAlign: textAlign,
    );
    if (!verified) return text;
    final fontSize =
        style?.fontSize ?? DefaultTextStyle.of(context).style.fontSize ?? 14;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Flexible(child: text),
        const SizedBox(width: 4),
        VerifiedBadge(size: badgeSize ?? fontSize + 2),
      ],
    );
  }
}

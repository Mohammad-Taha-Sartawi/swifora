import 'package:flutter/material.dart';

import '../services/localization_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import 'brand/swifora_brand.dart';
import 'favorite_stores_row.dart';
import 'ui/app_tone.dart';
import 'ui/copy_code_button.dart';

/// The parts of the customer's home (the look the owner approved
/// 2026-12-23): the order under way first, two big choices, the ad, a short
/// list, and one big button at the bottom that follows the order.

/// The order under way, coloured by its state; a tap opens it.
class CustomerOrderCard extends StatelessWidget {
  final Key tapKey;
  final AppTone tone;
  final String title;
  final String body;

  /// A big number before the title (the drivers' prices).
  final int? count;
  final VoidCallback onTap;

  /// Under the words: the delivery code, the report button.
  final List<Widget> children;

  const CustomerOrderCard({
    super.key,
    required this.tapKey,
    required this.tone,
    required this.title,
    required this.onTap,
    this.body = '',
    this.count,
    this.children = const [],
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final style = appToneStyle(context, tone);
    final words = Semantics(
      button: true,
      label: [if (count != null) '$count', title, body].join(' '),
      excludeSemantics: true,
      onTap: onTap,
      child: Row(
        children: [
          if (count != null) ...[
            Text(
              '$count',
              style: theme.textTheme.displayMedium?.copyWith(
                color: style.solid,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(width: AppSpacing.lg),
          ],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: theme.textTheme.titleLarge?.copyWith(
                    color: style.foreground,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (body.isNotEmpty)
                  Text(
                    body,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodyLarge?.copyWith(
                      color: style.foreground,
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
    return SwiforaCard(
      key: tapKey,
      onTap: onTap,
      color: style.background,
      borderColor: style.border,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [words, ...children],
      ),
    );
  }
}

/// The delivery code, ready to read out or copy.
class CustomerCodeStrip extends StatelessWidget {
  final String code;

  const CustomerCodeStrip({super.key, required this.code});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Container(
      key: const Key('homeDeliveryCode'),
      margin: const EdgeInsets.only(top: AppSpacing.md),
      padding: const EdgeInsetsDirectional.only(
        start: AppSpacing.lg,
        end: AppSpacing.xs,
        top: AppSpacing.xs,
        bottom: AppSpacing.xs,
      ),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  AppLocalization.get(context, 'delivery_code_title'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
                Text(
                  AppLocalization.get(context, 'customer_code_when'),
                  style: theme.textTheme.bodySmall,
                ),
              ],
            ),
          ),
          const SizedBox(width: AppSpacing.sm),
          Text(
            code,
            textDirection: TextDirection.ltr,
            style: theme.textTheme.headlineSmall?.copyWith(
              fontWeight: FontWeight.w800,
              letterSpacing: 4,
            ),
          ),
          CopyCodeButton(code: code, color: scheme.primary),
        ],
      ),
    );
  }
}

/// «اطلب سائق» or «تسوّق»: tall with a line under it while there is no order
/// under way, one short row beside each other once there is.
class CustomerChoiceTile extends StatelessWidget {
  final Key tapKey;
  final IconData icon;
  final String title;
  final Widget? subtitle;
  final String semanticLabel;
  final bool primary;
  final bool tall;
  final VoidCallback onTap;

  const CustomerChoiceTile({
    super.key,
    required this.tapKey,
    required this.icon,
    required this.title,
    required this.semanticLabel,
    required this.onTap,
    this.subtitle,
    this.primary = false,
    this.tall = true,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final foreground = primary ? scheme.onPrimary : scheme.onPrimaryContainer;
    final name = FittedBox(
      fit: BoxFit.scaleDown,
      alignment: AlignmentDirectional.centerStart,
      child: Text(
        title,
        maxLines: 1,
        style: theme.textTheme.titleLarge?.copyWith(
          color: foreground,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
    final picture = Icon(
      icon,
      size: tall ? 36 : 28,
      color: primary ? foreground : scheme.primary,
    );
    return Semantics(
      button: true,
      label: semanticLabel,
      excludeSemantics: true,
      onTap: onTap,
      child: Material(
        color: primary ? scheme.primary : scheme.primaryContainer,
        borderRadius: BorderRadius.circular(AppRadius.xl),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: tapKey,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: tall ? 156 : 72),
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: tall
                  ? Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        picture,
                        const SizedBox(height: AppSpacing.md),
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            name,
                            if (subtitle != null)
                              DefaultTextStyle.merge(
                                style: theme.textTheme.bodyMedium?.copyWith(
                                  color: foreground,
                                ),
                                child: subtitle!,
                              ),
                          ],
                        ),
                      ],
                    )
                  : Row(
                      children: [
                        picture,
                        const SizedBox(width: AppSpacing.sm),
                        Expanded(child: name),
                      ],
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// One line of the short list under the ad.
class CustomerListLine extends StatelessWidget {
  final Key tapKey;
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  const CustomerListLine({
    super.key,
    required this.tapKey,
    required this.icon,
    required this.title,
    required this.onTap,
    this.subtitle = '',
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Semantics(
      button: true,
      label: subtitle.isEmpty ? title : '$title. $subtitle',
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        key: tapKey,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: AppSpacing.lg,
              vertical: AppSpacing.sm,
            ),
            child: Row(
              children: [
                Icon(icon, color: scheme.primary),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      if (subtitle.isNotEmpty)
                        Text(
                          subtitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodySmall,
                        ),
                    ],
                  ),
                ),
                Icon(Icons.chevron_right, color: scheme.onSurfaceVariant),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The short list: its lines in one quiet card.
class CustomerList extends StatelessWidget {
  final List<Widget> lines;

  const CustomerList({super.key, required this.lines});

  @override
  Widget build(BuildContext context) => SwiforaCard(
    padding: EdgeInsets.zero,
    child: Column(
      children: [
        for (final (index, line) in lines.indexed) ...[
          if (index > 0) const Divider(height: 1),
          line,
        ],
      ],
    ),
  );
}

/// The favourite stores, from their line on the home; the one picked.
Future<ShopStore?> pickFavoriteStore(
  BuildContext context,
  List<ShopStore> stores,
) => showModalBottomSheet<ShopStore>(
  context: context,
  showDragHandle: true,
  builder: (sheetContext) => SafeArea(
    child: Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        0,
        AppSpacing.lg,
        AppSpacing.lg,
      ),
      child: FavoriteStoresRow(
        stores: stores,
        onOpen: (store) => Navigator.pop(sheetContext, store),
      ),
    ),
  ),
);

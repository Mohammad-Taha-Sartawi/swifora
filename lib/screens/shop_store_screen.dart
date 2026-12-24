import 'dart:async';
import 'package:flutter/material.dart';

import '../services/socket_service.dart';
import '../services/list_screen_navigation.dart';
import '../services/localization_service.dart';
import '../services/report_service.dart';
import '../services/insurance_service.dart';
import '../services/jwt_token.dart';
import '../services/location_catalog.dart';
import '../services/money.dart';
import '../services/store_cart.dart';
import '../services/store_cart_storage.dart';
import '../services/store_catalog_service.dart';
import '../services/store_option_examples.dart';
import '../services/store_order_service.dart';
import '../services/store_service.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/store_deal_parts.dart';
import '../widgets/store_hours_view.dart';
import '../widgets/store_identity.dart';
import '../widgets/store_menu_parts.dart';
import '../widgets/store_prep_time.dart';
import '../widgets/store_report.dart';
import '../widgets/store_section_visual.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/copyable_id.dart';
import '../widgets/ui/directions_button.dart';
import '../widgets/ui/sized_picture.dart';
import 'order_chat_screen.dart';
import 'store_order_form_screen.dart';
import 'store_order_screen.dart';
import '../services/app_features.dart';
import '../widgets/ui/feature_on.dart';

/// A store in a circle: its section's icon, in the section's colour, as on
/// the تسوّق page. A store has no picture (the owner, 2026-12-08); without
/// a known section it is the plain store icon.
class ShopStoreLogo extends StatelessWidget {
  final String sectionName;
  final double radius;

  /// The store's own picture (its profile photo, approved by the team);
  /// empty, or failing to load: its section's icon.
  final String url;

  const ShopStoreLogo({
    super.key,
    this.sectionName = '',
    this.radius = 28,
    this.url = '',
  });

  @override
  Widget build(BuildContext context) {
    if (url.isNotEmpty) {
      return ClipOval(
        child: Image(
          image: sizedPicture(
            context,
            NetworkImage(url),
            width: radius * 2,
            height: radius * 2,
          ),
          key: const Key('shopStoreLogoPicture'),
          width: radius * 2,
          height: radius * 2,
          fit: BoxFit.cover,
          errorBuilder: (_, _, _) =>
              ShopStoreLogo(sectionName: sectionName, radius: radius),
        ),
      );
    }
    final visual = StoreSectionVisual.forName(sectionName);
    final tone = appToneStyle(context, visual.tone);
    return Container(
      width: radius * 2,
      height: radius * 2,
      decoration: BoxDecoration(
        color: tone.background,
        shape: BoxShape.circle,
        border: Border.all(color: tone.border),
      ),
      child: Icon(visual.icon, size: radius, color: tone.foreground),
    );
  }
}

/// A store's cover across the width at [storeCoverAspectRatio] (a soft
/// band in its section's color without one) and its profile photo in a
/// ring over the cover's lower edge, like a Facebook page (the owner,
/// 2026-12-16). On the customer's page of the store and on the store's own
/// home. [ringColor]: what is behind it (the page, or the card).
class StoreProfileBanner extends StatelessWidget {
  final String sectionName;
  final String coverUrl;
  final String logoUrl;
  final Color? ringColor;
  final double logoRadius;

  const StoreProfileBanner({
    super.key,
    required this.sectionName,
    this.coverUrl = '',
    this.logoUrl = '',
    this.ringColor,
    this.logoRadius = 44,
  });

  static const double ring = 4;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final visual = StoreSectionVisual.forName(sectionName);
    final tone = appToneStyle(context, visual.tone);
    final band = Container(
      color: tone.background,
      alignment: Alignment.center,
      child: Icon(visual.icon, size: 40, color: tone.border),
    );
    final overlap = logoRadius + ring;

    return LayoutBuilder(
      builder: (context, constraints) {
        final coverHeight = constraints.maxWidth / storeCoverAspectRatio;
        return SizedBox(
          height: coverHeight + overlap,
          child: Stack(
            children: [
              PositionedDirectional(
                top: 0,
                start: 0,
                end: 0,
                height: coverHeight,
                child: ClipRRect(
                  key: const Key('shopStoreCover'),
                  borderRadius: BorderRadius.circular(AppRadius.xl),
                  child: coverUrl.isEmpty
                      ? band
                      : Image(
                          image: sizedPicture(
                            context,
                            NetworkImage(coverUrl),
                            width: constraints.maxWidth,
                            height: coverHeight,
                          ),
                          key: const Key('shopStoreCoverPicture'),
                          fit: BoxFit.cover,
                          errorBuilder: (_, _, _) => band,
                        ),
                ),
              ),
              PositionedDirectional(
                bottom: 0,
                start: AppSpacing.md,
                child: Container(
                  key: const Key('shopStoreProfilePhoto'),
                  padding: const EdgeInsets.all(ring),
                  decoration: BoxDecoration(
                    color: ringColor ?? theme.scaffoldBackgroundColor,
                    shape: BoxShape.circle,
                  ),
                  child: ShopStoreLogo(
                    sectionName: sectionName,
                    radius: logoRadius,
                    url: logoUrl,
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

/// A store's profile like a Facebook page, «٣ب» (the owner, 2026-12-16):
/// the cover across the width, and over its lower edge one card: the
/// profile photo at its start, rising above it, beside the name, a line
/// under it and the ID; then [rows] ([StoreInfoRow]s). On the customer's
/// page of the store and on the store's own home (the owner, 2026-12-17).
class StoreProfileCard extends StatelessWidget {
  final String sectionName;
  final String coverUrl;
  final String logoUrl;
  final String name;
  final bool verified;

  /// Under the name: the section, or the section and the place.
  final String details;
  final String publicId;

  /// Under the ID: a note for its owner, or the description.
  final Widget? note;
  final List<Widget> rows;

  /// Over the cover's top corner (the owner's «تغيير الصور»).
  final Widget? coverBadge;
  final VoidCallback? onCoverTap;
  final String? coverTapLabel;
  final Key? cardKey;
  final Key? nameKey;

  const StoreProfileCard({
    super.key,
    required this.sectionName,
    required this.name,
    this.coverUrl = '',
    this.logoUrl = '',
    this.verified = false,
    this.details = '',
    this.publicId = '',
    this.note,
    this.rows = const [],
    this.coverBadge,
    this.onCoverTap,
    this.coverTapLabel,
    this.cardKey,
    this.nameKey,
  });

  static const double logoRadius = 42;
  static const double ring = 4;

  /// How far the card rises over the cover, and the photo over the card.
  static const double lift = 40;
  static const double rise = 44;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final visual = StoreSectionVisual.forName(sectionName);
    final tone = appToneStyle(context, visual.tone);
    final band = Container(
      color: tone.background,
      alignment: Alignment.center,
      child: Icon(visual.icon, size: 40, color: tone.border),
    );
    const photoSize = (logoRadius + ring) * 2;
    final cardColor = scheme.surfaceContainerLow;
    final divider = Divider(height: 1, color: scheme.outlineVariant);

    Widget cover = ClipRRect(
      key: const Key('shopStoreCover'),
      borderRadius: BorderRadius.circular(AppRadius.xl),
      child: coverUrl.isEmpty
          ? band
          : Stack(
              fit: StackFit.expand,
              children: [
                LayoutBuilder(
                  builder: (context, box) => Image(
                    image: sizedPicture(
                      context,
                      NetworkImage(coverUrl),
                      width: box.maxWidth,
                      height: box.maxHeight,
                    ),
                    key: const Key('shopStoreCoverPicture'),
                    fit: BoxFit.cover,
                    gaplessPlayback: true,
                    errorBuilder: (_, _, _) => band,
                  ),
                ),
                // A soft shade at the bottom, under the card.
                const DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.bottomCenter,
                      end: Alignment.center,
                      colors: [Color(0x59000000), Color(0x00000000)],
                    ),
                  ),
                ),
              ],
            ),
    );
    if (onCoverTap != null) {
      cover = Semantics(
        button: true,
        label: coverTapLabel,
        child: GestureDetector(
          key: const Key('storeProfileCoverTap'),
          onTap: onCoverTap,
          child: cover,
        ),
      );
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final coverHeight = constraints.maxWidth / storeCoverAspectRatio;
        final cardTop = coverHeight - lift;
        return Stack(
          fit: StackFit.passthrough,
          children: [
            PositionedDirectional(
              top: 0,
              start: 0,
              end: 0,
              height: coverHeight,
              child: cover,
            ),
            if (coverBadge != null)
              PositionedDirectional(
                top: AppSpacing.sm,
                end: AppSpacing.sm,
                child: coverBadge!,
              ),
            Padding(
              padding: EdgeInsetsDirectional.only(
                top: cardTop,
                start: AppSpacing.sm,
                end: AppSpacing.sm,
              ),
              child: SwiforaCard(
                key: cardKey,
                color: cardColor,
                padding: EdgeInsets.zero,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsetsDirectional.fromSTEB(
                        AppSpacing.md,
                        AppSpacing.sm,
                        AppSpacing.md,
                        AppSpacing.md,
                      ),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(
                          minHeight: photoSize - rise - AppSpacing.sm,
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const SizedBox(width: photoSize),
                            const SizedBox(width: AppSpacing.sm),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  StoreNameWithBadge(
                                    key: nameKey,
                                    name: name,
                                    verified: verified,
                                    maxLines: 2,
                                    style: theme.textTheme.titleLarge?.copyWith(
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                  if (details.isNotEmpty)
                                    Text(
                                      details,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: theme.textTheme.bodyMedium
                                          ?.copyWith(
                                            color: scheme.onSurfaceVariant,
                                          ),
                                    ),
                                  if (publicId.isNotEmpty) ...[
                                    const SizedBox(height: AppSpacing.xs),
                                    // Smaller on a narrow phone, never cut.
                                    FittedBox(
                                      fit: BoxFit.scaleDown,
                                      alignment:
                                          AlignmentDirectional.centerStart,
                                      child: _StoreIdPill(publicId: publicId),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    if (note != null)
                      Padding(
                        padding: const EdgeInsetsDirectional.fromSTEB(
                          AppSpacing.md,
                          0,
                          AppSpacing.md,
                          AppSpacing.md,
                        ),
                        child: note!,
                      ),
                    for (final row in rows) ...[divider, row],
                  ],
                ),
              ),
            ),
            PositionedDirectional(
              top: cardTop - rise,
              start: AppSpacing.sm + AppSpacing.md - ring,
              child: Container(
                key: const Key('shopStoreProfilePhoto'),
                padding: const EdgeInsets.all(ring),
                decoration: BoxDecoration(
                  color: cardColor,
                  shape: BoxShape.circle,
                  boxShadow: const [
                    BoxShadow(
                      color: Color(0x2E000000),
                      blurRadius: 14,
                      offset: Offset(0, 4),
                    ),
                  ],
                ),
                child: ShopStoreLogo(
                  sectionName: sectionName,
                  radius: logoRadius,
                  url: logoUrl,
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}

/// The top of a store's page for the customer: [StoreProfileCard] with
/// three rows: open or closed and today's hours (a tap shows the week), the
/// place (a tap opens the map) and the rating.
class ShopStoreHeader extends StatelessWidget {
  final ShopStore store;

  /// Opens the store's place in a maps app; null without a location.
  final VoidCallback? onOpenMap;

  /// ♡ over the cover's top corner (the owner, 2026-12-18): adds the store
  /// to «متاجري المفضلة» or takes it out; null hides it, unless
  /// [favoriteShown] (the store's mirror: its count, nothing to tap).
  final VoidCallback? onFavorite;
  final bool favoriteShown;

  const ShopStoreHeader({
    super.key,
    required this.store,
    this.onOpenMap,
    this.onFavorite,
    this.favoriteShown = false,
  });

  @override
  Widget build(BuildContext context) {
    return StoreProfileCard(
      cardKey: const Key('shopStoreInfoCard'),
      sectionName: store.sectionName,
      coverUrl: store.coverUrl,
      logoUrl: store.logoUrl,
      name: store.name,
      verified: store.verified,
      details: store.sectionName,
      publicId: store.publicId,
      coverBadge: onFavorite == null && !favoriteShown
          ? null
          : FeatureOn(AppFeature.favorites, child: _favoriteButton(context)),
      rows: [
        _hoursRow(context),
        _placeRow(context),
        _ratingRow(context),
        if (store.prepTypical case final range?)
          StoreInfoRow(
            key: const Key('shopStorePrepRow'),
            icon: Icons.timer_outlined,
            tone: AppTone.primary,
            title: Text(
              storePrepTypicalText(context, range),
              style: Theme.of(
                context,
              ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
            ),
            subtitle: Text(
              AppLocalization.get(context, 'store_prep_typical_hint'),
            ),
          ),
      ],
    );
  }

  /// ♡ with how many keep the store in their favourites beside it, like
  /// followers (the owner, 2026-12-20): empty until the customer adds it,
  /// then filled red.
  Widget _favoriteButton(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final on = store.favorite;
    final count = store.favoriteCount;
    final label = AppLocalization.get(
      context,
      on ? 'store_favorite_remove' : 'store_favorite_add',
    );
    return Material(
      color: scheme.surface,
      shape: StadiumBorder(side: BorderSide(color: scheme.outlineVariant)),
      clipBehavior: Clip.antiAlias,
      child: Tooltip(
        message: label,
        child: InkWell(
          key: const Key('shopStoreFavorite'),
          onTap: onFavorite,
          child: Semantics(
            button: true,
            selected: on,
            label: label,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minWidth: 48, minHeight: 44),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      on
                          ? Icons.favorite_rounded
                          : Icons.favorite_border_rounded,
                      color: on ? scheme.error : scheme.onSurfaceVariant,
                    ),
                    if (count != null) ...[
                      const SizedBox(width: 6),
                      Text(
                        storeFollowersText(
                          count,
                          AppLocalization.isArabic(context),
                        ),
                        key: const Key('shopStoreFavoriteCount'),
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w800,
                          color: on ? scheme.error : scheme.onSurface,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// Open now (a green dot) and today's hours, or closed and when it opens.
  Widget _hoursRow(BuildContext context) {
    final theme = Theme.of(context);
    final hours = store.hours;
    final today = hours == null
        ? const <StoreHoursRange>[]
        : hours.week[storeTodayIndex(DateTime.now())];
    final success = appToneStyle(context, AppTone.success).solid;
    final next = storeNextOpeningText(context, store.nextOpening);
    return StoreInfoRow(
      key: const Key('shopStoreHoursRow'),
      icon: Icons.schedule_rounded,
      tone: store.open ? AppTone.success : AppTone.neutral,
      title: Row(
        children: [
          if (store.open) ...[
            Container(
              width: 9,
              height: 9,
              decoration: BoxDecoration(
                color: success,
                shape: BoxShape.circle,
                boxShadow: [
                  BoxShadow(
                    color: success.withValues(alpha: 0.25),
                    spreadRadius: 3,
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.xs),
          ],
          Flexible(
            child: Text(
              AppLocalization.get(
                context,
                store.open ? 'shop_open_now' : 'shop_closed_now',
              ),
              style: theme.textTheme.titleSmall?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
        ],
      ),
      subtitle: store.open
          ? (today.isEmpty
                ? null
                : Text(
                    AppLocalization.get(
                      context,
                      'shop_today_hours',
                    ).replaceAll('{hours}', storeDayHoursText(context, today)),
                  ))
          : (next == null
                ? null
                : Text(next, key: const Key('shopStoreNextOpening'))),
      action: AppLocalization.get(context, 'shop_hours_link'),
      onTap: hours == null ? null : () => _showWeek(context, hours),
    );
  }

  Widget _placeRow(BuildContext context) {
    final place = shopStorePlace(context, store);
    return StoreInfoRow(
      key: const Key('shopStoreMapButton'),
      icon: Icons.place_rounded,
      tone: AppTone.primary,
      title: Text(
        place.isEmpty ? AppLocalization.get(context, 'store_place') : place,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: Theme.of(
          context,
        ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
      ),
      subtitle: place.isEmpty
          ? null
          : Text(AppLocalization.get(context, 'store_place')),
      action: AppLocalization.get(context, 'shop_map_link'),
      tapLabel: AppLocalization.get(context, 'shop_store_location'),
      onTap: onOpenMap,
    );
  }

  Widget _ratingRow(BuildContext context) {
    final rating = store.rating;
    final none = rating.count == 0;
    return StoreInfoRow(
      key: const Key('shopStoreRatingRow'),
      icon: Icons.star_rounded,
      tone: AppTone.warning,
      title: none
          ? Text(
              AppLocalization.get(context, 'store_rating_none'),
              style: Theme.of(
                context,
              ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
            )
          : StoreRatingLine(rating: rating),
      subtitle: none
          ? Text(AppLocalization.get(context, 'shop_rating_none_hint'))
          : StoreRatingStars(value: rating.average.round()),
    );
  }

  Future<void> _showWeek(BuildContext context, StoreHours hours) {
    return showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => SafeArea(
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(
            AppSpacing.lg,
            0,
            AppSpacing.lg,
            AppSpacing.lg,
          ),
          child: StoreHoursCard(key: const Key('shopStoreHours'), hours: hours),
        ),
      ),
    );
  }
}

/// One row of [StoreProfileCard]: a tinted icon, a title and a line under
/// it, and at the end what a tap does («الدوام ›», «الخريطة ›») or
/// [trailing] (the owner's open switch).
class StoreInfoRow extends StatelessWidget {
  final IconData icon;
  final AppTone tone;
  final Widget title;
  final Widget? subtitle;
  final String? action;
  final VoidCallback? onTap;

  /// What a screen reader says the tap does, when the short [action] is
  /// not enough.
  final String? tapLabel;

  /// At the end instead of [action] (a switch).
  final Widget? trailing;

  const StoreInfoRow({
    super.key,
    required this.icon,
    required this.tone,
    required this.title,
    this.subtitle,
    this.action,
    this.onTap,
    this.tapLabel,
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final tappable = onTap != null && (action != null || trailing != null);
    final row = Padding(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.sm,
      ),
      child: Row(
        children: [
          SwiforaIconTile(icon: icon, tone: tone, size: 44),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                title,
                if (subtitle != null)
                  DefaultTextStyle.merge(
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                    ),
                    child: subtitle!,
                  ),
              ],
            ),
          ),
          if (trailing != null) ...[
            const SizedBox(width: AppSpacing.xs),
            trailing!,
          ] else if (tappable) ...[
            const SizedBox(width: AppSpacing.xs),
            Text(
              action!,
              style: theme.textTheme.labelLarge?.copyWith(
                color: scheme.primary,
                fontWeight: FontWeight.w700,
              ),
            ),
            Icon(Icons.chevron_right, size: 20, color: scheme.primary),
          ],
        ],
      ),
    );
    if (!tappable) return row;
    return Semantics(
      button: true,
      hint: tapLabel,
      child: InkWell(onTap: onTap, child: row),
    );
  }
}

/// The store's ID in a soft pill; a tap copies it.
class _StoreIdPill extends StatelessWidget {
  final String publicId;

  const _StoreIdPill({required this.publicId});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    // The pill around [CopyableId], whose copy icon is its own.
    return Container(
      padding: const EdgeInsetsDirectional.symmetric(horizontal: AppSpacing.xs),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: CopyableId(
        id: publicId,
        child: Text(
          'ID $publicId',
          key: const Key('storePublicId'),
          textDirection: TextDirection.ltr,
          style: theme.textTheme.labelMedium?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
      ),
    );
  }
}

/// "مفتوح" or "مغلق", in words and with an icon, not by color alone.
class ShopOpenBadge extends StatelessWidget {
  final bool open;

  const ShopOpenBadge({super.key, required this.open});

  @override
  Widget build(BuildContext context) {
    final style = appToneStyle(
      context,
      open ? AppTone.success : AppTone.neutral,
    );
    return Container(
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: AppSpacing.sm,
        vertical: AppSpacing.xxs,
      ),
      decoration: BoxDecoration(
        color: style.background,
        border: Border.all(color: style.border),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            open ? Icons.check_circle_outline : Icons.schedule_outlined,
            size: 14,
            color: style.foreground,
          ),
          const SizedBox(width: AppSpacing.xxs),
          Text(
            AppLocalization.get(context, open ? 'shop_open' : 'shop_closed'),
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              color: style.foreground,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}

/// The governorate and area of a store, in the reader's language.
String shopStorePlace(BuildContext context, ShopStore store) {
  return [
    LocationCatalog.localize(context, store.governorate),
    LocationCatalog.localize(context, store.area),
  ].where((part) => part.trim().isNotEmpty).toSet().join(' - ');
}

/// One store as a customer opens it from تسوّق: its picture, name,
/// [value] filled stars of 5 (the rest outlined), for a rating.
class StoreRatingStars extends StatelessWidget {
  final int value;
  final double size;

  const StoreRatingStars({super.key, required this.value, this.size = 16});

  @override
  Widget build(BuildContext context) {
    final color = appToneStyle(context, AppTone.warning).foreground;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 1; i <= 5; i++)
          Icon(
            i <= value ? Icons.star_rounded : Icons.star_outline_rounded,
            size: size,
            color: color,
          ),
      ],
    );
  }
}

/// A store's rating under its name: "★ 4.5 (12 تقييم)", or that nobody
/// rated it yet. Read out as words, not stars alone.
class StoreRatingLine extends StatelessWidget {
  final StoreRatingSummary rating;

  const StoreRatingLine({super.key, required this.rating});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (rating.count == 0) {
      return Text(
        AppLocalization.get(context, 'store_rating_none'),
        style: theme.textTheme.bodySmall,
      );
    }
    final count = AppLocalization.get(
      context,
      'store_rating_count',
    ).replaceAll('{n}', '${rating.count}');
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(
          Icons.star_rounded,
          size: 16,
          color: appToneStyle(context, AppTone.warning).foreground,
        ),
        const SizedBox(width: AppSpacing.xxs),
        Flexible(
          child: Text(
            '${rating.average.toStringAsFixed(1)} ($count)',
            style: theme.textTheme.bodySmall?.copyWith(
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    );
  }
}

/// open or closed, description and place, and "اطلب من المتجر" while it is
/// open (docs/stores/requirements.md).
class ShopStoreScreen extends StatefulWidget {
  final String token;
  final ShopStore store;
  final StoreService? service;
  final StoreOrderService? orderService;

  /// The customer's number, to start the order form with.
  final String customerPhone;

  /// Opens a map outside the app; replaced in tests.
  final Future<bool> Function(Uri uri)? openMap;

  /// An official store's list, and the insurance on top of a cart; a test
  /// passes its own.
  final StoreCatalogService? catalogService;
  final InsuranceService? insuranceService;

  /// An item to open as soon as the list is read: «أضف» on «خصومات وعروض
  /// المتاجر» (2026-12-17) brings the customer here with it open.
  final String? openItemId;

  /// Sends «بلّغ عن المتجر» and «بلّغ عن هالصنف»; a test passes its own.
  final ReportService? reportService;

  /// «شوف متجرك زي الزبون» (the owner, 2026-12-22): the store's own page,
  /// read again with [mirror] ([mirrorFirst] the first read), a band that
  /// says it is only to look at, and [mirrorNote] for the store alone.
  /// Nothing orders: no cart, no ♡ of its own, no report.
  final Future<StoreMirror> Function()? mirror;
  final StoreMirror? mirrorFirst;
  final Widget? mirrorNote;

  const ShopStoreScreen({
    super.key,
    required this.token,
    required this.store,
    this.service,
    this.orderService,
    this.customerPhone = '',
    this.openMap,
    this.catalogService,
    this.insuranceService,
    this.openItemId,
    this.reportService,
    this.mirror,
    this.mirrorFirst,
    this.mirrorNote,
  });

  @override
  State<ShopStoreScreen> createState() => _ShopStoreScreenState();
}

class _ShopStoreScreenState extends State<ShopStoreScreen>
    with ListScreenNavigation {
  @override
  String get listScreenTag => 'shop:store:${widget.store.id}';

  late final StoreService _service = widget.service ?? StoreService();
  late ShopStore _store = widget.store;
  String? _gone;

  /// An official store's list (owner 2026-12-15), the section shown, and
  /// the customer's cart while they are on its page.
  late final StoreCatalogService _catalog =
      widget.catalogService ?? StoreCatalogService();
  List<StoreCatalogCategory>? _menu;
  String? _menuError;
  String? _menuCategory;
  final StoreCart _cart = StoreCart();

  /// Whose cart it is, on this phone (StoreCartStorage).
  late final String _userId = JwtToken.userId(widget.token);

  /// The cart they left here before is back; from then on every change of
  /// it is kept.
  late final Future<void> _cartReady = _restoreCart();

  /// [ShopStoreScreen.openItemId] was opened (once), after the store's
  /// details were read (open now? an order of theirs still open here?).
  bool _openedAsked = false;
  late Future<void> _firstRefresh;

  /// The store opened or closed, or its list changed: seen at once (the
  /// owner, 2026-12-17).
  final List<StreamSubscription<void>> _liveSubs = [];

  /// The store looking at its own page.
  bool get _mirror => widget.mirror != null;

  /// Its section is off: customers cannot find it now.
  late bool _mirrorUnseen = widget.mirrorFirst?.shownToCustomers == false;

  @override
  void initState() {
    super.initState();
    unawaited(_cartReady);
    final first = widget.mirrorFirst;
    if (first != null) {
      _store = first.store;
      _menu = first.menu;
      _menuCategory = first.menu.firstOrNull?.id;
      _firstRefresh = Future.value();
    } else {
      _firstRefresh = _refresh();
    }
    if (!_mirror && (widget.store.hasCatalog || widget.openItemId != null)) {
      _loadMenu();
    }
    _liveSubs.addAll([
      SocketService.instance.onStoresChanged.listen((_) {
        if (mounted && _gone == null) unawaited(_refresh());
      }),
      SocketService.instance.onStoreMenuChanged.listen((_) {
        if (mounted && _gone == null && _menu != null) unawaited(_loadMenu());
      }),
    ]);
    AppFeatures.instance.off.addListener(_featuresChanged);
  }

  /// The offers went off or came back: the prices are read again.
  void _featuresChanged() {
    if (mounted && _gone == null && _menu != null) unawaited(_loadMenu());
  }

  @override
  void dispose() {
    AppFeatures.instance.off.removeListener(_featuresChanged);
    for (final sub in _liveSubs) {
      sub.cancel();
    }
    _cart.dispose();
    super.dispose();
  }

  Future<void> _restoreCart() async {
    if (_mirror) return;
    final saved = await StoreCartStorage.load(_userId, widget.store.id);
    if (!mounted) return;
    if (saved != null) _cart.restore(saved);
    _cart.addListener(_keepCart);
    if (saved == null && !_cart.isEmpty) _keepCart();
  }

  void _keepCart() =>
      unawaited(StoreCartStorage.save(_userId, widget.store.id, _cart));

  /// The list being read now: one read at a time.
  Future<void>? _menuLoading;

  /// The list read (again): the cart takes its prices now; what the store
  /// no longer has leaves the cart, and the customer is told.
  Future<void> _loadMenu() =>
      _menuLoading ??= _readMenu().whenComplete(() => _menuLoading = null);

  Future<void> _readMenu() async {
    if (_mirror) return _refresh();
    try {
      final menu = await _catalog.menu(widget.token, widget.store.id);
      await _cartReady;
      if (!mounted) return;
      setState(() {
        _menu = menu;
        _menuError = null;
        final ids = menu.map((category) => category.id);
        if (!ids.contains(_menuCategory)) _menuCategory = ids.firstOrNull;
      });
      final changes = _cart.refresh(menu.expand((category) => category.items));
      final said = [
        if (changes.removed > 0)
          AppLocalization.get(context, 'store_cart_items_gone'),
        if (changes.repriced.isNotEmpty)
          AppLocalization.get(context, 'store_cart_prices_moved').replaceAll(
            '{names}',
            changes.repriced.join(
              AppLocalization.isArabic(context) ? '، ' : ', ',
            ),
          ),
      ];
      if (said.isNotEmpty) AppFeedback.info(context, said.join('\n'));
      _openAskedItem(menu);
    } on StoreRequestException catch (e) {
      if (mounted) setState(() => _menuError = e.message);
    }
  }

  /// The item «أضف» was tapped for on the deals page: its section shown,
  /// and its page open when it can be ordered now.
  void _openAskedItem(List<StoreCatalogCategory> menu) {
    final id = widget.openItemId;
    if (id == null || _openedAsked || !mounted) return;
    _openedAsked = true;
    for (final category in menu) {
      for (final item in category.items) {
        if (item.id != id) continue;
        setState(() => _menuCategory = category.id);
        unawaited(() async {
          await _firstRefresh;
          if (mounted &&
              _gone == null &&
              _canOrder &&
              item.status == StoreItemStatus.available) {
            await _openItem(item);
          }
        }());
        return;
      }
    }
  }

  /// Orders are taken now: open, and no order of theirs still open here.
  /// Never in the store's mirror.
  bool get _takesOrders => _store.open && _store.openOrderId == null;
  bool get _canOrder => !_mirror && _takesOrders;

  /// An item's page opens: to order it, or in the mirror to look at it.
  bool _opens(StoreCatalogItem item) =>
      (_canOrder || _mirror) && item.status == StoreItemStatus.available;

  Future<void> _openItem(StoreCatalogItem item) async {
    final entry = await showModalBottomSheet<StoreCartEntry>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => StoreItemSheet(
        item: item,
        preview: _mirror,
        onReport: _mirror ? null : () => _reportItem(item),
        // The note's example by what the store sells («اكتب نوع
        // سيارتك»).
        noteHint: storeExampleText(
          storeOptionExamplesFor(_store.sectionName).customerNote,
          AppLocalization.isArabic(context),
        ),
      ),
    );
    if (entry == null || !mounted) return;
    _cart.add(entry);
    AppFeedback.success(
      context,
      AppLocalization.get(
        context,
        'store_menu_added',
      ).replaceAll('{name}', item.name),
    );
  }

  /// «بلّغ عن المتجر» from its page (the owner, 2026-12-18).
  Future<void> _reportStore() => openReportAbout(
    context,
    token: widget.token,
    type: 'store',
    about: {'storeId': _store.id},
    label: _store.name,
    service: widget.reportService,
  );

  /// «بلّغ عن هالصنف»: about the store, with the item.
  Future<void> _reportItem(StoreCatalogItem item) => openReportAbout(
    context,
    token: widget.token,
    type: 'store',
    about: {'itemId': item.id},
    label: '${item.name} · ${_store.name}',
    service: widget.reportService,
  );

  /// «عرض السلة»: the cart, the address and the number, then it is sent.
  Future<void> _openCart() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreOrderFormScreen(
          token: widget.token,
          store: _store,
          phone: widget.customerPhone,
          service: widget.orderService,
          cart: _cart,
          refreshCart: _loadMenu,
          insuranceService: widget.insuranceService,
        ),
      ),
    );
    if (mounted) await _refresh();
  }

  /// The list may be a little old: the store may have opened or closed.
  Future<void> _refresh() async {
    final mirror = widget.mirror;
    if (mirror != null) {
      try {
        final view = await mirror();
        if (!mounted) return;
        setState(() {
          _store = view.store;
          _menu = view.menu;
          _menuError = null;
          _mirrorUnseen = !view.shownToCustomers;
          final ids = view.menu.map((category) => category.id);
          if (!ids.contains(_menuCategory)) _menuCategory = ids.firstOrNull;
        });
      } on StoreRequestException catch (e) {
        if (mounted) AppFeedback.error(context, e.message);
      }
      return;
    }
    try {
      final store = await _service.store(widget.token, widget.store.id);
      if (!mounted) return;
      final becameOfficial =
          store.hasCatalog && _menu == null && _menuLoading == null;
      setState(() => _store = store);
      if (becameOfficial) await _loadMenu();
    } on StoreRequestException catch (e) {
      if (!mounted) return;
      if (e.code == 'STORE_NOT_FOUND' || e.code == 'STORES_DISABLED') {
        setState(() => _gone = e.message);
      }
    }
  }

  /// ♡: shown at once, put back if the server refused.
  bool _favoriteSaving = false;

  Future<void> _toggleFavorite() async {
    if (_favoriteSaving) return;
    final want = !_store.favorite;
    setState(() {
      _favoriteSaving = true;
      _store = _store.withFavorite(want);
    });
    try {
      final now = await _service.setFavorite(widget.token, _store.id, want);
      if (!mounted) return;
      if (now != _store.favorite) {
        setState(() => _store = _store.withFavorite(now));
      }
      AppFeedback.success(
        context,
        AppLocalization.get(
          context,
          now ? 'store_favorite_added' : 'store_favorite_removed',
        ),
      );
    } on StoreRequestException catch (e) {
      if (!mounted) return;
      setState(() => _store = _store.withFavorite(!want));
      AppFeedback.error(context, e.message);
    } finally {
      if (mounted) setState(() => _favoriteSaving = false);
    }
  }

  Future<void> _order() async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => StoreOrderFormScreen(
          token: widget.token,
          store: _store,
          phone: widget.customerPhone,
          service: widget.orderService,
        ),
      ),
    );
    // It may have closed meanwhile.
    if (mounted) await _refresh();
  }

  /// The customer's open order from this store (with the store or the
  /// driver), or its chat; then the store page again.
  Future<void> _openOrder(String id, {bool chat = false}) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => chat
            ? OrderChatScreen(token: widget.token, orderId: id, store: true)
            : StoreOrderScreen(
                token: widget.token,
                orderId: id,
                service: widget.orderService,
              ),
      ),
    );
    if (mounted) await _refresh();
  }

  /// One open order per store: what was forgotten goes in its chat, and
  /// a new order waits until it is delivered.
  Widget _openOrderNotice(BuildContext context, String id) {
    final tone = appToneStyle(context, AppTone.info);
    String t(String key) => AppLocalization.get(context, key);
    return Container(
      key: const Key('shopStoreOpenOrder'),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: tone.background,
        border: Border.all(color: tone.border),
        borderRadius: BorderRadius.circular(AppRadius.lg),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(Icons.receipt_long_outlined, color: tone.foreground),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  t('shop_open_order_title'),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    color: tone.foreground,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          // Which way the open order goes is not said here: where the store
          // offers «استلام من المحل» the words cover both ways.
          Text(
            t(
              _store.pickup
                  ? 'shop_open_order_body_pickup'
                  : 'shop_open_order_body',
            ),
            key: const Key('shopStoreOpenOrderBody'),
          ),
          const SizedBox(height: AppSpacing.md),
          Row(
            children: [
              Expanded(
                child: ElevatedButton.icon(
                  key: const Key('shopStoreOpenOrderView'),
                  onPressed: () => _openOrder(id),
                  icon: const Icon(Icons.receipt_long_outlined, size: 18),
                  label: Text(t('shop_open_order_view')),
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: OutlinedButton.icon(
                  key: const Key('shopStoreOpenOrderChat'),
                  onPressed: () => _openOrder(id, chat: true),
                  icon: const Icon(Icons.chat_bubble_outline, size: 18),
                  label: Text(t('shop_open_order_chat')),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Future<void> _openMap() async {
    final lat = _store.lat;
    final lng = _store.lng;
    if (lat == null || lng == null) return;
    await DirectionsButton.chooseMapsApp(
      context,
      destination: '$lat,$lng',
      chooseKey: 'shop_store_map_choose',
      navigate: false,
      open: widget.openMap,
    );
  }

  @override
  Widget build(BuildContext context) {
    trackListItems(null);
    return Scaffold(
      appBar: AppBar(
        title: Text(
          _mirror
              ? AppLocalization.get(context, 'store_mirror_title')
              : _store.name,
        ),
        actions: [
          if (!_mirror)
            IconButton(
              key: const Key('shopStoreReport'),
              tooltip: AppLocalization.get(context, 'report_the_store'),
              icon: const Icon(Icons.flag_outlined),
              onPressed: _reportStore,
            ),
        ],
      ),
      body: SafeArea(
        child: _gone != null
            ? AppEmptyState(title: _gone!, icon: Icons.storefront_outlined)
            : RefreshIndicator(
                onRefresh: () async {
                  await _refresh();
                  if (_store.hasCatalog && !_mirror) await _loadMenu();
                },
                child: _body(context),
              ),
      ),
      bottomNavigationBar: ListenableBuilder(
        listenable: _cart,
        builder: (context, _) =>
            _cart.isEmpty ||
                !_canOrder ||
                _gone != null ||
                // A kept cart, and the store has no list any more.
                (!_store.hasCatalog && _menu == null)
            ? const SizedBox.shrink()
            : _cartBar(context),
      ),
    );
  }

  /// «عرض السلة»: how many pieces, and their total.
  Widget _cartBar(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(
          AppSpacing.lg,
          AppSpacing.sm,
          AppSpacing.lg,
          AppSpacing.md,
        ),
        child: SizedBox(
          height: 58,
          child: ElevatedButton(
            key: const Key('shopStoreCartBar'),
            onPressed: _openCart,
            child: Row(
              children: [
                Container(
                  constraints: const BoxConstraints(minWidth: 32),
                  padding: const EdgeInsetsDirectional.symmetric(
                    horizontal: AppSpacing.xs,
                  ),
                  decoration: BoxDecoration(
                    color: scheme.onPrimary,
                    borderRadius: BorderRadius.circular(AppRadius.pill),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    '${_cart.count}',
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: scheme.primary,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  child: Text(
                    AppLocalization.get(context, 'store_menu_view_cart'),
                  ),
                ),
                Text(moneyText(_cart.total)),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// «عروض المتجر · 3» (approved look, 2026-12-22): the store's offers in a
  /// tinted row that scrolls sideways. A tap opens the item (when it can be
  /// ordered now), else shows its section below.
  Widget _dealsStrip(
    BuildContext context,
    List<StoreCatalogCategory> menu,
    List<StoreCatalogItem> items,
  ) {
    final theme = Theme.of(context);
    final tone = appToneStyle(context, AppTone.danger);
    return Container(
      key: const Key('shopStoreDeals'),
      padding: const EdgeInsetsDirectional.symmetric(vertical: AppSpacing.md),
      decoration: BoxDecoration(
        color: tone.background.withValues(alpha: 0.4),
        borderRadius: BorderRadius.circular(AppRadius.xl),
        border: Border.all(color: tone.border.withValues(alpha: 0.6)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: AppSpacing.md,
            ),
            child: Row(
              children: [
                Icon(Icons.local_offer_outlined, color: tone.foreground),
                const SizedBox(width: AppSpacing.xs),
                Flexible(
                  child: Text(
                    AppLocalization.get(context, 'shop_store_deals'),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                const SizedBox(width: AppSpacing.xs),
                Text(
                  '· ${items.length}',
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: AppSpacing.md,
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final (i, item) in items.indexed) ...[
                  if (i > 0) const SizedBox(width: AppSpacing.sm),
                  StoreDealCard(
                    key: Key('shopStoreDeal-${item.id}'),
                    item: item,
                    onTap: () => _openDeal(menu, item),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  void _openDeal(List<StoreCatalogCategory> menu, StoreCatalogItem item) {
    if (_opens(item)) {
      unawaited(_openItem(item));
      return;
    }
    final category = menu
        .where((category) => category.items.any((entry) => entry.id == item.id))
        .firstOrNull;
    if (category != null) setState(() => _menuCategory = category.id);
  }

  /// An official store's list: its sections as chips, the items of the one
  /// shown, and the free-text order for what is not on it.
  List<Widget> _menuParts(BuildContext context) {
    final theme = Theme.of(context);
    String t(String key) => AppLocalization.get(context, key);
    final menu = _menu;
    if (menu == null) {
      return [
        if (_menuError != null)
          AppErrorState(message: _menuError!, onRetry: _loadMenu)
        else
          const Padding(
            padding: EdgeInsetsDirectional.all(AppSpacing.xl),
            child: Center(child: CircularProgressIndicator()),
          ),
      ];
    }
    final shown = menu.firstWhere(
      (category) => category.id == _menuCategory,
      orElse: () => menu.isEmpty
          ? const StoreCatalogCategory(id: '', name: '')
          : menu.first,
    );
    // «عروض المتجر» (the owner, 2026-12-22): its items on offer together,
    // biggest discount first, above its sections.
    final onOffer = [
      for (final category in menu)
        for (final item in category.items)
          if (item.deal != null) item,
    ]..sort((a, b) => b.deal!.percent.compareTo(a.deal!.percent));
    return [
      if (onOffer.isNotEmpty) ...[
        _dealsStrip(context, menu, onOffer),
        const SizedBox(height: AppSpacing.md),
      ],
      if (menu.length > 1) ...[
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              for (final category in menu) ...[
                ChoiceChip(
                  key: Key('shopMenuCategory-${category.id}'),
                  label: Text(category.name),
                  selected: category.id == shown.id,
                  onSelected: (_) =>
                      setState(() => _menuCategory = category.id),
                ),
                const SizedBox(width: AppSpacing.sm),
              ],
            ],
          ),
        ),
        const SizedBox(height: AppSpacing.md),
      ],
      // Each item is a row of the page's own list, so only the ones on the
      // screen are built and their pictures loaded.
      for (final item in shown.items)
        ListenableBuilder(
          key: ValueKey('shopMenuRow-${item.id}'),
          listenable: _cart,
          builder: (context, _) => Padding(
            padding: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
            child: StoreMenuItemTile(
              item: item,
              inCart: _cart.quantityOf(item.id),
              onTap: _opens(item) ? () => _openItem(item) : null,
              preview: _mirror,
              // A plain piece (no choices): «+» adds it at once, then
              // «− 2 +» on the list (the owner, 2026-12-18).
              plainInCart: () {
                final index = _cart.plainLineOf(item.id);
                return index < 0 ? 0 : _cart.lines[index].quantity.round();
              }(),
              onAddOne: _canOrder && item.status == StoreItemStatus.available
                  ? () => _cart.addOne(item)
                  : null,
              onRemoveOne: () => _cart.removeOne(item),
            ),
          ),
        ),
      // In the mirror too, as customers have it, but it opens nothing.
      if (_takesOrders) ...[
        const SizedBox(height: AppSpacing.sm),
        SwiforaCard(
          key: const Key('shopStoreWriteOrder'),
          onTap: _mirror ? null : _order,
          padding: const EdgeInsetsDirectional.all(AppSpacing.md),
          child: Row(
            children: [
              const SwiforaIconTile(
                icon: Icons.edit_note_outlined,
                tone: AppTone.primary,
                size: 44,
              ),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      t('store_menu_not_listed'),
                      style: theme.textTheme.bodyMedium,
                    ),
                    Text(
                      t('store_menu_write_order'),
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: theme.colorScheme.primary,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    ];
  }

  /// «هيك بيشوفك الزبون · للعرض بس», then (its section off) that customers
  /// cannot find it now, then the store's own note.
  List<Widget> _mirrorTop(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    String t(String key) => AppLocalization.get(context, key);
    final danger = appToneStyle(context, AppTone.danger);
    final note = widget.mirrorNote;
    return [
      Container(
        key: const Key('storeMirrorBand'),
        padding: const EdgeInsetsDirectional.symmetric(
          horizontal: AppSpacing.md,
          vertical: AppSpacing.sm,
        ),
        decoration: BoxDecoration(
          color: scheme.primary,
          borderRadius: BorderRadius.circular(AppRadius.lg),
        ),
        child: Row(
          children: [
            Icon(Icons.visibility_outlined, color: scheme.onPrimary),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              child: Text(
                t('store_mirror_band'),
                style: theme.textTheme.titleSmall?.copyWith(
                  color: scheme.onPrimary,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            Text(
              t('store_mirror_band_only'),
              style: theme.textTheme.bodySmall?.copyWith(
                color: scheme.onPrimary.withValues(alpha: 0.85),
              ),
            ),
          ],
        ),
      ),
      if (_mirrorUnseen) ...[
        const SizedBox(height: AppSpacing.sm),
        Container(
          key: const Key('storeMirrorUnseen'),
          padding: const EdgeInsetsDirectional.all(AppSpacing.md),
          decoration: BoxDecoration(
            color: danger.background,
            borderRadius: BorderRadius.circular(AppRadius.lg),
            border: Border.all(color: danger.border),
          ),
          child: Row(
            children: [
              Icon(Icons.visibility_off_outlined, color: danger.foreground),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: Text(
                  t('store_mirror_section_off'),
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: danger.foreground,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
      if (note != null) ...[const SizedBox(height: AppSpacing.sm), note],
      const SizedBox(height: AppSpacing.md),
    ];
  }

  Widget _body(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final store = _store;
    final hasLocation = store.lat != null && store.lng != null;

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsetsDirectional.all(AppSpacing.lg),
      children: [
        if (_mirror) ..._mirrorTop(context),
        // The store's profile, like a Facebook page (the owner chose «٣ب»,
        // 2026-12-16): its cover, and over its edge one card with its photo,
        // name, hours, place and rating.
        ShopStoreHeader(
          store: store,
          onOpenMap: hasLocation ? _openMap : null,
          onFavorite: _mirror ? null : _toggleFavorite,
          favoriteShown: _mirror,
        ),
        if (store.hasCatalog) ...[
          const SizedBox(height: AppSpacing.md),
          if (store.openOrderId != null) ...[
            _openOrderNotice(context, store.openOrderId!),
            const SizedBox(height: AppSpacing.md),
          ] else if (!store.open) ...[
            Card(
              child: ListTile(
                key: const Key('shopStoreOrderNote'),
                leading: Icon(Icons.schedule_outlined, color: scheme.primary),
                title: Text(
                  AppLocalization.get(context, 'shop_store_closed_note'),
                ),
              ),
            ),
            const SizedBox(height: AppSpacing.md),
          ],
          ..._menuParts(context),
        ],
        if (store.description.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.md),
          Text(
            store.description,
            style: theme.textTheme.bodyLarge?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
        const SizedBox(height: AppSpacing.md),
        // An official store's ordering is with its list, above.
        if (store.hasCatalog)
          const SizedBox.shrink()
        else if (store.openOrderId != null)
          _openOrderNotice(context, store.openOrderId!)
        else if (store.open) ...[
          ElevatedButton.icon(
            key: const Key('shopStoreOrderButton'),
            onPressed: _mirror ? null : _order,
            icon: const Icon(Icons.shopping_bag_outlined),
            label: Text(AppLocalization.get(context, 'shop_order_button')),
          ),
          const SizedBox(height: AppSpacing.sm),
          Text(
            AppLocalization.get(context, 'shop_order_how'),
            key: const Key('shopStoreOrderNote'),
            style: theme.textTheme.bodySmall,
          ),
        ] else
          Card(
            child: ListTile(
              key: const Key('shopStoreOrderNote'),
              leading: Icon(Icons.schedule_outlined, color: scheme.primary),
              title: Text(
                AppLocalization.get(context, 'shop_store_closed_note'),
              ),
            ),
          ),
      ],
    );
  }
}

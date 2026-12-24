import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../services/contact_links_service.dart';
import '../services/localization_service.dart';
import '../services/responsive.dart';
import '../services/theme_service.dart';
import '../widgets/brand/swifora_brand.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_tone.dart';

/// Opens an address outside the app; false when nothing can.
typedef ContactOpener = Future<bool> Function(Uri uri);

Future<bool> _openOutside(Uri uri) =>
    launchUrl(uri, mode: LaunchMode.externalApplication);

/// «تواصل معنا» (the owner, 2026-12-24): WhatsApp, the phone and Swifora's
/// pages, each opened by a tap. Only what the owner filled in is shown, at
/// once from what the app already knows, then as the server says now.
class ContactUsScreen extends StatefulWidget {
  /// Replace the server and the other apps (tests).
  final ContactLinksService? service;
  final ContactOpener open;

  const ContactUsScreen({super.key, this.service, this.open = _openOutside});

  static Future<void> show(BuildContext context) => Navigator.push(
    context,
    MaterialPageRoute<void>(builder: (_) => const ContactUsScreen()),
  );

  @override
  State<ContactUsScreen> createState() => _ContactUsScreenState();
}

class _ContactUsScreenState extends State<ContactUsScreen> {
  late final ContactLinksService _service =
      widget.service ?? ContactLinksService();
  ContactLinks _links = ContactLinks.standard;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final known = await _service.known();
    if (mounted) setState(() => _links = known);
    await _refresh();
  }

  Future<void> _refresh() async {
    final now = await _service.fetch();
    if (mounted && now != null) setState(() => _links = now);
  }

  Future<void> _open(ContactWay way, String value) async {
    final uri = way.uri(value);
    var opened = false;
    try {
      opened = uri != null && await widget.open(uri);
    } catch (_) {
      // Told below, as when no app can open it.
    }
    if (opened || !mounted) return;
    // No app for it on this phone: it is copied to use another way.
    await Clipboard.setData(ClipboardData(text: value));
    if (!mounted) return;
    AppFeedback.info(
      context,
      AppLocalization.get(context, 'contact_us_copied'),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodyMedium?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'contact_us_title')),
        centerTitle: true,
      ),
      body: SafeArea(
        top: false,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 560),
            child: RefreshIndicator(
              onRefresh: _refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: EdgeInsets.symmetric(
                  horizontal: Responsive.paddingHorizontal(context),
                  vertical: AppSpacing.lg,
                ),
                children: [
                  Text(
                    AppLocalization.get(
                      context,
                      _links.values.isEmpty
                          ? 'contact_us_empty'
                          : 'contact_us_hint',
                    ),
                    style: muted,
                  ),
                  const SizedBox(height: AppSpacing.md),
                  for (final way in ContactWay.values)
                    if (_links.values[way] case final value?)
                      Card(
                        margin: const EdgeInsets.only(bottom: AppSpacing.sm),
                        clipBehavior: Clip.antiAlias,
                        child: ListTile(
                          key: Key('contact_${way.name}'),
                          leading: SwiforaIconTile(
                            icon: _iconOf(way),
                            tone: AppTone.primary,
                            size: 44,
                          ),
                          title: Text(
                            AppLocalization.get(
                              context,
                              'contact_us_${way.name}',
                            ),
                            style: theme.textTheme.titleMedium,
                          ),
                          subtitle: Text(
                            _shown(value),
                            textDirection: TextDirection.ltr,
                            textAlign:
                                Directionality.of(context) == TextDirection.rtl
                                ? TextAlign.right
                                : TextAlign.left,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: muted,
                          ),
                          trailing: Icon(
                            Icons.open_in_new_rounded,
                            size: AppSizes.iconSm,
                            color: theme.colorScheme.onSurfaceVariant,
                          ),
                          onTap: () => _open(way, value),
                        ),
                      ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// A link without what says nothing: «instagram.com/swifora».
  static String _shown(String value) => value
      .replaceFirst(RegExp(r'^https://(www\.)?'), '')
      .replaceFirst(RegExp(r'/$'), '');

  static IconData _iconOf(ContactWay way) => switch (way) {
    ContactWay.whatsapp => Icons.chat_outlined,
    ContactWay.phone => Icons.call_outlined,
    ContactWay.facebook => Icons.facebook_outlined,
    ContactWay.instagram => Icons.photo_camera_outlined,
    ContactWay.tiktok => Icons.tiktok_outlined,
    ContactWay.threads => Icons.alternate_email_rounded,
    ContactWay.whatsappChannel => Icons.campaign_outlined,
    ContactWay.email => Icons.mail_outline_rounded,
    ContactWay.website => Icons.language_rounded,
  };
}

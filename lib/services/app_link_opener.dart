import 'dart:async';

import 'package:url_launcher/url_launcher.dart';

import 'ad_repository.dart';

/// Opens what the dashboard linked an ad or a group message to: a screen of
/// the app, a store's page or a web page ([AdLinkTarget]).
class AppLinkOpener {
  AppLinkOpener({
    required this.screens,
    this.openStore,
    Future<bool> Function(Uri url)? openUrl,
  }) : _openUrl = openUrl ?? _launchExternal;

  /// The app screens this home can open, by dashboard name.
  final Map<String, void Function()> screens;

  /// Opens a store's page by its id; null where stores do not open (the
  /// drivers' and stores' home).
  final void Function(String storeId)? openStore;
  final Future<bool> Function(Uri url) _openUrl;

  /// The open home's, for the screens above it (the notifications list).
  static AppLinkOpener? home;

  static Future<bool> _launchExternal(Uri url) =>
      launchUrl(url, mode: LaunchMode.externalApplication);

  /// Whether [link] opens something here.
  bool canOpen(String link) {
    final target = AdLinkTarget.parse(link);
    if (target == null) return false;
    if (target.url != null) return true;
    if (target.storeId != null) return openStore != null;
    return screens.containsKey(target.screen);
  }

  void open(String link) {
    final target = AdLinkTarget.parse(link);
    if (target == null) return;
    if (target.url != null) {
      unawaited(_openUrl(target.url!).catchError((Object _) => false));
    } else if (target.storeId != null) {
      openStore?.call(target.storeId!);
    } else {
      screens[target.screen]?.call();
    }
  }
}

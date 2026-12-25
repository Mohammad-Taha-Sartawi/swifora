import 'dart:async';

import '../models/ad_model.dart';
import 'ad_service.dart';
import 'app_link_opener.dart';

/// Source of the home-screen ads. The app uses [ApiAdRepository] (the
/// dashboard-managed `GET /api/ads`); tests and design previews use
/// [MockAdRepository].
abstract interface class AdRepository {
  Future<AdFeed> fetchAds();
}

/// Ads managed in the admin dashboard (Ads page).
class ApiAdRepository implements AdRepository {
  ApiAdRepository(this.token, {AdService? service})
    : _service = service ?? AdService();

  final String token;
  final AdService _service;

  @override
  Future<AdFeed> fetchAds() => _service.getAds(token);
}

/// Fixed ads, for tests and design previews.
class MockAdRepository implements AdRepository {
  MockAdRepository(this.ads, {this.error, this.stay = AdFeed.usualStay});

  final List<AdModel> ads;
  final Duration stay;

  /// When set, [fetchAds] fails with it (to exercise the failure path).
  final Object? error;
  int calls = 0;

  @override
  Future<AdFeed> fetchAds() async {
    calls += 1;
    if (error != null) throw error!;
    return AdFeed(ads, stay: stay);
  }
}

/// What a tap on an ad opens, as set in the dashboard: a screen of the app
/// (`app:<screen>`), a store's page (`store:<store id>`, the owner
/// 2026-12-21) or a web page (`https://...`).
class AdLinkTarget {
  const AdLinkTarget._({this.screen, this.storeId, this.url});

  /// A name of AD_APP_SCREENS (swifora_backend/src/services/adPayload.js).
  /// Each home opens those it has; a tap on another does nothing.
  final String? screen;

  /// The store whose page opens (customers only).
  final String? storeId;
  final Uri? url;

  static final _storeIdPattern = RegExp(r'^[a-f0-9]{24}$');

  /// Null for an empty or unsupported link.
  static AdLinkTarget? parse(String link) {
    final value = link.trim();
    if (value.isEmpty) return null;
    if (value.startsWith('app:')) {
      final screen = value.substring(4);
      return screen.isEmpty ? null : AdLinkTarget._(screen: screen);
    }
    if (value.startsWith('store:')) {
      final storeId = value.substring(6);
      return _storeIdPattern.hasMatch(storeId)
          ? AdLinkTarget._(storeId: storeId)
          : null;
    }
    final uri = Uri.tryParse(value);
    if (uri == null || uri.scheme != 'https' || uri.host.isEmpty) return null;
    return AdLinkTarget._(url: uri);
  }
}

/// Impression/tap hooks used by the banner.
abstract class AdEvents {
  const AdEvents();

  /// An ad page became visible (reported once per ad and image per load).
  void onImpression(AdModel ad) {}

  /// Whether a tap on [ad] does something here (the banner is only
  /// tappable then).
  bool canOpen(AdModel ad) => ad.deepLink.isNotEmpty;

  /// The user tapped an ad for which [canOpen] is true.
  void onTap(AdModel ad) {}
}

class NoAdEvents extends AdEvents {
  const NoAdEvents();

  @override
  bool canOpen(AdModel ad) => false;
}

/// Reports views and taps to the dashboard (`POST /api/ads/events`) and
/// opens what an ad links to.
///
/// Views are sent in small batches a moment after they happen; a tap is sent
/// at once. Reporting is best effort: a failed request is dropped rather
/// than retried, so tracking never slows the app or fills its memory.
class ApiAdEvents extends AdEvents {
  ApiAdEvents({
    required this.token,
    required Map<String, void Function()> screens,
    void Function(String storeId)? openStore,
    AdService? service,
    Future<bool> Function(Uri url)? openUrl,
    this.flushDelay = const Duration(seconds: 3),
  }) : _service = service ?? AdService(),
       links = AppLinkOpener(
         screens: screens,
         openStore: openStore,
         openUrl: openUrl,
       );

  final String token;

  /// What this home can open; an ad that opens nothing here is not tappable.
  final AppLinkOpener links;
  final Duration flushDelay;
  final AdService _service;
  final List<Map<String, String>> _pending = [];
  Timer? _flushTimer;
  bool _disposed = false;

  static const _maxBatch = 20;

  @override
  bool canOpen(AdModel ad) => links.canOpen(ad.deepLink);

  @override
  void onImpression(AdModel ad) => _queue(ad.id, 'impression');

  @override
  void onTap(AdModel ad) {
    _queue(ad.id, 'tap');
    flush();
    links.open(ad.deepLink);
  }

  void _queue(String adId, String type) {
    if (_disposed || adId.isEmpty) return;
    _pending.add({'adId': adId, 'type': type});
    if (_pending.length >= _maxBatch) {
      flush();
    } else {
      _flushTimer ??= Timer(flushDelay, flush);
    }
  }

  /// Sends what is waiting now.
  void flush() {
    _flushTimer?.cancel();
    _flushTimer = null;
    while (_pending.isNotEmpty) {
      final batch = _pending.take(_maxBatch).toList();
      _pending.removeRange(0, batch.length);
      unawaited(_service.sendEvents(token, batch).catchError((Object _) {}));
    }
  }

  /// Sends what is left and stops collecting (the home screen is closing).
  void dispose() {
    flush();
    _disposed = true;
  }
}

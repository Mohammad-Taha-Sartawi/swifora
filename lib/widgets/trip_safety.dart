import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:url_launcher/url_launcher.dart';

import '../services/api_config.dart';
import '../services/localization_service.dart';
import '../services/mobile_api_client.dart';
import '../services/theme_service.dart';
import 'ui/app_feedback.dart';
import 'ui/app_tone.dart';

/// Safety on a trip (the owner, 2026-12-18), for the customer and the
/// driver of an order under way (`/api/safety`): «طوارئ» calls the police
/// (100) and tells the team with the order and the place; «شارك رحلتي»
/// sends a link on WhatsApp that shows the driver, the plate and where they
/// are until the trip ends.
class TripSafetyService {
  TripSafetyService(String token)
    : _dio = MobileApiClient.create(
        baseUrl: ApiConfig.apiUrl,
        headers: {'Authorization': 'Bearer $token'},
        connectTimeout: const Duration(seconds: 8),
        receiveTimeout: const Duration(seconds: 15),
      );

  final Dio _dio;

  static Exception _error(DioException e) {
    final data = e.response?.data;
    final message = data is Map ? data['error'] ?? data['message'] : null;
    return Exception(message?.toString() ?? 'Network error');
  }

  /// Tells the team; [lat] and [lng] when the phone knows them.
  Future<void> sos(String orderId, {double? lat, double? lng}) async {
    try {
      await _dio.post(
        '/safety/sos',
        data: {'orderId': orderId, 'lat': ?lat, 'lng': ?lng},
      );
    } on DioException catch (e) {
      throw _error(e);
    }
  }

  /// The trip's public link.
  Future<String> share(String orderId) async {
    try {
      final res = await _dio.post('/safety/share', data: {'orderId': orderId});
      final url = res.data is Map ? res.data['url']?.toString() : null;
      if (url == null || url.isEmpty) throw Exception('Network error');
      return url;
    } on DioException catch (e) {
      throw _error(e);
    }
  }
}

/// Where the phone is, without asking anything (null when not known).
Future<({double lat, double lng})?> _quickPosition() async {
  try {
    final permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      return null;
    }
    final position =
        await Geolocator.getLastKnownPosition() ??
        await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(
            timeLimit: Duration(seconds: 4),
          ),
        );
    return (lat: position.latitude, lng: position.longitude);
  } catch (_) {
    return null;
  }
}

Future<bool> _openOutside(Uri uri) async {
  try {
    return await launchUrl(uri, mode: LaunchMode.externalApplication);
  } catch (_) {
    return false;
  }
}

/// The police in Palestine.
const policeNumber = '100';

/// The red «طوارئ» and «شارك رحلتي» on an order under way.
class TripSafetyBar extends StatelessWidget {
  final String token;
  final String orderId;

  /// 'customer' or 'driver': the words of the shared message.
  final String role;

  /// «شارك رحلتي» shown (a customer's ride; always for the driver).
  final bool canShare;

  final TripSafetyService? service;
  final Future<({double lat, double lng})?> Function()? position;
  final Future<bool> Function(Uri uri)? open;

  const TripSafetyBar({
    super.key,
    required this.token,
    required this.orderId,
    required this.role,
    this.canShare = true,
    this.service,
    this.position,
    this.open,
  });

  TripSafetyService get _service => service ?? TripSafetyService(token);

  Future<void> _emergency(BuildContext context) async {
    final choice = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (_) => const _EmergencySheet(),
    );
    if (choice == null || !context.mounted) return;
    final t = AppLocalization.get;
    final service = _service;
    final point = await (position ?? _quickPosition)();
    // The team is told in any case; a failure does not hold the call back.
    final told = service
        .sos(orderId, lat: point?.lat, lng: point?.lng)
        .then((_) => true, onError: (_) => false);
    if (choice == 'call') {
      await (open ?? _openOutside)(Uri(scheme: 'tel', path: policeNumber));
    }
    final ok = await told;
    if (!context.mounted) return;
    if (ok) {
      AppFeedback.success(context, t(context, 'trip_sos_sent'));
    } else {
      AppFeedback.error(context, t(context, 'trip_sos_failed'));
    }
  }

  Future<void> _share(BuildContext context) async {
    final t = AppLocalization.get;
    try {
      final url = await _service.share(orderId);
      if (!context.mounted) return;
      final text = t(
        context,
        role == 'driver' ? 'trip_share_text_driver' : 'trip_share_text',
      ).replaceAll('{url}', url);
      final opened = await (open ?? _openOutside)(
        Uri.parse('https://wa.me/?text=${Uri.encodeComponent(text)}'),
      );
      if (!opened && context.mounted) {
        AppFeedback.error(context, t(context, 'trip_share_no_whatsapp'));
      }
    } catch (e) {
      if (context.mounted) {
        AppFeedback.error(
          context,
          e.toString().replaceFirst('Exception: ', ''),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final danger = appToneStyle(context, AppTone.danger);
    String t(String key) => AppLocalization.get(context, key);
    return Row(
      key: const Key('tripSafetyBar'),
      children: [
        Expanded(
          child: SizedBox(
            height: 48,
            child: FilledButton.icon(
              key: const Key('tripSosButton'),
              style: FilledButton.styleFrom(
                backgroundColor: danger.solid,
                foregroundColor: danger.onSolid,
                shape: const StadiumBorder(),
              ),
              onPressed: () => _emergency(context),
              icon: const Icon(Icons.sos_rounded),
              label: Text(t('trip_sos')),
            ),
          ),
        ),
        if (canShare) ...[
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: SizedBox(
              height: 48,
              child: OutlinedButton.icon(
                key: const Key('tripShareButton'),
                style: OutlinedButton.styleFrom(shape: const StadiumBorder()),
                onPressed: () => _share(context),
                icon: const Icon(Icons.share_location_rounded),
                label: Text(t('trip_share')),
              ),
            ),
          ),
        ],
      ],
    );
  }
}

/// «طوارئ»: call the police and tell the team, or only tell the team.
class _EmergencySheet extends StatelessWidget {
  const _EmergencySheet();

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final danger = appToneStyle(context, AppTone.danger);
    String t(String key) => AppLocalization.get(context, key);
    return SafeArea(
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(
          AppSpacing.lg,
          AppSpacing.lg,
          AppSpacing.lg,
          AppSpacing.lg,
        ),
        child: Column(
          key: const Key('tripSosSheet'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Icon(Icons.sos_rounded, size: 48, color: danger.solid),
            const SizedBox(height: AppSpacing.sm),
            Text(
              t('trip_sos_title'),
              textAlign: TextAlign.center,
              style: theme.textTheme.titleLarge?.copyWith(
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: AppSpacing.xs),
            Text(
              t('trip_sos_body'),
              textAlign: TextAlign.center,
              style: theme.textTheme.bodyMedium,
            ),
            const SizedBox(height: AppSpacing.lg),
            SizedBox(
              height: 56,
              child: FilledButton.icon(
                key: const Key('tripSosCall'),
                style: FilledButton.styleFrom(
                  backgroundColor: danger.solid,
                  foregroundColor: danger.onSolid,
                ),
                onPressed: () => Navigator.pop(context, 'call'),
                icon: const Icon(Icons.call_rounded),
                label: Text(t('trip_sos_call')),
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            SizedBox(
              height: 52,
              child: OutlinedButton.icon(
                key: const Key('tripSosTeamOnly'),
                onPressed: () => Navigator.pop(context, 'team'),
                icon: const Icon(Icons.support_agent_rounded),
                label: Text(t('trip_sos_team_only')),
              ),
            ),
            const SizedBox(height: AppSpacing.xs),
            TextButton(
              key: const Key('tripSosCancel'),
              onPressed: () => Navigator.pop(context),
              child: Text(t('cancel')),
            ),
          ],
        ),
      ),
    );
  }
}

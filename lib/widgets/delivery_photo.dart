import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../services/api_config.dart';
import '../services/date_format.dart';
import '../services/localization_service.dart';
import '../services/mobile_api_client.dart';
import '../services/theme_service.dart';
import 'ui/app_feedback.dart';
import 'ui/app_tone.dart';
import 'ui/sized_picture.dart';

/// «صوّر التسليم» (the owner, 2026-12-18): the driver may photograph the
/// goods where they left them before «تم التوصيل» (optional); the customer
/// and the team see it for 30 days (`/api/delivery-photos`).
class DeliveryPhotoService {
  DeliveryPhotoService(String token)
    : _dio = MobileApiClient.create(
        baseUrl: ApiConfig.apiUrl,
        headers: {'Authorization': 'Bearer $token'},
        connectTimeout: const Duration(seconds: 8),
        receiveTimeout: const Duration(seconds: 20),
      );

  final Dio _dio;

  static const keepDays = 30;

  static Exception _error(DioException e) {
    final data = e.response?.data;
    final message = data is Map ? data['error'] ?? data['message'] : null;
    return Exception(message?.toString() ?? 'Network error');
  }

  /// The driver sends the photo of [orderId].
  Future<void> upload(String orderId, Uint8List bytes, String name) async {
    final form = FormData.fromMap({
      'photo': MultipartFile.fromBytes(
        bytes,
        filename: name,
        contentType: DioMediaType(
          'image',
          name.toLowerCase().endsWith('.png') ? 'png' : 'jpeg',
        ),
      ),
    });
    try {
      await _dio.post(
        '/delivery-photos/${Uri.encodeComponent(orderId)}',
        data: form,
        options: Options(sendTimeout: const Duration(seconds: 30)),
      );
    } on DioException catch (e) {
      throw _error(e);
    }
  }

  /// The photo of [orderId], for its customer or its driver.
  Future<Uint8List> photo(String orderId) async {
    try {
      final res = await _dio.get<List<int>>(
        '/delivery-photos/${Uri.encodeComponent(orderId)}',
        options: Options(responseType: ResponseType.bytes),
      );
      return Uint8List.fromList(res.data ?? const []);
    } on DioException catch (e) {
      throw _error(e);
    }
  }
}

/// A picture taken: its bytes and file name; null when cancelled.
typedef DeliveryPhotoPicker =
    Future<({Uint8List bytes, String name})?> Function();

Future<({Uint8List bytes, String name})?> _takeWithCamera() async {
  // Scaled and compressed on the phone, well under the server's 5 MB.
  final file = await ImagePicker().pickImage(
    source: ImageSource.camera,
    maxWidth: 1600,
    maxHeight: 1600,
    imageQuality: 75,
  );
  if (file == null) return null;
  return (bytes: await file.readAsBytes(), name: file.name);
}

/// Whether an order's photo (taken at [at], an ISO date from the server)
/// is still kept.
bool deliveryPhotoKept(Object? at, {DateTime? now}) {
  final taken = at is String ? DateTime.tryParse(at) : null;
  if (taken == null) return false;
  return (now ?? DateTime.now()).difference(taken).inDays <
      DeliveryPhotoService.keepDays;
}

/// The driver's «صوّر التسليم (اختياري)» while delivering; once sent,
/// «انضافت صورة التسليم» and a tap takes another.
class DeliveryPhotoButton extends StatefulWidget {
  final String token;
  final String orderId;

  /// When a photo was sent already (the order's deliveryPhotoAt).
  final Object? sentAt;
  final DeliveryPhotoService? service;
  final DeliveryPhotoPicker? picker;

  const DeliveryPhotoButton({
    super.key,
    required this.token,
    required this.orderId,
    this.sentAt,
    this.service,
    this.picker,
  });

  @override
  State<DeliveryPhotoButton> createState() => _DeliveryPhotoButtonState();
}

class _DeliveryPhotoButtonState extends State<DeliveryPhotoButton> {
  late final DeliveryPhotoService _service =
      widget.service ?? DeliveryPhotoService(widget.token);
  late bool _sent = widget.sentAt != null;
  bool _busy = false;

  Future<void> _take() async {
    if (_busy) return;
    final picked = await (widget.picker ?? _takeWithCamera)();
    if (picked == null || !mounted) return;
    setState(() => _busy = true);
    try {
      await _service.upload(widget.orderId, picked.bytes, picked.name);
      if (!mounted) return;
      setState(() => _sent = true);
      AppFeedback.success(
        context,
        AppLocalization.get(context, 'delivery_photo_sent'),
      );
    } catch (e) {
      if (mounted) {
        AppFeedback.error(
          context,
          e.toString().replaceFirst('Exception: ', ''),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    String t(String key) => AppLocalization.get(context, key);
    final success = appToneStyle(context, AppTone.success);
    return SizedBox(
      width: double.infinity,
      child: OutlinedButton.icon(
        key: const Key('deliveryPhotoButton'),
        onPressed: _busy ? null : _take,
        icon: _busy
            ? const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : Icon(
                _sent
                    ? Icons.check_circle_rounded
                    : Icons.photo_camera_outlined,
                color: _sent ? success.foreground : null,
              ),
        label: Text(t(_sent ? 'delivery_photo_done' : 'delivery_photo_take')),
      ),
    );
  }
}

/// «صورة التسليم» on the customer's order: the driver's photo, a tap opens
/// it large. Nothing when there is none (or it was deleted after 30 days).
class DeliveryPhotoView extends StatefulWidget {
  final String token;
  final String orderId;
  final Object? takenAt;
  final DeliveryPhotoService? service;

  const DeliveryPhotoView({
    super.key,
    required this.token,
    required this.orderId,
    required this.takenAt,
    this.service,
  });

  @override
  State<DeliveryPhotoView> createState() => _DeliveryPhotoViewState();
}

class _DeliveryPhotoViewState extends State<DeliveryPhotoView> {
  late final DeliveryPhotoService _service =
      widget.service ?? DeliveryPhotoService(widget.token);
  Future<Uint8List>? _photo;

  @override
  void initState() {
    super.initState();
    if (deliveryPhotoKept(widget.takenAt)) {
      _photo = _service.photo(widget.orderId);
    }
  }

  void _openLarge(Uint8List bytes) {
    showDialog<void>(
      context: context,
      builder: (_) => Dialog(
        insetPadding: const EdgeInsets.all(AppSpacing.md),
        child: InteractiveViewer(child: Image.memory(bytes)),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final photo = _photo;
    if (photo == null) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final taken = DateTime.tryParse(widget.takenAt.toString());
    return FutureBuilder<Uint8List>(
      future: photo,
      builder: (context, snapshot) {
        final bytes = snapshot.data;
        if (snapshot.hasError || (snapshot.hasData && bytes!.isEmpty)) {
          return const SizedBox.shrink();
        }
        return Column(
          key: const Key('deliveryPhotoView'),
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  Icons.photo_camera_outlined,
                  size: 18,
                  color: theme.colorScheme.primary,
                ),
                const SizedBox(width: AppSpacing.xs),
                Text(
                  AppLocalization.get(context, 'delivery_photo_title'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (taken != null) ...[
                  const SizedBox(width: AppSpacing.xs),
                  Text(
                    formatDisplayTime(taken),
                    style: theme.textTheme.bodySmall,
                  ),
                ],
              ],
            ),
            const SizedBox(height: AppSpacing.xs),
            if (bytes == null)
              const SizedBox(
                height: 120,
                child: Center(child: CircularProgressIndicator()),
              )
            else
              InkWell(
                onTap: () => _openLarge(bytes),
                borderRadius: BorderRadius.circular(AppRadius.md),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: LayoutBuilder(
                    builder: (context, box) => Image(
                      image: sizedPicture(
                        context,
                        MemoryImage(bytes),
                        width: box.maxWidth,
                        height: 160,
                      ),
                      key: const Key('deliveryPhotoImage'),
                      height: 160,
                      width: double.infinity,
                      fit: BoxFit.cover,
                      gaplessPlayback: true,
                      errorBuilder: (_, _, _) => const SizedBox.shrink(),
                    ),
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}

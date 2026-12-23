import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../services/localization_service.dart';
import 'sized_picture.dart';

/// Loads the accepted driver's photo (OrderService.getDriverPhoto); null
/// when there is none or it may not be shown.
typedef DriverPhotoLoader = Future<Uint8List?> Function();

/// The photo of the driver who took the customer's order, round, in place
/// of the icon the screen already shows. The server sends it only to the
/// order's customer once they accepted the driver
/// (swifora_backend/src/services/driverIdentity.js). While it loads, when
/// the driver has none, or when it cannot be shown, [placeholder] (the
/// screen's existing icon) stays.
class DriverPhotoAvatar extends StatefulWidget {
  final bool hasPhoto;
  final DriverPhotoLoader? loadPhoto;
  final Widget placeholder;
  final double radius;

  const DriverPhotoAvatar({
    super.key,
    required this.hasPhoto,
    required this.loadPhoto,
    required this.placeholder,
    this.radius = 20,
  });

  @override
  State<DriverPhotoAvatar> createState() => _DriverPhotoAvatarState();
}

class _DriverPhotoAvatarState extends State<DriverPhotoAvatar> {
  Uint8List? _photo;
  bool _requested = false;

  @override
  void initState() {
    super.initState();
    _loadIfNeeded();
  }

  @override
  void didUpdateWidget(DriverPhotoAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.hasPhoto) {
      _photo = null;
      _requested = false;
      return;
    }
    _loadIfNeeded();
  }

  // Once per screen: the polling screens rebuild often, the photo does not
  // change during a delivery.
  Future<void> _loadIfNeeded() async {
    final load = widget.loadPhoto;
    if (_requested || !widget.hasPhoto || load == null) return;
    _requested = true;
    Uint8List? photo;
    try {
      photo = await load();
    } catch (_) {
      photo = null;
    }
    if (!mounted || photo == null || photo.isEmpty) return;
    setState(() => _photo = photo);
  }

  @override
  Widget build(BuildContext context) {
    final photo = _photo;
    if (photo == null) return widget.placeholder;
    final size = widget.radius * 2;
    return Semantics(
      key: const Key('driverPhoto'),
      image: true,
      label: AppLocalization.get(context, 'driver_photo'),
      child: ClipOval(
        child: Image(
          image: sizedPicture(
            context,
            MemoryImage(photo),
            width: size,
            height: size,
          ),
          width: size,
          height: size,
          fit: BoxFit.cover,
          gaplessPlayback: true,
          // A file that is not a picture: the icon, not a broken image.
          errorBuilder: (_, _, _) => widget.placeholder,
        ),
      ),
    );
  }
}

/// "Plate number: 12-345-67" under the driver's name; the number always
/// left-to-right.
class VehiclePlateLine extends StatelessWidget {
  final String plate;

  const VehiclePlateLine({super.key, required this.plate});

  @override
  Widget build(BuildContext context) {
    final color = Theme.of(context).colorScheme.onSurfaceVariant;
    final style = TextStyle(fontSize: 13, color: color);
    return Row(
      key: const Key('vehiclePlate'),
      children: [
        Icon(Icons.directions_car_outlined, size: 14, color: color),
        const SizedBox(width: 4),
        Flexible(
          child: Text.rich(
            TextSpan(
              children: [
                TextSpan(
                  text: '${AppLocalization.get(context, 'vehicle_plate')}: ',
                ),
                TextSpan(
                  text: '\u2066$plate\u2069',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ],
            ),
            style: style,
          ),
        ),
      ],
    );
  }
}

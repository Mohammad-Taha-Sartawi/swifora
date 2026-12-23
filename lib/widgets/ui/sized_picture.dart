import 'dart:ui' show TargetImageSize;

import 'package:flutter/material.dart';

/// [picture] decoded at the size it is shown at: a phone's photo is several
/// thousand pixels wide, and a tile of it a hundred; the rest is only
/// memory and slow scrolling (audit 2026-12-23). It still covers the whole
/// [width] × [height] box (in logical pixels; [height] null: as tall as the
/// picture is), is never made larger than it is, and looks the same.
///
/// For small pictures only: the full-screen viewers show the whole one.
ImageProvider<Object> sizedPicture(
  BuildContext context,
  ImageProvider<Object> picture, {
  required double width,
  double? height,
}) {
  final ratio = MediaQuery.maybeDevicePixelRatioOf(context) ?? 1;
  if (!width.isFinite || width <= 0) return picture;
  return CoverSizedImage(
    picture,
    width: (width * ratio).ceil(),
    height: height == null || !height.isFinite ? 0 : (height * ratio).ceil(),
  );
}

/// What [CoverSizedImage] is kept under in the image cache.
@immutable
class CoverSizedImageKey {
  final Object picture;
  final int width;
  final int height;

  const CoverSizedImageKey(this.picture, this.width, this.height);

  @override
  bool operator ==(Object other) =>
      other is CoverSizedImageKey &&
      other.picture == picture &&
      other.width == width &&
      other.height == height;

  @override
  int get hashCode => Object.hash(picture, width, height);
}

/// Decodes [image] just large enough to cover [width] × [height] device
/// pixels, keeping its shape (Flutter's own ResizeImage either stretches it
/// or fits it inside the box).
@immutable
class CoverSizedImage extends ImageProvider<CoverSizedImageKey> {
  final ImageProvider image;
  final int width;
  final int height;

  const CoverSizedImage(this.image, {required this.width, this.height = 0});

  /// The size to decode a [sourceWidth] × [sourceHeight] picture at.
  TargetImageSize targetFor(int sourceWidth, int sourceHeight) {
    final wide = width / sourceWidth;
    final tall = height / sourceHeight;
    final scale = wide > tall ? wide : tall;
    if (scale >= 1) return const TargetImageSize();
    return TargetImageSize(
      width: (sourceWidth * scale).ceil(),
      height: (sourceHeight * scale).ceil(),
    );
  }

  @override
  Future<CoverSizedImageKey> obtainKey(ImageConfiguration configuration) =>
      image
          .obtainKey(configuration)
          .then((key) => CoverSizedImageKey(key, width, height));

  @override
  ImageStreamCompleter loadImage(
    CoverSizedImageKey key,
    ImageDecoderCallback decode,
  ) {
    final completer = image.loadImage(
      key.picture,
      (buffer, {getTargetSize}) => decode(buffer, getTargetSize: targetFor),
    );
    // One that failed is asked for again next time, not kept as failed.
    completer.addEphemeralErrorListener((error, stack) {
      Future.microtask(() => PaintingBinding.instance.imageCache.evict(key));
    });
    return completer;
  }

  @override
  bool operator ==(Object other) =>
      other is CoverSizedImage &&
      other.image == image &&
      other.width == width &&
      other.height == height;

  @override
  int get hashCode => Object.hash(image, width, height);
}

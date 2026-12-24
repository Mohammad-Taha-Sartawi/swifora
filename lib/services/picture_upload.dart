import 'dart:typed_data';

import 'package:dio/dio.dart';

/// A picture ([bytes] named [name]) as the `image` of a form sent to the
/// server: the order's chat, the support chat and a report.
MultipartFile picturePart(Uint8List bytes, String name) =>
    MultipartFile.fromBytes(
      bytes,
      filename: name,
      contentType: DioMediaType(
        'image',
        name.toLowerCase().endsWith('.png') ? 'png' : 'jpeg',
      ),
    );

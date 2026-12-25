import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'ui/app_feedback.dart';
import 'ui/sized_picture.dart';

/// A picture chosen to send: its bytes and file name.
typedef PickedChatImage = ({Uint8List bytes, String name});

/// Picks a picture from the camera or the gallery; null when cancelled.
typedef ChatImagePicker = Future<PickedChatImage?> Function(ImageSource source);

Future<PickedChatImage?> _pickWithImagePicker(ImageSource source) async {
  // Scaled and compressed on the phone: a chat picture does not need the
  // camera's full size, and stays well under the server's 3 MB limit.
  final file = await ImagePicker().pickImage(
    source: source,
    maxWidth: 1600,
    maxHeight: 1600,
    imageQuality: 75,
  );
  if (file == null) return null;
  return (bytes: await file.readAsBytes(), name: file.name);
}

/// "Camera or gallery?"; null when neither. [onView]: a picture that is
/// there already may be looked at too.
Future<ImageSource?> askPictureSource(
  BuildContext context, {
  VoidCallback? onView,
}) => showModalBottomSheet<ImageSource>(
  context: context,
  showDragHandle: true,
  builder: (sheetContext) => SafeArea(
    child: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (onView != null)
            ListTile(
              key: const Key('chatPickView'),
              leading: const Icon(Icons.visibility_outlined),
              title: Text(AppLocalization.get(sheetContext, 'papers_show')),
              onTap: () {
                Navigator.pop(sheetContext);
                onView();
              },
            ),
          ListTile(
            key: const Key('chatPickCamera'),
            leading: const Icon(Icons.photo_camera_outlined),
            title: Text(AppLocalization.get(sheetContext, 'order_chat_camera')),
            onTap: () => Navigator.pop(sheetContext, ImageSource.camera),
          ),
          ListTile(
            key: const Key('chatPickGallery'),
            leading: const Icon(Icons.photo_library_outlined),
            title: Text(
              AppLocalization.get(sheetContext, 'order_chat_gallery'),
            ),
            onTap: () => Navigator.pop(sheetContext, ImageSource.gallery),
          ),
        ],
      ),
    ),
  ),
);

/// Asks "camera or gallery?" and returns the picture; null when cancelled or
/// when it could not be opened (the user is told). [picker] is a test's own.
Future<PickedChatImage?> pickChatPicture(
  BuildContext context, {
  ChatImagePicker? picker,
}) async {
  final source = await askPictureSource(context);
  if (source == null || !context.mounted) return null;
  try {
    return await (picker ?? _pickWithImagePicker)(source);
  } catch (_) {
    if (context.mounted) {
      AppFeedback.error(
        context,
        AppLocalization.get(context, 'order_chat_pick_failed'),
      );
    }
    return null;
  }
}

/// A picture in a chat bubble or under a report, small; tap to see it large.
class ChatPictureView extends StatelessWidget {
  const ChatPictureView({super.key, required this.bytes});

  final Uint8List bytes;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: AppLocalization.get(context, 'order_chat_image'),
      child: GestureDetector(
        onTap: () => showDialog<void>(
          context: context,
          builder: (dialogContext) => Dialog(
            insetPadding: const EdgeInsets.all(12),
            child: InteractiveViewer(child: Image.memory(bytes)),
          ),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Image(
            image: sizedPicture(context, MemoryImage(bytes), width: 220),
            width: 220,
            fit: BoxFit.cover,
            errorBuilder: (_, _, _) =>
                const Icon(Icons.broken_image_outlined, size: 48),
          ),
        ),
      ),
    );
  }
}

/// A picture kept by the server, loaded with the session ([load]): the
/// order's chat, the support chat and a report.
class ChatPicture extends StatefulWidget {
  const ChatPicture({super.key, required this.imageId, required this.load});

  final String imageId;
  final Future<Uint8List> Function() load;

  @override
  State<ChatPicture> createState() => _ChatPictureState();
}

class _ChatPictureState extends State<ChatPicture> {
  // Pictures never change: loaded once.
  static final Map<String, Future<Uint8List>> _cache = {};
  late Future<Uint8List> _bytes;

  @override
  void initState() {
    super.initState();
    _bytes = _cache.putIfAbsent(widget.imageId, widget.load);
  }

  void _retry() {
    _cache.remove(widget.imageId);
    setState(() {
      _bytes = _cache.putIfAbsent(widget.imageId, widget.load);
    });
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<Uint8List>(
      future: _bytes,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return TextButton.icon(
            onPressed: _retry,
            icon: const Icon(Icons.broken_image_outlined),
            label: Text(
              AppLocalization.get(context, 'order_chat_image_failed'),
            ),
          );
        }
        final bytes = snapshot.data;
        if (bytes == null) {
          return const SizedBox(
            width: 200,
            height: 150,
            child: Center(child: CircularProgressIndicator()),
          );
        }
        return ChatPictureView(bytes: bytes);
      },
    );
  }
}

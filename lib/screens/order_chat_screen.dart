import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../services/localization_service.dart';
import '../services/order_chat_service.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/failed_message_retry.dart';
import '../widgets/ui/sized_picture.dart';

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

/// Suggested messages, by who is writing. Tapping one only puts it in the
/// box, to change or add to before sending: the chat itself is free text.
const _quickReplies = {
  'provider': ['qr_item_unavailable', 'qr_on_the_way', 'qr_arrived'],
  'customer': ['qr_ok_thanks', 'qr_coming_now', 'qr_wait_minute'],
};

/// The same, in a store order's chat (the customer and the store).
const _storeQuickReplies = {
  'store': [
    'qr_store_item_unavailable',
    'qr_store_confirm_details',
    'qr_store_preparing',
  ],
  'customer': [
    'qr_ok_thanks',
    'qr_store_any_substitute',
    'qr_store_no_substitute',
  ],
};

/// The chat between the customer and the driver of [orderId]; with
/// [store], the chat between the customer and the store about the store
/// order [orderId].
class OrderChatScreen extends StatefulWidget {
  final String token;
  final String orderId;

  /// A store order's chat (`/api/store-order-chat`) instead of a delivery
  /// order's.
  final bool store;

  /// Replaced in tests; picks with the camera or gallery otherwise.
  final ChatImagePicker? pickImage;

  /// Replaced in tests; talks to the server otherwise.
  final OrderChatService? service;

  /// The store's "تعديل السعر" in its chat with the customer, while it may
  /// still change it (null otherwise).
  final VoidCallback? onChangePrice;

  /// Shown above the messages (the customer's side of a store order: the
  /// store's new price, with "موافق" and "إلغاء الطلب").
  final Widget? pinned;

  const OrderChatScreen({
    super.key,
    required this.token,
    required this.orderId,
    this.store = false,
    this.pickImage,
    this.service,
    this.onChangePrice,
    this.pinned,
  });

  @override
  State<OrderChatScreen> createState() => _OrderChatScreenState();
}

class _OrderChatScreenState extends State<OrderChatScreen> {
  final _text = TextEditingController();
  final _inputFocus = FocusNode();
  final _scroll = ScrollController();
  final List<Map<String, dynamic>> _messages = [];
  late final OrderChatService _service;
  final List<StreamSubscription<dynamic>> _subs = [];
  bool _loading = true;
  bool _loadFailed = false;
  bool _open = false;

  /// A store order the customer collects at the store («استلام من المحل»),
  /// as the chat itself says (the screen is opened with the order's id
  /// only): its notes have no driver, and it stays open until the order is
  /// handed over. False from an older server and in a driver's chat.
  bool _storePickup = false;
  bool _sendingImage = false;
  String _role = '';

  @override
  void initState() {
    super.initState();
    _service =
        widget.service ??
        (widget.store
            ? OrderChatService.store(widget.token)
            : OrderChatService(widget.token));
    OrderChatPresence.openOrderId = widget.orderId;
    _load();
    final live = widget.store
        ? SocketService.instance.onStoreOrderChatMessage
        : SocketService.instance.onOrderChatMessage;
    _subs.add(
      live.listen((event) {
        if (!mounted || event['orderId']?.toString() != widget.orderId) return;
        final message = event['message'];
        if (message is! Map) return;
        final incoming = Map<String, dynamic>.from(message);
        if (_messages.any((m) => m['_id'] == incoming['_id'])) return;
        setState(() => _messages.add(incoming));
        _scrollToEnd();
        // Seen now: reading the chat marks it read on the server.
        if (incoming['sender'] != _role) _refresh();
      }),
    );
    _subs.add(SocketService.instance.onConnected.listen((_) => _refresh()));
  }

  @override
  void dispose() {
    if (OrderChatPresence.openOrderId == widget.orderId) {
      OrderChatPresence.openOrderId = null;
    }
    for (final sub in _subs) {
      sub.cancel();
    }
    _text.dispose();
    _inputFocus.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadFailed = false;
    });
    try {
      _apply(await _service.getChat(widget.orderId));
      if (mounted) setState(() => _loading = false);
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadFailed = true;
        });
      }
    }
  }

  Future<void> _refresh() async {
    try {
      _apply(await _service.getChat(widget.orderId));
    } catch (_) {}
  }

  void _apply(Map<String, dynamic> chat) {
    if (!mounted) return;
    // Still sending, or failed (kept until sent again with a tap).
    final pending = _messages
        .where((m) => m['pending'] == true || m['failed'] == true)
        .toList();
    setState(() {
      _open = chat['open'] == true;
      _storePickup = chat['fulfillment'] == 'pickup';
      _role = chat['role']?.toString() ?? _role;
      _messages
        ..clear()
        ..addAll(
          (chat['messages'] as List? ?? const []).whereType<Map>().map(
            (m) => Map<String, dynamic>.from(m),
          ),
        )
        ..addAll(pending);
    });
    _scrollToEnd();
  }

  void _scrollToEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.jumpTo(_scroll.position.maxScrollExtent);
      }
    });
  }

  /// Sends a message that failed again, in its place at the end.
  void _retry(Map<String, dynamic> failed) {
    if (!_open) return;
    setState(() => _messages.remove(failed));
    _sendText(failed['text']?.toString() ?? '', fromInput: false);
  }

  Future<void> _sendText(String raw, {bool fromInput = true}) async {
    final text = raw.trim();
    if (text.isEmpty || !_open) return;
    if (fromInput) _text.clear();
    final local = <String, dynamic>{
      'sender': _role,
      'text': text,
      'createdAt': DateTime.now().toIso8601String(),
      'pending': true,
    };
    setState(() => _messages.add(local));
    _scrollToEnd();
    try {
      final sent = await _service.send(widget.orderId, text: text);
      if (!mounted) return;
      setState(() {
        final i = _messages.indexOf(local);
        if (_messages.any((m) => m['_id'] == sent['_id'])) {
          // Already here from the live update.
          if (i != -1) _messages.removeAt(i);
        } else if (i != -1) {
          _messages[i] = sent;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        local.remove('pending');
        local['failed'] = true;
      });
      AppFeedback.error(context, e.toString().replaceFirst('Exception: ', ''));
    }
  }

  /// Puts a suggested message in the box (after what is already typed),
  /// ready to edit; nothing is sent until the user presses send.
  void _useSuggestion(String suggestion) {
    final typed = _text.text.trimRight();
    final value = typed.isEmpty ? suggestion : '$typed $suggestion';
    _text.value = TextEditingValue(
      text: value,
      selection: TextSelection.collapsed(offset: value.length),
    );
    _inputFocus.requestFocus();
  }

  Future<void> _attach() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              key: const Key('chatPickCamera'),
              leading: const Icon(Icons.photo_camera_outlined),
              title: Text(
                AppLocalization.get(sheetContext, 'order_chat_camera'),
              ),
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
    );
    if (source == null || !mounted) return;
    PickedChatImage? picked;
    try {
      picked = await (widget.pickImage ?? _pickWithImagePicker)(source);
    } catch (_) {
      if (mounted) {
        AppFeedback.error(
          context,
          AppLocalization.get(context, 'order_chat_pick_failed'),
        );
      }
      return;
    }
    if (picked == null || !mounted) return;
    setState(() => _sendingImage = true);
    try {
      final sent = await _service.send(
        widget.orderId,
        imageBytes: picked.bytes,
        imageName: picked.name,
      );
      if (!mounted) return;
      setState(() {
        if (!_messages.any((m) => m['_id'] == sent['_id'])) _messages.add(sent);
      });
      _scrollToEnd();
    } catch (e) {
      if (mounted) {
        AppFeedback.error(
          context,
          e.toString().replaceFirst('Exception: ', ''),
        );
      }
    } finally {
      if (mounted) setState(() => _sendingImage = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final info = appToneStyle(context, AppTone.info);
    return Scaffold(
      appBar: AppBar(
        title: Text(
          AppLocalization.get(context, switch (_role) {
            'provider' || 'store' => 'chat_with_customer',
            _ => widget.store ? 'chat_with_store' : 'chat_with_driver',
          }),
        ),
        centerTitle: true,
        actions: [
          if (widget.onChangePrice != null)
            TextButton.icon(
              key: const Key('orderChatChangePrice'),
              onPressed: widget.onChangePrice,
              icon: const Icon(Icons.edit_outlined, size: 18),
              label: Text(
                AppLocalization.get(context, 'store_price_change_button'),
              ),
            ),
        ],
      ),
      body: Column(
        children: [
          ?widget.pinned,
          Container(
            key: const Key('orderChatNote'),
            width: double.infinity,
            padding: const EdgeInsets.symmetric(
              horizontal: AppSpacing.md,
              vertical: AppSpacing.sm,
            ),
            color: info.background,
            child: Text(
              AppLocalization.get(
                context,
                !_loading && !_open && !_loadFailed
                    ? (widget.store
                          ? (_storePickup
                                ? 'store_pickup_chat_closed'
                                : 'store_chat_closed')
                          : 'order_chat_closed')
                    : (widget.store
                          ? (_storePickup
                                ? 'store_pickup_chat_note'
                                : 'store_chat_price_note')
                          : 'order_chat_price_note'),
              ),
              style: TextStyle(fontSize: 12, color: info.foreground),
            ),
          ),
          Expanded(child: _buildMessages(context)),
          if (_open) _buildComposer(context, scheme),
        ],
      ),
    );
  }

  Widget _buildMessages(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_loadFailed) {
      return AppErrorState(
        message: AppLocalization.get(context, 'order_chat_load_failed'),
        onRetry: _load,
      );
    }
    if (_messages.isEmpty) {
      return AppEmptyState(
        icon: Icons.chat_bubble_outline_rounded,
        title: AppLocalization.get(context, 'order_chat_empty_title'),
        message: AppLocalization.get(context, switch (_role) {
          'provider' => 'order_chat_empty_provider',
          'store' => 'store_chat_empty_store',
          _ =>
            !widget.store
                ? 'order_chat_empty_customer'
                // A pickup's chat stays open until the hand-over.
                : _storePickup
                ? 'store_pickup_chat_empty_customer'
                : 'store_chat_empty_customer',
        }),
      );
    }
    return ListView.builder(
      controller: _scroll,
      padding: const EdgeInsets.all(AppSpacing.md),
      itemCount: _messages.length,
      itemBuilder: (_, i) => _ChatBubble(
        message: _messages[i],
        mine: _messages[i]['sender'] == _role,
        orderId: widget.orderId,
        service: _service,
        onRetry: _messages[i]['failed'] == true
            ? () => _retry(_messages[i])
            : null,
      ),
    );
  }

  Widget _buildComposer(BuildContext context, ColorScheme scheme) {
    final replies =
        (widget.store ? _storeQuickReplies : _quickReplies)[_role] ??
        const <String>[];
    return Container(
      decoration: BoxDecoration(
        color: scheme.surface,
        boxShadow: [
          BoxShadow(
            color: scheme.shadow.withValues(alpha: 0.12),
            blurRadius: 4,
          ),
        ],
      ),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (replies.isNotEmpty)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(
                  AppSpacing.md,
                  AppSpacing.sm,
                  AppSpacing.md,
                  0,
                ),
                child: Row(
                  children: [
                    for (final key in replies)
                      Padding(
                        padding: const EdgeInsetsDirectional.only(
                          end: AppSpacing.sm,
                        ),
                        child: ActionChip(
                          key: Key('quickReply:$key'),
                          label: Text(AppLocalization.get(context, key)),
                          onPressed: () =>
                              _useSuggestion(AppLocalization.get(context, key)),
                        ),
                      ),
                  ],
                ),
              ),
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.sm,
                vertical: AppSpacing.sm,
              ),
              child: Row(
                children: [
                  IconButton(
                    key: const Key('chatAttach'),
                    tooltip: AppLocalization.get(context, 'order_chat_attach'),
                    onPressed: _sendingImage ? null : _attach,
                    icon: _sendingImage
                        ? const SizedBox.square(
                            dimension: 20,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.add_photo_alternate_outlined),
                  ),
                  Expanded(
                    child: TextField(
                      key: const Key('chatInput'),
                      controller: _text,
                      focusNode: _inputFocus,
                      decoration: InputDecoration(
                        hintText: AppLocalization.get(
                          context,
                          'order_chat_hint',
                        ),
                        border: const OutlineInputBorder(
                          borderRadius: BorderRadius.all(Radius.circular(24)),
                        ),
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 16,
                          vertical: 10,
                        ),
                        counterText: '',
                      ),
                      minLines: 1,
                      maxLines: 4,
                      // Same limit as the server (services/orderChat.js).
                      maxLength: 1000,
                      textInputAction: TextInputAction.send,
                      onSubmitted: _sendText,
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  IconButton.filled(
                    key: const Key('chatSend'),
                    tooltip: AppLocalization.get(context, 'send_message'),
                    onPressed: () => _sendText(_text.text),
                    style: IconButton.styleFrom(
                      minimumSize: const Size(
                        AppSizes.minTouchTarget,
                        AppSizes.minTouchTarget,
                      ),
                    ),
                    icon: const Icon(Icons.send, size: 20),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ChatBubble extends StatelessWidget {
  const _ChatBubble({
    required this.message,
    required this.mine,
    required this.orderId,
    required this.service,
    this.onRetry,
  });

  final Map<String, dynamic> message;
  final bool mine;
  final String orderId;
  final OrderChatService service;

  /// For a message that failed: send it again.
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final failedTone = appToneStyle(context, AppTone.danger);
    final failed = message['failed'] == true;
    final text = message['text']?.toString() ?? '';
    final imageId = message['imageId']?.toString() ?? '';
    final background = failed
        ? failedTone.background
        : (mine ? scheme.primary : scheme.surfaceContainerHigh);
    final foreground = failed
        ? failedTone.foreground
        : (mine ? scheme.onPrimary : scheme.onSurface);
    return Align(
      alignment: mine
          ? AlignmentDirectional.centerEnd
          : AlignmentDirectional.centerStart,
      child: Container(
        margin: const EdgeInsetsDirectional.only(bottom: AppSpacing.sm),
        padding: const EdgeInsets.all(AppSpacing.sm),
        constraints: const BoxConstraints(maxWidth: 280),
        decoration: BoxDecoration(
          color: background,
          borderRadius: BorderRadiusDirectional.only(
            topStart: const Radius.circular(AppRadius.lg),
            topEnd: const Radius.circular(AppRadius.lg),
            bottomStart: Radius.circular(mine ? AppRadius.lg : 0),
            bottomEnd: Radius.circular(mine ? 0 : AppRadius.lg),
          ),
          border: failed ? Border.all(color: failedTone.border) : null,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (imageId.isNotEmpty)
              _ChatImage(
                key: Key('chatImage:$imageId'),
                orderId: orderId,
                imageId: imageId,
                service: service,
              ),
            if (text.isNotEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Text(text, style: TextStyle(color: foreground)),
              ),
            if (failed)
              FailedMessageRetry(
                key: Key('chatRetry:${message['createdAt']}'),
                color: failedTone.foreground,
                onRetry: onRetry,
              ),
          ],
        ),
      ),
    );
  }
}

/// A picture from the chat, loaded with the session; tap to see it large.
class _ChatImage extends StatefulWidget {
  const _ChatImage({
    super.key,
    required this.orderId,
    required this.imageId,
    required this.service,
  });

  final String orderId;
  final String imageId;
  final OrderChatService service;

  @override
  State<_ChatImage> createState() => _ChatImageState();
}

class _ChatImageState extends State<_ChatImage> {
  // Pictures never change: loaded once per screen.
  static final Map<String, Future<Uint8List>> _cache = {};
  late Future<Uint8List> _bytes;

  @override
  void initState() {
    super.initState();
    _bytes = _cache.putIfAbsent(
      widget.imageId,
      () => widget.service.image(widget.orderId, widget.imageId),
    );
  }

  void _retry() {
    _cache.remove(widget.imageId);
    setState(() {
      _bytes = _cache.putIfAbsent(
        widget.imageId,
        () => widget.service.image(widget.orderId, widget.imageId),
      );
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
      },
    );
  }
}

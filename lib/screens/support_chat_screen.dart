import 'package:flutter/material.dart';
import 'dart:async';
import '../services/date_format.dart';
import '../services/poll_gate.dart';
import '../services/support_chat_service.dart';
import '../services/socket_service.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';
import '../widgets/chat_picture.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/failed_message_retry.dart';
import '../services/app_features.dart';
import '../widgets/ui/feature_on.dart';

/// The owner's name on a support reply: { title, name }, or null.
Map<String, String>? supportSignatureOf(Map<String, dynamic> message) {
  final raw = message['signature'];
  if (raw is! Map) return null;
  final title = raw['title']?.toString().trim() ?? '';
  final name = raw['name']?.toString().trim() ?? '';
  if (title.isEmpty || name.isEmpty) return null;
  return {'title': title, 'name': name};
}

/// «سارة · موظفة دعم» (the owner's choice) or «ملاك · فريق الدعم» (a staff
/// account's own name).
String supportSignatureLabel(
  BuildContext context,
  Map<String, String> signature,
) {
  final title = signature['title']!;
  final chosen = title == 'موظف' || title == 'موظفة';
  return AppLocalization.get(
    context,
    chosen ? 'support_signature' : 'support_signature_staff',
  ).replaceAll('{name}', signature['name']!).replaceAll('{title}', title);
}

/// What a line says: with a picture, the words written with it (its `text`
/// is then for an app that cannot show pictures).
String supportLineWords(Map<String, dynamic> message) =>
    (message['imageId'] == null && message['picture'] == null
            ? message['text']
            : message['caption'])
        ?.toString() ??
    '';

class SupportChatScreen extends StatefulWidget {
  final String token;

  /// Replaced in tests; talks to the server otherwise.
  final ChatService? service;

  /// Replaced in tests; picks with the camera or gallery otherwise.
  final ChatImagePicker? pickImage;

  const SupportChatScreen({
    super.key,
    required this.token,
    this.service,
    this.pickImage,
  });

  @override
  State<SupportChatScreen> createState() => _SupportChatScreenState();
}

class _SupportChatScreenState extends State<SupportChatScreen> {
  final _textController = TextEditingController();
  final _scrollController = ScrollController();
  final List<Map<String, dynamic>> _messages = [];
  late final ChatService _service;
  bool _loading = true;
  // The history could not be loaded (not the same as "no messages yet").
  bool _loadFailed = false;
  StreamSubscription? _replySub;
  StreamSubscription? _readSub;
  Timer? _refreshTimer;
  final PollGate _poll = PollGate();

  @override
  void initState() {
    super.initState();
    _service = widget.service ?? ChatService(widget.token);
    _loadHistory();
    _markAdminRead();
    _refreshTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (_poll.shouldRun(context)) _refreshHistory();
    });
    _replySub = SocketService.instance.onSupportReply.listen((msg) {
      if (!mounted) return;
      setState(() => _messages.add(msg));
      _scrollToBottom();
      _markAdminRead();
    });
    // The support team opened the conversation: the user's ticks turn blue.
    _readSub = SocketService.instance.onSupportRead.listen((event) {
      if (!mounted || event['sender'] != 'user') return;
      setState(() {
        for (final m in _messages) {
          if (m['sender'] == 'user' && m['_id'] != null) m['read'] = true;
        }
      });
    });
  }

  @override
  void dispose() {
    _textController.dispose();
    _scrollController.dispose();
    _refreshTimer?.cancel();
    _replySub?.cancel();
    _readSub?.cancel();
    super.dispose();
  }

  Future<void> _loadHistory() async {
    if (!_loading || _loadFailed) {
      setState(() {
        _loading = true;
        _loadFailed = false;
      });
    }
    try {
      final list = await _service.getHistory();
      if (!mounted) return;
      setState(() {
        _messages
          ..clear()
          ..addAll(list);
        _loading = false;
      });
      _scrollToBottom();
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadFailed = true;
        });
      }
    }
  }

  Future<void> _refreshHistory() async {
    try {
      final list = await _service.getHistory();
      if (!mounted) return;

      final pending = _messages
          // Still sending, or failed (kept until sent again with a tap).
          .where(
            (message) =>
                message['pending'] == true || message['failed'] == true,
          )
          .toList();

      setState(() {
        _messages
          ..clear()
          ..addAll(list)
          ..addAll(pending);
      });
      _scrollToBottom();
      _markAdminRead();
    } catch (_) {}
  }

  Future<void> _markAdminRead() async {
    try {
      await _service.markAdminRead();
    } catch (_) {}
  }

  Future<void> _send() async {
    final text = _textController.text.trim();
    if (text.isEmpty) return;
    _textController.clear();
    await _sendLine(text);
  }

  /// A picture from the camera or the gallery, sent at once with whatever is
  /// typed in the box.
  Future<void> _sendPicture() async {
    final picked = await pickChatPicture(context, picker: widget.pickImage);
    if (picked == null || !mounted) return;
    final text = _textController.text.trim();
    _textController.clear();
    await _sendLine(text, picture: picked);
  }

  /// Sends a message that failed again, in its place at the end.
  void _retry(Map<String, dynamic> failed) {
    setState(() => _messages.remove(failed));
    _sendLine(
      supportLineWords(failed),
      picture: failed['picture'] as PickedChatImage?,
    );
  }

  Future<void> _sendLine(String text, {PickedChatImage? picture}) async {
    final local = <String, dynamic>{
      'sender': 'user',
      'text': text,
      if (picture != null) ...{'picture': picture, 'caption': text},
      'createdAt': DateTime.now().toIso8601String(),
      'pending': true,
    };
    setState(() => _messages.add(local));
    _scrollToBottom();

    try {
      final sent = picture == null
          ? await _service.sendMessage(text)
          : await _service.sendPicture(
              bytes: picture.bytes,
              name: picture.name,
              text: text,
              onProgress: (progress) {
                if (mounted) setState(() => local['progress'] = progress);
              },
            );
      if (!mounted) return;
      setState(() {
        final idx = _messages.indexOf(local);
        if (idx == -1) return;
        if (_messages.any((m) => m['_id'] != null && m['_id'] == sent['_id'])) {
          // Already here from the history read meanwhile.
          _messages.removeAt(idx);
        } else {
          _messages[idx] = Map<String, dynamic>.from(sent);
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        local.remove('pending');
        local['failed'] = true;
      });
      // Why the server refused the picture (its size, its kind).
      if (e is SupportPictureException && e.message.isNotEmpty) {
        AppFeedback.error(context, e.message);
      }
    }
  }

  /// A line's picture: the server's, or the one on its way with how much of
  /// it was sent.
  Widget? _pictureOf(Map<String, dynamic> message) {
    final imageId = message['imageId']?.toString() ?? '';
    if (imageId.isNotEmpty) {
      return ChatPicture(
        key: Key('supportImage:$imageId'),
        imageId: imageId,
        load: () => _service.image(imageId),
      );
    }
    final picture = message['picture'] as PickedChatImage?;
    if (picture == null) return null;
    final view = ChatPictureView(bytes: picture.bytes);
    if (message['pending'] != true) return view;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        view,
        const SizedBox(height: AppSpacing.xs),
        SizedBox(
          width: 220,
          child: LinearProgressIndicator(
            key: const Key('supportPictureProgress'),
            value: (message['progress'] as double?)?.clamp(0.0, 1.0),
            semanticsLabel: AppLocalization.get(
              context,
              'support_tick_sending',
            ),
          ),
        ),
      ],
    );
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 200),
          curve: Curves.easeOut,
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final failedTone = appToneStyle(context, AppTone.danger);

    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'contact_support')),
        centerTitle: true,
      ),
      body: Column(
        children: [
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _loadFailed && _messages.isEmpty
                ? AppErrorState(
                    message: AppLocalization.get(
                      context,
                      'support_history_failed',
                    ),
                    onRetry: _loadHistory,
                  )
                : _messages.isEmpty
                ? AppEmptyState(
                    icon: Icons.support_agent_outlined,
                    title: AppLocalization.get(context, 'support_start_title'),
                    message: AppLocalization.get(context, 'support_start_hint'),
                  )
                : ListView.builder(
                    controller: _scrollController,
                    padding: const EdgeInsets.all(16),
                    itemCount: _messages.length,
                    itemBuilder: (_, i) {
                      final m = _messages[i];
                      final isUser = m['sender'] == 'user';
                      final failed = m['failed'] == true;
                      final picture = _pictureOf(m);
                      final words = supportLineWords(m);
                      final bubbleColor = failed
                          ? failedTone.background
                          : (isUser
                                ? scheme.primary
                                : scheme.surfaceContainerHigh);
                      final textColor = failed
                          ? failedTone.foreground
                          : (isUser ? scheme.onPrimary : scheme.onSurface);
                      return Align(
                        alignment: isUser
                            ? AlignmentDirectional.centerEnd
                            : AlignmentDirectional.centerStart,
                        child: Container(
                          margin: const EdgeInsetsDirectional.only(
                            bottom: AppSpacing.sm,
                          ),
                          padding: const EdgeInsetsDirectional.symmetric(
                            horizontal: AppSpacing.md,
                            vertical: AppSpacing.sm,
                          ),
                          constraints: const BoxConstraints(maxWidth: 280),
                          decoration: BoxDecoration(
                            color: bubbleColor,
                            borderRadius: BorderRadiusDirectional.only(
                              topStart: Radius.circular(AppRadius.lg),
                              topEnd: Radius.circular(AppRadius.lg),
                              bottomStart: Radius.circular(
                                isUser ? AppRadius.lg : 0,
                              ),
                              bottomEnd: Radius.circular(
                                isUser ? 0 : AppRadius.lg,
                              ),
                            ),
                            border: failed
                                ? Border.all(color: failedTone.border)
                                : null,
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              // The owner's name on their reply
                              // (swifora_backend/src/services/supportSignature.js).
                              if (!isUser && supportSignatureOf(m) != null)
                                Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    bottom: AppSpacing.xs,
                                  ),
                                  child: Text(
                                    supportSignatureLabel(
                                      context,
                                      supportSignatureOf(m)!,
                                    ),
                                    key: Key('supportSignature:$i'),
                                    style: TextStyle(
                                      color: failed
                                          ? textColor
                                          : scheme.primary,
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                              ?picture,
                              if (picture != null && words.isNotEmpty)
                                const SizedBox(height: AppSpacing.xs),
                              if (picture == null || words.isNotEmpty)
                                Text(
                                  words,
                                  style: TextStyle(
                                    color: textColor,
                                    fontSize: 14,
                                  ),
                                ),
                              // Every line, sent or received: its day and time;
                              // the user's own lines also their ticks.
                              if (formatServerDate(
                                    m['createdAt'],
                                    withTime: true,
                                  ).isNotEmpty ||
                                  (isUser && !failed))
                                Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    top: AppSpacing.xs,
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        formatServerDate(
                                          m['createdAt'],
                                          withTime: true,
                                        ),
                                        key: Key('supportTime:$i'),
                                        style: TextStyle(
                                          color: textColor.withValues(
                                            alpha: 0.75,
                                          ),
                                          fontSize: 11,
                                        ),
                                      ),
                                      if (isUser && !failed) ...[
                                        const SizedBox(width: AppSpacing.xs),
                                        SupportTicks(
                                          key: Key('supportTicks:$i'),
                                          state: supportTickState(m),
                                          color: textColor.withValues(
                                            alpha: 0.75,
                                          ),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              if (failed)
                                FailedMessageRetry(
                                  key: Key('supportRetry:${m['createdAt']}'),
                                  color: failedTone.foreground,
                                  onRetry: () => _retry(m),
                                ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
          ),
          Container(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: AppSpacing.md,
              vertical: AppSpacing.sm,
            ),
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
              child: Row(
                children: [
                  FeatureOn(
                    AppFeature.pictures,
                    child: IconButton(
                      key: const Key('supportAttach'),
                      tooltip: AppLocalization.get(
                        context,
                        'order_chat_attach',
                      ),
                      onPressed: _sendPicture,
                      icon: const Icon(Icons.add_photo_alternate_outlined),
                    ),
                  ),
                  Expanded(
                    child: TextField(
                      controller: _textController,
                      decoration: InputDecoration(
                        hintText: AppLocalization.get(
                          context,
                          'support_message_hint',
                        ),
                        border: const OutlineInputBorder(
                          borderRadius: BorderRadius.all(Radius.circular(24)),
                        ),
                        contentPadding: EdgeInsets.symmetric(
                          horizontal: 16,
                          vertical: 10,
                        ),
                      ),
                      minLines: 1,
                      maxLines: 4,
                      // Same limit as the server (chat.js); the counter shows
                      // it before a long message is refused.
                      maxLength: 2000,
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) => _send(),
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  IconButton.filled(
                    tooltip: AppLocalization.get(context, 'send_message'),
                    onPressed: _send,
                    style: IconButton.styleFrom(
                      minimumSize: const Size(
                        AppSizes.minTouchTarget,
                        AppSizes.minTouchTarget,
                      ),
                      tapTargetSize: MaterialTapTargetSize.padded,
                    ),
                    icon: const Icon(Icons.send, size: 20),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Where a user's own support line is, like WhatsApp.
enum SupportTickState {
  /// Still on its way to the server.
  sending,

  /// It reached the support team (one tick).
  sent,

  /// The support team saw it (two blue ticks).
  seen,
}

SupportTickState supportTickState(Map<String, dynamic> message) {
  if (message['pending'] == true || message['_id'] == null) {
    return SupportTickState.sending;
  }
  return message['read'] == true
      ? SupportTickState.seen
      : SupportTickState.sent;
}

/// The ticks under a user's line: a clock while sending, one tick sent, two
/// blue ticks seen. [color] is the bubble's text color, for the first two.
class SupportTicks extends StatelessWidget {
  const SupportTicks({super.key, required this.state, required this.color});

  final SupportTickState state;
  final Color color;

  /// WhatsApp's "seen" blue, bright enough on the teal bubble in both modes.
  static const seenBlue = Color(0xFF53BDEB);

  @override
  Widget build(BuildContext context) {
    final (icon, tint, label) = switch (state) {
      SupportTickState.sending => (
        Icons.schedule,
        color,
        'support_tick_sending',
      ),
      SupportTickState.sent => (Icons.done, color, 'support_tick_sent'),
      SupportTickState.seen => (Icons.done_all, seenBlue, 'support_tick_seen'),
    };
    return Semantics(
      label: AppLocalization.get(context, label),
      child: ExcludeSemantics(child: Icon(icon, size: 16, color: tint)),
    );
  }
}

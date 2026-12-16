import 'package:flutter/material.dart';
import 'dart:async';
import '../services/date_format.dart';
import '../services/poll_gate.dart';
import '../services/support_chat_service.dart';
import '../services/socket_service.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/ui/failed_message_retry.dart';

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

class SupportChatScreen extends StatefulWidget {
  final String token;
  const SupportChatScreen({super.key, required this.token});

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
  Timer? _refreshTimer;
  final PollGate _poll = PollGate();

  @override
  void initState() {
    super.initState();
    _service = ChatService(widget.token);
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
  }

  @override
  void dispose() {
    _textController.dispose();
    _scrollController.dispose();
    _refreshTimer?.cancel();
    _replySub?.cancel();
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
    await _sendText(text);
  }

  /// Sends a message that failed again, in its place at the end.
  void _retry(Map<String, dynamic> failed) {
    setState(() => _messages.remove(failed));
    _sendText(failed['text']?.toString() ?? '');
  }

  Future<void> _sendText(String text) async {
    setState(
      () => _messages.add({
        'sender': 'user',
        'text': text,
        'createdAt': DateTime.now().toIso8601String(),
        'pending': true,
      }),
    );
    _scrollToBottom();

    try {
      final sent = await _service.sendMessage(text);
      if (!mounted) return;
      setState(() {
        final idx = _messages.indexWhere(
          (m) => m['pending'] == true && m['text'] == text,
        );
        if (idx != -1) {
          _messages[idx] = Map<String, dynamic>.from(sent);
        }
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        final idx = _messages.indexWhere(
          (m) => m['pending'] == true && m['text'] == text,
        );
        if (idx != -1) {
          _messages[idx].remove('pending');
          _messages[idx]['failed'] = true;
        }
      });
    }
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
                              Text(
                                m['text'] ?? '',
                                style: TextStyle(
                                  color: textColor,
                                  fontSize: 14,
                                ),
                              ),
                              // Every line, sent or received: its day and time.
                              if (formatServerDate(
                                m['createdAt'],
                                withTime: true,
                              ).isNotEmpty)
                                Padding(
                                  padding: const EdgeInsetsDirectional.only(
                                    top: AppSpacing.xs,
                                  ),
                                  child: Text(
                                    formatServerDate(
                                      m['createdAt'],
                                      withTime: true,
                                    ),
                                    key: Key('supportTime:$i'),
                                    style: TextStyle(
                                      color: textColor.withValues(alpha: 0.75),
                                      fontSize: 11,
                                    ),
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

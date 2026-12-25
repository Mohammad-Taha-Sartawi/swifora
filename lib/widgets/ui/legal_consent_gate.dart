import 'dart:async';

import 'package:flutter/material.dart';

import '../../screens/legal_document_screen.dart';
import '../../services/legal_consent_service.dart';
import '../../services/localization_service.dart';
import '../../services/socket_service.dart';
import '../../services/theme_service.dart';
import 'app_button_loading_indicator.dart';
import 'app_tone.dart';
import 'legal_consent_dialog.dart';

/// The new terms above the whole app, for an account the owner asks to accept
/// them (services/legal_consent_service.dart). «مش هلأ» closes the window and
/// leaves a line at the top that opens it again: he can finish what he has.
/// [token]: of the signed-in account, null when nobody is.
class LegalConsentGate extends StatefulWidget {
  const LegalConsentGate({
    super.key,
    required this.token,
    required this.child,
    this.service,
  });

  final String? token;
  final Widget child;
  final LegalConsentService? service;

  @override
  State<LegalConsentGate> createState() => _LegalConsentGateState();
}

class _LegalConsentGateState extends State<LegalConsentGate>
    with WidgetsBindingObserver {
  late final LegalConsentService _service =
      widget.service ?? LegalConsentService.instance;
  final _subs = <StreamSubscription<void>>[];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final socket = SocketService.instance;
    for (final signal in [socket.onLegalChanged, socket.onConnected]) {
      _subs.add(signal.listen((_) => unawaited(_service.refresh())));
    }
    _service.open.addListener(_opened);
    _sendSession();
  }

  @override
  void didUpdateWidget(LegalConsentGate oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.token != widget.token) _sendSession();
  }

  /// After the frame: it changes what this widget itself listens to.
  void _sendSession() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (mounted) _service.setSession(widget.token);
  });

  void _opened() {
    if (_service.open.value) FocusManager.instance.primaryFocus?.unfocus();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_service.refresh());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _service.open.removeListener(_opened);
    for (final sub in _subs) {
      sub.cancel();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([_service.pending, _service.open]),
    // The app is always at the same place in the tree, so it keeps its state
    // when the line or the window comes and goes.
    child: widget.child,
    builder: (context, child) {
      final open = _service.open.value;
      final line = !open && _service.pending.value.isNotEmpty;
      return Stack(
        fit: StackFit.expand,
        children: [
          Column(
            children: [
              line
                  ? _LegalConsentLine(onTap: _service.showAgain)
                  : const SizedBox.shrink(),
              Expanded(
                child: MediaQuery.removePadding(
                  context: context,
                  removeTop: line,
                  child: ExcludeFocus(excluding: open, child: child!),
                ),
              ),
            ],
          ),
          if (open) BlockSemantics(child: _LegalConsentWindow(_service)),
        ],
      );
    },
  );
}

class _LegalConsentLine extends StatelessWidget {
  const _LegalConsentLine({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tone = appToneStyle(context, AppTone.warning);
    return Material(
      color: Theme.of(context).colorScheme.surface,
      child: Ink(
        color: tone.background,
        child: InkWell(
          key: const Key('legalConsentLine'),
          onTap: onTap,
          child: SafeArea(
            bottom: false,
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.lg,
                vertical: AppSpacing.md,
              ),
              child: Row(
                children: [
                  Icon(Icons.description_outlined, color: tone.foreground),
                  const SizedBox(width: AppSpacing.md),
                  Expanded(
                    child: Text(
                      AppLocalization.get(context, 'legal_consent_line'),
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: tone.foreground,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _LegalConsentWindow extends StatefulWidget {
  const _LegalConsentWindow(this.service);

  final LegalConsentService service;

  @override
  State<_LegalConsentWindow> createState() => _LegalConsentWindowState();
}

class _LegalConsentWindowState extends State<_LegalConsentWindow> {
  bool _sending = false;
  bool _failed = false;

  Future<void> _accept() async {
    setState(() {
      _sending = true;
      _failed = false;
    });
    final saved = await widget.service.accept();
    if (!mounted) return;
    setState(() {
      _sending = false;
      _failed = !saved;
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    String words(String key) => AppLocalization.get(context, key);
    return Material(
      key: const Key('legalConsentWindow'),
      color: theme.colorScheme.surface,
      child: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: SingleChildScrollView(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Semantics(
                            header: true,
                            child: Text(
                              words('legal_consent_title'),
                              style: theme.textTheme.headlineSmall?.copyWith(
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                          const SizedBox(height: AppSpacing.sm),
                          Text(
                            words('legal_consent_note'),
                            style: theme.textTheme.bodyMedium?.copyWith(
                              color: theme.colorScheme.onSurfaceVariant,
                              height: 1.6,
                            ),
                          ),
                          for (final text in widget.service.pending.value) ...[
                            const SizedBox(height: AppSpacing.xl),
                            Text(
                              words(LegalDocumentScreen.titleKeyFor(text.key)),
                              style: theme.textTheme.titleLarge,
                            ),
                            const SizedBox(height: AppSpacing.sm),
                            SizedBox(
                              width: double.infinity,
                              child: Text(
                                text.content,
                                textDirection: legalTextDirection(text.content),
                                style: theme.textTheme.bodyMedium?.copyWith(
                                  height: 1.8,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                  if (_failed)
                    Padding(
                      padding: const EdgeInsets.only(top: AppSpacing.md),
                      child: Semantics(
                        liveRegion: true,
                        child: Text(
                          words('legal_consent_failed'),
                          key: const Key('legalConsentFailed'),
                          textAlign: TextAlign.center,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            color: theme.colorScheme.error,
                          ),
                        ),
                      ),
                    ),
                  const SizedBox(height: AppSpacing.md),
                  ElevatedButton(
                    key: const Key('legalConsentAccept'),
                    onPressed: _sending ? null : _accept,
                    child: _sending
                        ? const AppButtonLoadingIndicator()
                        : Text(words('agree')),
                  ),
                  TextButton(
                    key: const Key('legalConsentLater'),
                    onPressed: _sending ? null : widget.service.later,
                    child: Text(words('legal_consent_later')),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

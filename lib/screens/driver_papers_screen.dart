import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../services/date_format.dart';
import '../services/driver_papers_service.dart';
import '../services/error_text.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';
import '../widgets/chat_picture.dart';
import '../widgets/ui/app_feedback.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_status_chip.dart';
import '../widgets/ui/app_tone.dart';

/// Larger than a chat picture, so what is written on the paper is readable,
/// and well under the server's 5 MB.
Future<PickedChatImage?> _pickPaper(ImageSource source) async {
  final file = await ImagePicker().pickImage(
    source: source,
    maxWidth: 2400,
    maxHeight: 2400,
    imageQuality: 85,
  );
  if (file == null) return null;
  return (bytes: await file.readAsBytes(), name: file.name);
}

/// «وثائقي» (owner 2026-12-24): the driver sends the pictures of his papers,
/// sees which arrived, and the team's last day for the missing ones. Open to
/// him also when new orders are stopped for them.
class DriverPapersScreen extends StatefulWidget {
  const DriverPapersScreen({
    super.key,
    required this.token,
    this.service,
    this.picker,
  });

  final String token;

  /// Tests pass their own.
  final DriverPapersService? service;
  final ChatImagePicker? picker;

  @override
  State<DriverPapersScreen> createState() => _DriverPapersScreenState();
}

class _DriverPapersScreenState extends State<DriverPapersScreen> {
  late final DriverPapersService _service =
      widget.service ?? DriverPapersService();
  DriverPapers? _papers;
  String? _error;

  /// The kind being sent now; one at a time.
  String? _sending;

  static const _icons = {
    'driver_license': Icons.badge_outlined,
    'identity_document': Icons.perm_identity,
    'vehicle_license': Icons.directions_car_outlined,
    'personal_photo': Icons.account_circle_outlined,
  };

  @override
  void initState() {
    super.initState();
    _load();
  }

  String _t(String key) => AppLocalization.get(context, key);

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final papers = await _service.load(widget.token);
      if (mounted) setState(() => _papers = papers);
    } catch (error) {
      if (mounted) setState(() => _error = ErrorText.of(error));
    }
  }

  Future<void> _send(DriverPaper paper) async {
    final picked = await pickChatPicture(
      context,
      picker: widget.picker ?? _pickPaper,
    );
    if (picked == null || !mounted || _sending != null) return;
    setState(() => _sending = paper.kind);
    try {
      final papers = await _service.send(
        widget.token,
        paper.kind,
        picked.bytes,
      );
      if (!mounted) return;
      setState(() => _papers = papers);
      AppFeedback.success(context, _t('papers_sent'));
    } catch (error) {
      if (mounted) AppFeedback.error(context, ErrorText.of(error));
    } finally {
      if (mounted) setState(() => _sending = null);
    }
  }

  void _show(MyPaper paper) {
    // Read again each time: a picture of an ID is not kept on the phone.
    final picture = _service.picture(widget.token, paper.id);
    showDialog<void>(
      context: context,
      builder: (_) => Dialog(
        insetPadding: const EdgeInsets.all(12),
        child: FutureBuilder<Uint8List>(
          future: picture,
          builder: (context, snapshot) {
            final bytes = snapshot.data;
            if (bytes != null) {
              return InteractiveViewer(child: Image.memory(bytes));
            }
            return SizedBox(
              height: 180,
              child: Center(
                child: snapshot.hasError
                    ? Text(ErrorText.of(snapshot.error!))
                    : const CircularProgressIndicator(),
              ),
            );
          },
        ),
      ),
    );
  }

  String _name(DriverPaper paper) => switch (paper.kind) {
    'driver_license' ||
    'identity_document' ||
    'vehicle_license' ||
    'personal_photo' ||
    'other' => _t('papers_kind_${paper.kind}'),
    _ => paper.label,
  };

  @override
  Widget build(BuildContext context) {
    final papers = _papers;
    return Scaffold(
      appBar: AppBar(title: Text(_t('papers_title'))),
      body: SafeArea(
        child: papers == null
            ? _error == null
                  ? const Center(child: CircularProgressIndicator())
                  : AppErrorState(message: _error!, onRetry: _load)
            : RefreshIndicator(
                onRefresh: _load,
                child: ListView(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  children: [
                    if (papers.due case final due?) ...[
                      _DueNote(
                        due: due,
                        names: [
                          for (final paper in papers.papers)
                            if (due.missing.contains(paper.kind)) _name(paper),
                        ],
                      ),
                      const SizedBox(height: AppSpacing.md),
                    ],
                    Text(
                      _t('papers_note'),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                    const SizedBox(height: AppSpacing.md),
                    for (final paper in papers.papers) _card(context, paper),
                  ],
                ),
              ),
      ),
    );
  }

  Widget _card(BuildContext context, DriverPaper paper) {
    final theme = Theme.of(context);
    final other = paper.kind == 'other';
    final (label, tone, icon) = switch (paper.state) {
      PaperState.arrived => (
        'papers_arrived',
        AppTone.success,
        Icons.check_circle_outline,
      ),
      PaperState.expired => (
        'papers_expired',
        AppTone.danger,
        Icons.event_busy_outlined,
      ),
      // One nobody asks for is not «ناقصة».
      PaperState.missing =>
        paper.required
            ? ('papers_missing', AppTone.warning, Icons.error_outline)
            : ('papers_optional', AppTone.neutral, Icons.remove_circle_outline),
    };
    return Card(
      key: Key('paper_${paper.kind}'),
      margin: const EdgeInsets.only(bottom: AppSpacing.md),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(_icons[paper.kind] ?? Icons.description_outlined),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    _name(paper),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            Wrap(
              spacing: AppSpacing.sm,
              runSpacing: AppSpacing.xs,
              children: [
                if (!other || paper.state == PaperState.arrived)
                  AppStatusChip(label: _t(label), tone: tone, icon: icon),
                if (paper.required)
                  AppStatusChip(
                    label: _t('papers_required'),
                    tone: AppTone.primary,
                  ),
              ],
            ),
            for (final mine in paper.mine)
              Row(
                children: [
                  Expanded(
                    child: Text(
                      _t('papers_sent_at').replaceFirst(
                        '{date}',
                        mine.uploadedAt == null
                            ? ''
                            : formatDisplayDate(mine.uploadedAt!),
                      ),
                      style: theme.textTheme.bodySmall,
                    ),
                  ),
                  if (mine.isPicture)
                    TextButton.icon(
                      key: Key('paperShow_${mine.id}'),
                      onPressed: () => _show(mine),
                      icon: const Icon(Icons.visibility_outlined),
                      label: Text(_t('papers_show')),
                    ),
                ],
              ),
            const SizedBox(height: AppSpacing.sm),
            SizedBox(
              width: double.infinity,
              child: OutlinedButton.icon(
                key: Key('paperSend_${paper.kind}'),
                onPressed: _sending == null ? () => _send(paper) : null,
                icon: _sending == paper.kind
                    ? const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.photo_camera_outlined),
                label: Text(
                  _t(
                    paper.mine.isNotEmpty && !other
                        ? 'papers_replace'
                        : 'papers_send',
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The last day, or that new orders stopped, with what is missing.
class _DueNote extends StatelessWidget {
  const _DueNote({required this.due, required this.names});

  final PapersDue due;
  final List<String> names;

  @override
  Widget build(BuildContext context) {
    final style = appToneStyle(
      context,
      due.frozen ? AppTone.danger : AppTone.warning,
    );
    return Container(
      key: const Key('papersDueNote'),
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: style.background,
        border: Border.all(color: style.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Text(
        [
          AppLocalization.get(
            context,
            due.frozen ? 'papers_due_frozen' : 'papers_due_day',
          ).replaceFirst('{date}', due.dayText),
          if (names.isNotEmpty)
            AppLocalization.get(
              context,
              'papers_due_missing',
            ).replaceFirst('{names}', names.join(' - ')),
        ].join('\n'),
        style: TextStyle(color: style.foreground, fontWeight: FontWeight.w700),
      ),
    );
  }
}

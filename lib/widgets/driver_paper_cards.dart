import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../services/date_format.dart';
import '../services/driver_papers_service.dart';
import '../services/error_text.dart';
import '../services/localization_service.dart';
import '../services/theme_service.dart';
import 'chat_picture.dart';
import 'ui/app_feedback.dart';
import 'ui/app_status_chip.dart';
import 'ui/app_tone.dart';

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

/// Papers sent one by one, straight into the driver's file (2026-12-24): now
/// his personal photo and any other paper; all of them with a server from
/// before the vehicle went with its papers.
class DriverPaperCards extends StatefulWidget {
  const DriverPaperCards({
    super.key,
    required this.token,
    required this.service,
    required this.papers,
    required this.onChanged,
    this.picker,
  });

  final String token;
  final DriverPapersService service;
  final List<DriverPaper> papers;

  /// The page as it is after a paper arrived.
  final ValueChanged<DriverPapers> onChanged;

  /// Tests pass their own.
  final ChatImagePicker? picker;

  @override
  State<DriverPaperCards> createState() => _DriverPaperCardsState();
}

class _DriverPaperCardsState extends State<DriverPaperCards> {
  /// The kind being sent now; one at a time.
  String? _sending;

  static const _icons = {
    'driver_license': Icons.badge_outlined,
    'identity_document': Icons.perm_identity,
    'vehicle_license': Icons.directions_car_outlined,
    'personal_photo': Icons.account_circle_outlined,
  };

  String _t(String key) => AppLocalization.get(context, key);

  Future<void> _send(DriverPaper paper) async {
    final picked = await pickChatPicture(
      context,
      picker: widget.picker ?? _pickPaper,
    );
    if (picked == null || !mounted || _sending != null) return;
    setState(() => _sending = paper.kind);
    try {
      final papers = await widget.service.send(
        widget.token,
        paper.kind,
        picked.bytes,
      );
      if (!mounted) return;
      widget.onChanged(papers);
      AppFeedback.success(context, _t('papers_sent'));
    } catch (error) {
      if (mounted) AppFeedback.error(context, ErrorText.of(error));
    } finally {
      if (mounted) setState(() => _sending = null);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Text(_t('papers_note'), style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: AppSpacing.md),
      for (final paper in widget.papers) _card(context, paper),
    ],
  );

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
                    paperKindName(context, paper.kind, fallback: paper.label),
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
                      onPressed: () => showMyPaper(
                        context,
                        widget.service.picture(widget.token, mine.id),
                      ),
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

/// The name of a kind of paper, [fallback] for one the app has no words for.
String paperKindName(
  BuildContext context,
  String kind, {
  String fallback = '',
}) => switch (kind) {
  'driver_license' ||
  'identity_document' ||
  'vehicle_license' ||
  'personal_photo' ||
  'other' => AppLocalization.get(context, 'papers_kind_$kind'),
  _ => fallback,
};

/// One he sent, large. Read again each time ([picture]): a picture of an ID
/// is not kept on the phone.
void showMyPaper(BuildContext context, Future<Uint8List> picture) {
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
                  ? Padding(
                      padding: const EdgeInsets.all(AppSpacing.lg),
                      child: Text(ErrorText.of(snapshot.error!)),
                    )
                  : const CircularProgressIndicator(),
            ),
          );
        },
      ),
    ),
  );
}

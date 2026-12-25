import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';

import '../services/date_format.dart';
import '../services/driver_papers_service.dart';
import '../services/error_text.dart';
import '../services/localization_service.dart';
import '../services/papers_draft.dart';
import '../services/responsive.dart';
import '../services/socket_service.dart';
import '../services/theme_service.dart';
import '../services/vehicle_papers.dart';
import '../widgets/chat_picture.dart';
import '../widgets/driver_paper_cards.dart';
import '../widgets/missing_fields.dart';
import '../widgets/ui/app_confirm_dialog.dart';
import '../widgets/ui/app_state_views.dart';
import '../widgets/ui/app_tone.dart';
import '../widgets/vehicle_papers_form.dart';

/// What the page shows.
enum _View {
  /// «شو مركبتك؟», then the pictures.
  vehicle,
  pictures,

  /// Where what he sent stands.
  status,

  /// His personal photo and any other paper.
  others,
}

/// «وثائقي» (the owner, 2026-12-25): the driver chooses his vehicle himself
/// and sends its papers in one go, the team accepts or refuses, and he sees
/// which. Open to him also when new orders are stopped for them. Until the
/// team decides nothing changes in his work.
class DriverPapersScreen extends StatefulWidget {
  const DriverPapersScreen({
    super.key,
    required this.token,
    this.service,
    this.camera = const PapersCamera(),
    this.picker,
  });

  final String token;

  /// Tests pass their own.
  final DriverPapersService? service;
  final PapersCamera camera;

  /// The same, for the papers sent one by one.
  final ChatImagePicker? picker;

  @override
  State<DriverPapersScreen> createState() => _DriverPapersScreenState();
}

class _DriverPapersScreenState extends State<DriverPapersScreen>
    with WidgetsBindingObserver {
  late final DriverPapersService _service =
      widget.service ?? DriverPapersService();
  late final PapersDraft _draft = PapersDraft(
    scope: PapersDraft.driver,
    camera: widget.camera,
  );
  final _form = GlobalKey<FormState>();
  final _scroll = ScrollController();
  final List<StreamSubscription<Object?>> _live = [];

  DriverPapers? _papers;
  String? _error;
  _View _view = _View.status;

  /// How much of it went out, while it is being sent.
  double? _sent;
  CancelToken? _sending;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // The team decided, or a day for the papers began or ended.
    _live.addAll([
      SocketService.instance.onProviderProfileUpdated.listen((_) => _refresh()),
      SocketService.instance.onNotificationNew.listen((notice) {
        if (isPapersNotice(notice)) _refresh();
      }),
    ]);
    unawaited(_open());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    for (final subscription in _live) {
      subscription.cancel();
    }
    // Signed out, or left: what is on its way is not finished behind him.
    _sending?.cancel();
    _scroll.dispose();
    _draft.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  String _t(String key) => AppLocalization.get(context, key);

  List<VehicleChoice> get _choices => _papers?.choices ?? const [];

  // ---- Reading ------------------------------------------------------------

  /// The page, with what he had begun before the app was closed behind the
  /// camera.
  Future<void> _open() async {
    await _draft.restore();
    if (mounted) await _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final papers = await _service.load(widget.token);
      if (mounted) setState(() => _take(papers));
    } catch (error) {
      if (mounted) setState(() => _error = ErrorText.of(error));
    }
  }

  /// The same by itself: what he sees stays when it fails, and so does the
  /// form he is filling.
  Future<void> _refresh() async {
    if (_papers == null || _sending != null) return;
    try {
      final papers = await _service.load(widget.token);
      if (!mounted || _sending != null) return;
      setState(() => _begun ? _papers = papers : _take(papers));
    } catch (_) {}
  }

  /// He is choosing or photographing something.
  bool get _begun =>
      (_view == _View.vehicle || _view == _View.pictures) &&
      (_draft.hasPictures || _view == _View.pictures || _changing);

  /// He pressed «غيّر» or «صوّر من جديد»: back leads to the status.
  bool _changing = false;

  void _take(DriverPapers papers) {
    _papers = papers;
    if (_view == _View.others) return;
    if (_draft.hasPictures && papers.choices.isNotEmpty) {
      // From before the app was closed: he goes on from there.
      _changing = papers.state != PapersState.missing;
      _view = _draft.waysIn(papers.choices).isEmpty
          ? _View.vehicle
          : _View.pictures;
      return;
    }
    _changing = false;
    if (papers.state == PapersState.missing) {
      _view = _View.vehicle;
      _draft.startFrom(vehicleType: papers.vehicleType);
    } else {
      _view = _View.status;
    }
  }

  // ---- Moving -------------------------------------------------------------

  void _show(_View view) {
    // A list of what was missing on the page before is of no use here.
    ScaffoldMessenger.maybeOf(context)?.clearSnackBars();
    setState(() => _view = view);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _scroll.hasClients) _scroll.jumpTo(0);
    });
  }

  /// Where the page opens for him.
  void _showCurrent() {
    _show(_View.status);
    setState(() => _take(_papers!));
  }

  /// «صوّر من جديد» and «بدّل»: from what he sent, or what his file says. The
  /// licence's day only from what still waits: in what was refused it may be
  /// the very thing that was wrong.
  void _change(_View first) {
    final papers = _papers!;
    final sent = papers.state == PapersState.complete
        ? null
        : papers.submission;
    final day = papers.state == PapersState.waiting
        ? DateTime.tryParse(sent?.licenceDay ?? '')
        : null;
    final now = palestineNow();
    _draft.startFrom(
      vehicleType: sent?.vehicleType ?? papers.vehicleType,
      way: sent?.way ?? '',
      // One that is over by now is asked for again.
      day: day == null || day.isBefore(DateTime(now.year, now.month, now.day))
          ? ''
          : sent!.licenceDay,
    );
    _changing = true;
    _show(_draft.waysIn(papers.choices).isEmpty ? _View.vehicle : first);
  }

  void _next() {
    if (showMissingFields(context, _form.currentState!.validateGranularly())) {
      return;
    }
    _show(_View.pictures);
  }

  bool get _mayLeave =>
      _papers == null ||
      _view == _View.status ||
      (_view == _View.vehicle && !_changing && !_draft.hasPictures);

  Future<void> _back() async {
    switch (_view) {
      case _View.others:
        _showCurrent();
      case _View.pictures when _sending == null:
        _show(_View.vehicle);
      case _View.vehicle when _changing && !_draft.hasPictures:
        unawaited(_draft.clear());
        _showCurrent();
      default:
        // Pictures not sent yet, or on their way.
        final leave = await showAppConfirmDialog(
          context,
          title: _t('leave_form_title'),
          message: _t(
            _sending == null ? 'papers_leave_body' : 'papers_leave_sending',
          ),
          confirmLabel: _t('leave_form_leave'),
          cancelLabel: _t('leave_form_stay'),
          destructive: true,
        );
        if (!leave || !mounted) return;
        // It may have arrived while he was asked.
        if (_view == _View.status) return;
        _sending?.cancel();
        unawaited(_draft.clear());
        if (_changing) {
          _showCurrent();
        } else {
          Navigator.pop(context);
        }
    }
  }

  // ---- Sending ------------------------------------------------------------

  Future<void> _send() async {
    // A second press while it is on its way.
    if (_sending != null) return;
    if (showMissingFields(context, _form.currentState!.validateGranularly())) {
      return;
    }
    final cancel = CancelToken();
    _draft.setProblem('');
    setState(() {
      _sending = cancel;
      _sent = 0;
    });
    try {
      final papers = await _service.submit(
        widget.token,
        _draft.papersIn(_choices),
        cancel: cancel,
        onProgress: (value) {
          if (mounted && _sending == cancel) setState(() => _sent = value);
        },
      );
      if (!mounted) return;
      _changing = false;
      _papers = papers;
      _show(_View.status);
      unawaited(_draft.clear());
    } catch (error) {
      if (!mounted || cancel.isCancelled) return;
      final answer = error is DioException ? error.response?.data : null;
      final code = answer is Map ? answer['code'] : null;
      _draft.setProblem(
        ErrorText.of(error),
        part: answer is Map
            ? VehiclePapers.problemPart(code, answer['part'])
            : '',
      );
      // The team decided or asked for more in the same moment: what it asks
      // for now, with his pictures as they are.
      if (code == 'PAPERS_CHANGED') {
        _sending = null;
        await _refresh();
      }
    } finally {
      if (mounted) {
        setState(() {
          _sending = null;
          _sent = null;
        });
      }
    }
  }

  // ---- The page -----------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final papers = _papers;
    // A server from before: the papers go one by one, as they did.
    final before = papers != null && papers.choices.isEmpty;
    final title = switch (_view) {
      _View.vehicle when papers != null && !before => 'papers_fill_title',
      _View.pictures => 'papers_pictures_title',
      _View.others => 'papers_others_title',
      _ => 'papers_title',
    };
    return PopScope(
      canPop: _mayLeave || before,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_back());
      },
      child: Scaffold(
        appBar: AppBar(title: Text(_t(title))),
        body: SafeArea(
          child: papers == null
              ? _error == null
                    ? const Center(child: CircularProgressIndicator())
                    : AppErrorState(message: _error!, onRetry: _load)
              : _page(
                  before
                      ? _beforeBody(papers)
                      : switch (_view) {
                          _View.vehicle => _vehicleBody(papers),
                          _View.pictures => _picturesBody(papers),
                          _View.status => _statusBody(papers),
                          _View.others => _othersBody(papers),
                        },
                  before ? null : _action(papers),
                ),
        ),
      ),
    );
  }

  /// Scrolls, with the page's one button always in sight under it.
  Widget _page(List<Widget> children, Widget? action) => Center(
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: AppSizes.authMaxWidth),
      child: Column(
        children: [
          Expanded(
            child: RefreshIndicator(
              onRefresh: _refresh,
              child: SingleChildScrollView(
                controller: _scroll,
                physics: const AlwaysScrollableScrollPhysics(),
                padding: Responsive.pageInsets(context),
                child: Form(
                  key: _form,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: children,
                  ),
                ),
              ),
            ),
          ),
          if (action != null)
            Padding(
              padding: EdgeInsets.symmetric(
                horizontal: Responsive.paddingHorizontal(context),
                vertical: AppSpacing.md,
              ),
              child: SizedBox(width: double.infinity, child: action),
            ),
        ],
      ),
    ),
  );

  Widget? _action(DriverPapers papers) {
    switch (_view) {
      case _View.others:
        return null;
      case _View.vehicle:
        return ElevatedButton(
          key: const Key('papersNext'),
          onPressed: _next,
          child: Text(_t('signup_next')),
        );
      case _View.pictures:
        return ListenableBuilder(
          listenable: _draft,
          builder: (context, _) => Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_sent case final sent?) ...[
                PapersProgress(value: sent),
                const SizedBox(height: AppSpacing.md),
              ] else if (_draft.problem.isNotEmpty) ...[
                // Large words must leave room for the pictures.
                ConstrainedBox(
                  constraints: BoxConstraints(
                    maxHeight: MediaQuery.sizeOf(context).height * 0.3,
                  ),
                  child: SingleChildScrollView(
                    child: _Note(
                      key: const Key('papersProblem'),
                      icon: Icons.error_outline,
                      tone: AppTone.danger,
                      text: '${_draft.problem}\n${_t('papers_kept')}',
                    ),
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
              ],
              ElevatedButton(
                key: const Key('papersSubmit'),
                onPressed: _sending == null ? _send : null,
                child: Text(
                  _t(
                    _draft.problem.isEmpty
                        ? 'papers_submit'
                        : 'papers_submit_again',
                  ),
                ),
              ),
            ],
          ),
        );
      case _View.status:
        return switch (papers.state) {
          PapersState.refused => ElevatedButton.icon(
            key: const Key('papersAgain'),
            onPressed: () => _change(_View.pictures),
            icon: const Icon(Icons.photo_camera),
            label: Text(_t('papers_again')),
          ),
          PapersState.waiting => OutlinedButton(
            key: const Key('papersReplace'),
            onPressed: () => _change(_View.vehicle),
            child: Text(_t('papers_change_sent')),
          ),
          _ when papers.licenceOver || _licenceSoon(papers) =>
            ElevatedButton.icon(
              key: const Key('papersNewLicence'),
              onPressed: () => _change(_View.pictures),
              icon: const Icon(Icons.photo_camera),
              label: Text(_t('papers_licence_send')),
            ),
          _ => OutlinedButton(
            key: const Key('papersChange'),
            onPressed: () => _change(_View.vehicle),
            child: Text(_t('papers_change')),
          ),
        };
    }
  }

  /// The licence of his file is good, and ends within a month.
  bool _licenceSoon(DriverPapers papers) {
    final day = DateTime.tryParse(papers.licenceDay);
    if (day == null || papers.licenceOver) return false;
    final now = palestineNow();
    return DateTime.utc(
          day.year,
          day.month,
          day.day,
        ).difference(DateTime.utc(now.year, now.month, now.day)).inDays <=
        30;
  }

  /// What stops him or will: his licence that ran out, or the team's day.
  List<Widget> _dueNote(DriverPapers papers) {
    if (papers.licenceOver && papers.state != PapersState.waiting) {
      return [
        _Note(
          key: const Key('papersLicenceOver'),
          icon: Icons.event_busy,
          tone: AppTone.danger,
          text: _t(
            'papers_licence_over',
          ).replaceFirst('{date}', formatServerDate(papers.licenceDay)),
        ),
        const SizedBox(height: AppSpacing.lg),
      ];
    }
    final due = papers.due;
    // While what he sent waits, nothing is asked of him.
    if (due == null || papers.state == PapersState.waiting) return const [];
    return [
      _Note(
        key: const Key('papersDueNote'),
        icon: Icons.event,
        tone: due.frozen ? AppTone.danger : AppTone.warning,
        text: _t(
          due.frozen ? 'papers_due_frozen' : 'papers_due_until',
        ).replaceFirst('{date}', due.dayText),
      ),
      const SizedBox(height: AppSpacing.lg),
    ];
  }

  List<Widget> _vehicleBody(DriverPapers papers) => [
    if (!_changing) ...[
      ..._dueNote(papers),
      // His vehicle is known and a paper of it is not there: which.
      if (papers.missing.isNotEmpty &&
          !papers.missing.contains('vehicle_type')) ...[
        _Note(
          key: const Key('papersMissingNote'),
          icon: Icons.folder_off_outlined,
          tone: AppTone.info,
          text: _t('papers_due_missing').replaceFirst(
            '{names}',
            papers.missing.map((kind) => _t('papers_owed_$kind')).join(' - '),
          ),
        ),
        const SizedBox(height: AppSpacing.lg),
      ],
    ],
    VehiclePicker(draft: _draft, choices: _choices),
    if (!_changing) _othersLink(),
  ];

  List<Widget> _picturesBody(DriverPapers papers) => [
    // The pictures go to the team as they are once he presses the button.
    PapersPicker(draft: _draft, choices: _choices, enabled: _sending == null),
  ];

  List<Widget> _statusBody(DriverPapers papers) => switch (papers.state) {
    PapersState.waiting => _waitingBody(papers),
    PapersState.refused => _refusedBody(papers),
    _ => _completeBody(papers),
  };

  List<Widget> _waitingBody(DriverPapers papers) {
    final sent = papers.submission;
    return [
      _Hero(
        icon: Icons.hourglass_bottom,
        tone: AppTone.primary,
        title: _t('papers_waiting_title'),
        text: _t('papers_waiting_text'),
      ),
      _Note(
        icon: papers.licenceOver
            ? Icons.event_busy
            : Icons.notifications_active,
        tone: papers.licenceOver ? AppTone.warning : AppTone.info,
        text: _t(
          papers.licenceOver
              ? 'papers_licence_over_waiting'
              : 'papers_waiting_work',
        ),
      ),
      const SizedBox(height: AppSpacing.md),
      if (sent != null)
        _Box(
          children: [
            _Line(
              '${_t('papers_vehicle')}: ${vehicleName(context, sent.vehicleType)}',
            ),
            for (final picture in sent.pictures)
              _Line(
                paperPartName(context, picture.part),
                action: TextButton(
                  key: Key('papersShow:${picture.part}'),
                  onPressed: () => showMyPaper(
                    context,
                    _service.picture(widget.token, picture.id),
                  ),
                  child: Text(_t('papers_show')),
                ),
              ),
            if (sent.licenceDay.isNotEmpty)
              _Line(
                '${_t('papers_ends')} ${formatServerDate(sent.licenceDay)}',
              ),
            _Line(_t('papers_team_review'), waiting: true),
          ],
        ),
      const SizedBox(height: AppSpacing.md),
      _Note(
        icon: Icons.verified,
        tone: AppTone.success,
        text: _t('papers_after_accept'),
      ),
      _othersLink(),
    ];
  }

  List<Widget> _refusedBody(DriverPapers papers) => [
    _Hero(
      icon: Icons.error_outline,
      tone: AppTone.danger,
      title: _t('papers_refused_title'),
    ),
    _reason(papers),
    const SizedBox(height: AppSpacing.md),
    _Box(
      children: [
        Text(
          _t('papers_tips'),
          style: Theme.of(
            context,
          ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800),
        ),
        _Line(_t('papers_tip_light'), icon: Icons.wb_sunny),
        _Line(_t('papers_tip_whole'), icon: Icons.crop_free),
        _Line(_t('papers_tip_flash'), icon: Icons.flash_off),
      ],
    ),
    const SizedBox(height: AppSpacing.md),
    ..._dueNote(papers),
    _othersLink(),
  ];

  Widget _reason(DriverPapers papers) => _Note(
    key: const Key('papersReason'),
    icon: Icons.chat_bubble_outline,
    tone: AppTone.danger,
    text: _t(
      'papers_reason',
    ).replaceFirst('{reason}', papers.submission?.reason ?? ''),
  );

  List<Widget> _completeBody(DriverPapers papers) {
    final orders = vehicleOrders(context, papers.vehicleType);
    final name = vehicleName(
      context,
      papers.vehicleType,
      fallback: papers.vehicleLabel,
    );
    // He asked for another vehicle and the team refused: his file stays.
    final refused = papers.submission?.refused ?? false;
    return [
      _Hero(
        icon: refused ? Icons.error_outline : Icons.verified,
        tone: refused ? AppTone.danger : AppTone.success,
        title: _t(
          refused ? 'papers_change_refused_title' : 'papers_complete_title',
        ),
        // Stopped for his licence: no word of orders that come.
        text: papers.licenceOver
            ? refused
                  ? _t('papers_change_refused_file')
                  : null
            : _t(
                refused ? 'papers_change_refused_text' : 'papers_complete_text',
              ),
      ),
      if (refused) ...[_reason(papers), const SizedBox(height: AppSpacing.md)],
      ..._dueNote(papers),
      if (_licenceSoon(papers)) ...[
        _Note(
          key: const Key('papersLicenceSoon'),
          icon: Icons.event,
          tone: AppTone.warning,
          text: _t(
            'papers_licence_soon',
          ).replaceFirst('{date}', formatServerDate(papers.licenceDay)),
        ),
        const SizedBox(height: AppSpacing.lg),
      ],
      _Box(
        children: [
          if (name.isNotEmpty) _Line('${_t('papers_vehicle')}: $name'),
          if (orders.isNotEmpty) _Line(orders),
          if (papers.licenceDay.isNotEmpty)
            _Line(
              '${_t('papers_ends')} ${formatServerDate(papers.licenceDay)}',
            ),
        ],
      ),
      _othersLink(),
    ];
  }

  // ---- The papers sent one by one -----------------------------------------

  List<DriverPaper> get _others => [
    for (final paper in _papers!.papers)
      if (const {'personal_photo', 'other'}.contains(paper.kind)) paper,
  ];

  Widget _othersLink() => _others.isEmpty
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.only(top: AppSpacing.md),
          child: TextButton.icon(
            key: const Key('papersOthers'),
            onPressed: () => _show(_View.others),
            icon: const Icon(Icons.account_circle_outlined),
            label: Text(_t('papers_others_title')),
          ),
        );

  Widget _cards(List<DriverPaper> papers) => DriverPaperCards(
    token: widget.token,
    service: _service,
    papers: papers,
    picker: widget.picker,
    onChanged: (papers) => setState(() => _papers = papers),
  );

  List<Widget> _othersBody(DriverPapers papers) => [_cards(_others)];

  List<Widget> _beforeBody(DriverPapers papers) => [
    ..._dueNote(papers),
    if (papers.due case final due? when due.missing.isNotEmpty) ...[
      Text(
        _t('papers_due_missing').replaceFirst(
          '{names}',
          [
            for (final paper in papers.papers)
              if (due.missing.contains(paper.kind))
                paperKindName(context, paper.kind, fallback: paper.label),
          ].join(' - '),
        ),
        style: const TextStyle(fontWeight: FontWeight.w700),
      ),
      const SizedBox(height: AppSpacing.md),
    ],
    _cards(papers.papers),
  ];
}

/// A coloured note with its icon.
class _Note extends StatelessWidget {
  const _Note({
    super.key,
    required this.icon,
    required this.tone,
    required this.text,
  });

  final IconData icon;
  final AppTone tone;
  final String text;

  @override
  Widget build(BuildContext context) {
    final style = appToneStyle(context, tone);
    return Container(
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: style.background,
        border: Border.all(color: style.border),
        borderRadius: BorderRadius.circular(AppRadius.xl),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: style.solid),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Text(
              text,
              style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                color: style.foreground,
                fontWeight: FontWeight.w700,
                height: 1.5,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The large icon with where it stands, at the top.
class _Hero extends StatelessWidget {
  const _Hero({
    required this.icon,
    required this.tone,
    required this.title,
    this.text,
  });

  final IconData icon;
  final AppTone tone;
  final String title;
  final String? text;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final color = appToneStyle(context, tone).solid;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.lg),
      child: Column(
        children: [
          Icon(icon, size: 72, color: color),
          const SizedBox(height: AppSpacing.md),
          Text(
            title,
            textAlign: TextAlign.center,
            style: theme.textTheme.titleLarge?.copyWith(
              color: color,
              fontWeight: FontWeight.w800,
            ),
          ),
          if (text case final text?) ...[
            const SizedBox(height: AppSpacing.xs),
            Text(
              text,
              textAlign: TextAlign.center,
              style: theme.textTheme.bodyLarge?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _Box extends StatelessWidget {
  const _Box({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(AppSpacing.lg),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLow,
        border: Border.all(color: scheme.outlineVariant),
        borderRadius: BorderRadius.circular(AppRadius.xl),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: children,
      ),
    );
  }
}

/// One line with a check, the clock while the team has it ([waiting]), or
/// an [icon] of its own.
class _Line extends StatelessWidget {
  const _Line(this.text, {this.waiting = false, this.icon, this.action});

  final String text;
  final bool waiting;
  final IconData? icon;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final tone = appToneStyle(
      context,
      waiting ? AppTone.warning : AppTone.success,
    );
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 44),
      child: Row(
        children: [
          Icon(
            icon ?? (waiting ? Icons.schedule : Icons.check_circle),
            color: icon == null ? tone.solid : scheme.primary,
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Text(
              text,
              style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                color: waiting ? tone.solid : null,
                fontWeight: icon == null ? FontWeight.w700 : null,
              ),
            ),
          ),
          ?action,
        ],
      ),
    );
  }
}

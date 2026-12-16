import 'package:flutter/material.dart';

import '../models/store_hours.dart';
import '../services/error_text.dart';
import '../services/localization_service.dart';
import '../services/provider_service.dart';
import '../widgets/ui/app_state_views.dart';
import 'store_hours_screen.dart';

/// «مواعيد دوامي» (owner 2026-12-16): the driver's days and hours, in the
/// stores' hours editor, and «شغّل توفري تلقائياً حسب مواعيدي»: available
/// when a period starts, unavailable when it ends (the server switches it,
/// services/workHours.js); the driver's own switch still works in between.
/// Pops the [StoreHoursSaved] when saved.
class DriverWorkHoursScreen extends StatefulWidget {
  final String token;

  /// Reads and sends the hours; the defaults call the server. Tests pass
  /// their own.
  final Future<StoreHoursSaved> Function()? load;
  final Future<StoreHoursSaved> Function(StoreHours? hours, bool auto)? save;

  /// Asks for a time (tests pass their own).
  final Future<TimeOfDay?> Function(BuildContext context, TimeOfDay initial)?
  pickTime;

  const DriverWorkHoursScreen({
    super.key,
    required this.token,
    this.load,
    this.save,
    this.pickTime,
  });

  @override
  State<DriverWorkHoursScreen> createState() => _DriverWorkHoursScreenState();
}

class _DriverWorkHoursScreenState extends State<DriverWorkHoursScreen> {
  late final ProviderService _service = ProviderService();
  StoreHoursSaved? _saved;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final saved =
          await (widget.load ?? () => _service.workHours(widget.token))();
      if (mounted) setState(() => _saved = saved);
    } catch (error) {
      if (mounted) setState(() => _error = ErrorText.of(error));
    }
  }

  @override
  Widget build(BuildContext context) {
    final saved = _saved;
    if (saved != null) {
      return StoreHoursScreen(
        token: widget.token,
        initial: saved.hours,
        initialAuto: saved.auto,
        pickTime: widget.pickTime,
        save:
            widget.save ??
            (hours, auto) =>
                _service.saveWorkHours(widget.token, hours, auto: auto),
        titleKey: 'work_hours_title',
        noteKey: 'work_hours_note',
        allClosedKey: 'work_hours_all_closed',
        autoTitleKey: 'work_hours_auto_title',
        autoBodyKey: 'work_hours_auto_body',
      );
    }
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalization.get(context, 'work_hours_title')),
      ),
      body: SafeArea(
        child: _error == null
            ? const Center(child: CircularProgressIndicator())
            : AppErrorState(message: _error!, onRetry: _load),
      ),
    );
  }
}

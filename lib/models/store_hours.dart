/// A store's working hours (ساعات الدوام), as the server keeps them
/// (swifora_backend/src/services/storeHours.js): 7 days, Saturday first as
/// the Palestinian week starts (index 0 Saturday ... 6 Friday), each closed
/// (no ranges) or one or two `HH:MM` ranges in Palestine time. A range whose
/// end comes before its start ends after midnight, on the next day.
///
/// Display only: the store opens and closes itself with its own switch;
/// these hours never do it.
library;

/// One period of a day: `09:00`–`17:00`.
class StoreHoursRange {
  final String from;
  final String to;

  const StoreHoursRange(this.from, this.to);

  static final _time = RegExp(r'^([01]\d|2[0-3]):([0-5]\d)$');

  /// Minutes from midnight of an `HH:MM` time; null when it is not one.
  static int? minutesOf(String time) {
    final match = _time.firstMatch(time);
    if (match == null) return null;
    return int.parse(match.group(1)!) * 60 + int.parse(match.group(2)!);
  }

  /// `HH:MM` of [hour] and [minute].
  static String timeOf(int hour, int minute) =>
      '${hour.toString().padLeft(2, '0')}:${minute.toString().padLeft(2, '0')}';

  /// Whether it ends after midnight (18:00–02:00).
  bool get overnight => (minutesOf(to) ?? 0) < (minutesOf(from) ?? 0);

  static StoreHoursRange? fromJson(Object? json) {
    if (json is! Map) return null;
    final from = json['from'];
    final to = json['to'];
    if (from is! String || to is! String) return null;
    if (minutesOf(from) == null || minutesOf(to) == null) return null;
    return StoreHoursRange(from, to);
  }

  Map<String, String> toJson() => {'from': from, 'to': to};

  @override
  bool operator ==(Object other) =>
      other is StoreHoursRange && other.from == from && other.to == to;

  @override
  int get hashCode => Object.hash(from, to);
}

/// What is wrong with a day's ranges, for the editor's message.
enum StoreHoursProblem { sameTime, overlap }

class StoreHours {
  static const days = 7;

  /// 7 days, Saturday first; an empty list is a closed day.
  final List<List<StoreHoursRange>> week;

  const StoreHours(this.week);

  /// Null when not set (nothing is shown) or not readable.
  static StoreHours? fromJson(Object? json) {
    if (json is! List || json.length != days) return null;
    final week = <List<StoreHoursRange>>[];
    for (final day in json) {
      if (day is! List) return null;
      final ranges = day.map(StoreHoursRange.fromJson).toList();
      if (ranges.any((range) => range == null)) return null;
      week.add(ranges.cast<StoreHoursRange>());
    }
    return StoreHours(week);
  }

  List<List<Map<String, String>>> toJson() => [
    for (final day in week) [for (final range in day) range.toJson()],
  ];

  /// Whether at least one day is open.
  bool get anyOpen => week.any((day) => day.isNotEmpty);

  /// The first day (0 Saturday ... 6 Friday) whose ranges the server would
  /// refuse, and why; null when all are fine (the same rules as the
  /// server's: a range must not start and end at once, and a day's two
  /// ranges must not overlap, so only the later one may pass midnight).
  (int, StoreHoursProblem)? firstProblem() {
    for (var index = 0; index < week.length; index++) {
      final ranges = [...week[index]]
        ..sort(
          (a, b) => StoreHoursRange.minutesOf(
            a.from,
          )!.compareTo(StoreHoursRange.minutesOf(b.from)!),
        );
      for (final range in ranges) {
        if (range.from == range.to) return (index, StoreHoursProblem.sameTime);
      }
      if (ranges.length == 2) {
        final firstEnd =
            StoreHoursRange.minutesOf(ranges[0].to)! +
            (ranges[0].overnight ? 24 * 60 : 0);
        final secondStart = StoreHoursRange.minutesOf(ranges[1].from)!;
        if (ranges[0].from == ranges[1].from || firstEnd > secondStart) {
          return (index, StoreHoursProblem.overlap);
        }
      }
    }
    return null;
  }
}

/// When a closed store opens next by its hours, worked out by the server in
/// Palestine time: [day] 0 Saturday ... 6 Friday, [daysAhead] 0 today,
/// 1 tomorrow, more for a later day; [time] `HH:MM`.
class StoreNextOpening {
  final int day;
  final int daysAhead;
  final String time;

  const StoreNextOpening({
    required this.day,
    required this.daysAhead,
    required this.time,
  });

  static StoreNextOpening? fromJson(Object? json) {
    if (json is! Map) return null;
    final day = json['day'];
    final ahead = json['daysAhead'];
    final time = json['time'];
    if (day is! num || ahead is! num || time is! String) return null;
    if (day < 0 || day >= StoreHours.days || ahead < 0) return null;
    if (StoreHoursRange.minutesOf(time) == null) return null;
    return StoreNextOpening(
      day: day.toInt(),
      daysAhead: ahead.toInt(),
      time: time,
    );
  }
}

/// What the editor saved (null hours: none are shown to customers); with
/// the automatic switch, whether it is on and the switch the hours control
/// now (the store open, the driver available).
class StoreHoursSaved {
  final StoreHours? hours;
  final bool auto;
  final bool? on;

  const StoreHoursSaved(this.hours, {this.auto = false, this.on});
}

// A store's working hours (ساعات الدوام, 2026-12-12): the store sets them
// from «حسابي» (a row per day, Saturday first, open or closed, from and to,
// copy to all days, save with its feedback and no double send), and the
// customer reads them on the store's page with «يفتح ...» while it is
// closed, on the list too. With «افتح وسكّر تلقائياً» (2026-12-16) the
// server opens and closes the store by them; a driver sets «مواعيد دوامي»
// with the same editor and «شغّل توفري تلقائياً».
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/driver_work_hours_screen.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/screens/shop_stores_screen.dart';
import 'package:swifora/screens/store_account_screen.dart';
import 'package:swifora/screens/store_hours_screen.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_hours_view.dart';

Widget _app(Widget home, {Locale locale = const Locale('ar')}) => MaterialApp(
  theme: AppTheme.light,
  locale: locale,
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: home,
);

const _r = StoreHoursRange.new;

StoreHours _week(Map<int, List<StoreHoursRange>> days) => StoreHours([
  for (var day = 0; day < 7; day++) days[day] ?? const <StoreHoursRange>[],
]);

/// A page with a button that opens the editor and keeps what it returned.
class _Opener extends StatefulWidget {
  final StoreHours? initial;
  final Future<StoreHours?> Function(StoreHours? hours) save;
  final Future<TimeOfDay?> Function(BuildContext, TimeOfDay)? pickTime;
  final void Function(StoreHoursSaved? result) onResult;

  /// The automatic switch as saved (null: no switch), and what each save
  /// sent for it.
  final bool? initialAuto;
  final List<bool>? autoSent;

  const _Opener({
    required this.save,
    required this.onResult,
    this.initial,
    this.pickTime,
    this.initialAuto,
    this.autoSent,
  });

  @override
  State<_Opener> createState() => _OpenerState();
}

class _OpenerState extends State<_Opener> {
  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: ElevatedButton(
        key: const Key('openEditor'),
        onPressed: () async {
          final result = await Navigator.of(context).push<StoreHoursSaved>(
            MaterialPageRoute(
              builder: (_) => StoreHoursScreen(
                token: 't',
                initial: widget.initial,
                initialAuto: widget.initialAuto,
                save: (hours, auto) async {
                  widget.autoSent?.add(auto);
                  return StoreHoursSaved(await widget.save(hours), auto: auto);
                },
                pickTime: widget.pickTime,
              ),
            ),
          );
          widget.onResult(result);
        },
        child: const Text('open'),
      ),
    ),
  );
}

Future<void> _openEditor(WidgetTester tester, _Opener opener) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(_app(opener));
  await tester.tap(find.byKey(const Key('openEditor')));
  await tester.pumpAndSettle();
}

/// Scrolls the account page down to the row with [key] (the page is
/// longer than the screen since «تغيير بيانات المتجر», 2026-12-17).
Future<void> _scrollTo(WidgetTester tester, String key) async {
  await tester.scrollUntilVisible(
    find.byKey(Key(key)),
    200,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.pumpAndSettle();
}

Future<void> _tapKey(WidgetTester tester, String key) async {
  final finder = find.byKey(Key(key));
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

/// The text of the widget with [key], or of the first text inside it.
String _textOf(WidgetTester tester, String key) {
  final keyed = tester.widget(find.byKey(Key(key)));
  if (keyed is Text) return keyed.data ?? '';
  final inside = tester.widgetList<Text>(
    find.descendant(of: find.byKey(Key(key)), matching: find.byType(Text)),
  );
  return inside.first.data ?? '';
}

void main() {
  group('the hours model', () {
    test('reads and writes the server shape, Saturday first', () {
      final json = [
        [
          {'from': '09:00', 'to': '13:00'},
          {'from': '16:00', 'to': '22:00'},
        ],
        [],
        [],
        [],
        [],
        [],
        [
          {'from': '18:00', 'to': '02:00'},
        ],
      ];
      final hours = StoreHours.fromJson(json)!;
      expect(hours.week[0], [_r('09:00', '13:00'), _r('16:00', '22:00')]);
      expect(hours.week[6].single.overnight, isTrue);
      expect(hours.toJson(), json);
      expect(hours.anyOpen, isTrue);
      expect(StoreHours.fromJson(null), isNull);
      expect(StoreHours.fromJson([[], []]), isNull);
      expect(
        StoreHours.fromJson(List.filled(7, ['09:00-17:00'])),
        isNull,
        reason: 'a range is a map',
      );
    });

    test('finds what the server would refuse', () {
      expect(
        _week({
          0: [_r('09:00', '17:00')],
        }).firstProblem(),
        isNull,
      );
      expect(
        _week({
          3: [_r('09:00', '09:00')],
        }).firstProblem(),
        (3, StoreHoursProblem.sameTime),
      );
      expect(
        _week({
          2: [_r('13:00', '18:00'), _r('09:00', '14:00')],
        }).firstProblem(),
        (2, StoreHoursProblem.overlap),
      );
      expect(
        _week({
          1: [_r('18:00', '02:00'), _r('20:00', '23:00')],
        }).firstProblem(),
        (1, StoreHoursProblem.overlap),
      );
      // Back to back, and only the later one past midnight: fine.
      expect(
        _week({
          1: [_r('09:00', '13:00'), _r('13:00', '02:00')],
        }).firstProblem(),
        isNull,
      );
    });

    test('reads the next opening, or nothing', () {
      final next = StoreNextOpening.fromJson({
        'day': 0,
        'daysAhead': 1,
        'time': '09:00',
      })!;
      expect([next.day, next.daysAhead, next.time], [0, 1, '09:00']);
      expect(StoreNextOpening.fromJson(null), isNull);
      expect(
        StoreNextOpening.fromJson({'day': 9, 'daysAhead': 1, 'time': '09:00'}),
        isNull,
      );
    });
  });

  group('the editor', () {
    testWidgets('a day is switched on, its times picked, and saved', (
      tester,
    ) async {
      final sent = <StoreHours?>[];
      StoreHoursSaved? result;
      await _openEditor(
        tester,
        _Opener(
          initial: _week({
            0: [_r('09:00', '17:00')],
          }),
          pickTime: (_, _) async => const TimeOfDay(hour: 8, minute: 30),
          save: (hours) async {
            sent.add(hours);
            return hours;
          },
          onResult: (value) => result = value,
        ),
      );

      // Saturday as saved, in 12-hour time; Sunday closed.
      expect(find.text('السبت'), findsOneWidget);
      expect(_textOf(tester, 'storeHoursFrom:0:0'), contains('9:00 AM'));
      expect(_textOf(tester, 'storeHoursTo:0:0'), contains('5:00 PM'));
      expect(find.byKey(const Key('storeHoursFrom:1:0')), findsNothing);

      await _tapKey(tester, 'storeHoursSwitch:1');
      expect(_textOf(tester, 'storeHoursFrom:1:0'), contains('9:00 AM'));
      await _tapKey(tester, 'storeHoursFrom:1:0');
      expect(_textOf(tester, 'storeHoursFrom:1:0'), contains('8:30 AM'));

      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(sent.single!.week[1], [_r('08:30', '17:00')]);
      expect(sent.single!.week[0], [_r('09:00', '17:00')]);
      expect(sent.single!.week[2], isEmpty);
      // Back on the page before, with what was saved, and told so.
      expect(result!.hours!.week[1], [_r('08:30', '17:00')]);
      expect(find.text('تم حفظ ساعات الدوام.'), findsOneWidget);
    });

    testWidgets('"copy to all days" gives every day the same hours', (
      tester,
    ) async {
      final sent = <StoreHours?>[];
      await _openEditor(
        tester,
        _Opener(
          initial: _week({
            0: [_r('10:00', '14:00'), _r('17:00', '01:00')],
          }),
          save: (hours) async {
            sent.add(hours);
            return hours;
          },
          onResult: (_) {},
        ),
      );
      // The later period ends after midnight, and says so.
      expect(find.byKey(const Key('storeHoursNextDay:0:1')), findsOneWidget);

      await _tapKey(tester, 'storeHoursCopy:0');
      expect(find.text('نُسخت أوقات يوم السبت إلى كل الأيام.'), findsOneWidget);
      // Friday, the last row, has both periods too (and so has every day
      // sent below).
      await tester.scrollUntilVisible(
        find.byKey(const Key('storeHoursCopy:6')),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      expect(_textOf(tester, 'storeHoursFrom:6:1'), contains('5:00 PM'));
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      for (final day in sent.single!.week) {
        expect(day, [_r('10:00', '14:00'), _r('17:00', '01:00')]);
      }
    });

    testWidgets('a second period is added and removed', (tester) async {
      final sent = <StoreHours?>[];
      await _openEditor(
        tester,
        _Opener(
          initial: _week({
            0: [_r('09:00', '13:00')],
          }),
          save: (hours) async {
            sent.add(hours);
            return hours;
          },
          onResult: (_) {},
        ),
      );
      await _tapKey(tester, 'storeHoursAdd:0');
      // An hour after the first ends, four hours long.
      expect(_textOf(tester, 'storeHoursFrom:0:1'), contains('2:00 PM'));
      expect(_textOf(tester, 'storeHoursTo:0:1'), contains('6:00 PM'));
      expect(find.byKey(const Key('storeHoursAdd:0')), findsNothing);
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(sent.last!.week[0], [_r('09:00', '13:00'), _r('14:00', '18:00')]);
    });

    testWidgets('the same start and end is refused before sending', (
      tester,
    ) async {
      var calls = 0;
      await _openEditor(
        tester,
        _Opener(
          initial: _week({
            2: [_r('09:00', '17:00')],
          }),
          pickTime: (_, _) async => const TimeOfDay(hour: 17, minute: 0),
          save: (hours) async {
            calls++;
            return hours;
          },
          onResult: (_) {},
        ),
      );
      await _tapKey(tester, 'storeHoursFrom:2:0');
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(calls, 0);
      expect(
        find.text('وقت البداية ووقت النهاية متساويان يوم الاثنين.'),
        findsOneWidget,
      );
      // Removing the second period is offered once there are two.
      await _tapKey(tester, 'storeHoursAdd:2');
      await _tapKey(tester, 'storeHoursRemove:2');
      expect(find.byKey(const Key('storeHoursFrom:2:1')), findsNothing);
    });

    testWidgets('every day closed sends null: nothing is shown', (
      tester,
    ) async {
      final sent = <StoreHours?>[_week({})];
      await _openEditor(
        tester,
        _Opener(
          initial: _week({
            0: [_r('09:00', '17:00')],
          }),
          save: (hours) async {
            sent
              ..clear()
              ..add(hours);
            return hours;
          },
          onResult: (_) {},
        ),
      );
      expect(find.byKey(const Key('storeHoursAllClosed')), findsNothing);
      await _tapKey(tester, 'storeHoursSwitch:0');
      expect(find.byKey(const Key('storeHoursAllClosed')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(sent, [null]);
    });

    testWidgets(
      'a failed save says why and can be tried again; one send at a time',
      (tester) async {
        var calls = 0;
        final pending = Completer<StoreHours?>();
        StoreHoursSaved? result;
        await _openEditor(
          tester,
          _Opener(
            initial: _week({
              0: [_r('09:00', '17:00')],
            }),
            save: (hours) {
              calls++;
              if (calls == 1) {
                return Future.error(
                  const StoreRequestException('تعذّر الاتصال بالخادم'),
                );
              }
              return pending.future;
            },
            onResult: (value) => result = value,
          ),
        );
        await tester.tap(find.byKey(const Key('storeHoursSave')));
        await tester.pumpAndSettle();
        expect(calls, 1);
        expect(_textOf(tester, 'storeHoursError'), 'تعذّر الاتصال بالخادم');
        // Still on the editor, the button ready again.
        expect(find.byType(StoreHoursScreen), findsOneWidget);

        // The retry: while it is on its way the button waits, and a second
        // tap sends nothing.
        await tester.tap(find.byKey(const Key('storeHoursSave')));
        await tester.pump();
        expect(find.byKey(const Key('storeHoursError')), findsNothing);
        final button = tester.widget<ElevatedButton>(
          find.byKey(const Key('storeHoursSave')),
        );
        expect(button.onPressed, isNull);
        await tester.tap(
          find.byKey(const Key('storeHoursSave')),
          warnIfMissed: false,
        );
        await tester.pump();
        expect(calls, 2);

        pending.complete(
          _week({
            0: [_r('09:00', '17:00')],
          }),
        );
        await tester.pumpAndSettle();
        expect(find.byType(StoreHoursScreen), findsNothing);
        expect(result!.hours!.week[0], [_r('09:00', '17:00')]);
      },
    );

    testWidgets('«حسابي» opens the editor and shows that the hours are set', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      const profile = StoreProfile(
        id: 's1',
        name: 'مطعم الزيتون',
        sectionName: 'مطاعم',
        description: '',
        phone: '0599123456',
        governorate: 'Ramallah',
        area: 'Al-Bireh',
        lat: 31.9,
        lng: 35.2,
        ownerName: 'محمد أحمد',
      );
      final sent = <StoreHours?>[];
      await tester.pumpWidget(
        _app(
          StoreAccountScreen(
            user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
            token: 't',
            store: profile,
            loadChangeRequest: () async => null,
            saveHours: (hours, auto) async {
              sent.add(hours);
              return StoreHoursSaved(hours, auto: auto);
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await _scrollTo(tester, 'storeAccountHours');
      expect(find.text('لم تُحدَّد بعد'), findsOneWidget);
      await _tapKey(tester, 'storeAccountHours');
      expect(find.byType(StoreHoursScreen), findsOneWidget);
      await _tapKey(tester, 'storeHoursSwitch:0');
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      // The default for a day switched on: 9:00 AM to 5:00 PM.
      expect(sent.single!.week[0], [_r('09:00', '17:00')]);
      expect(find.byType(StoreAccountScreen), findsOneWidget);
      expect(find.text('لم تُحدَّد بعد'), findsNothing);
      expect(find.text('حدّد أوقات عمل متجرك لكل يوم'), findsOneWidget);
    });
  });

  group('the automatic switch', () {
    testWidgets('a store without the switch sees none', (tester) async {
      await _openEditor(
        tester,
        _Opener(save: (hours) async => hours, onResult: (_) {}),
      );
      expect(find.byKey(const Key('workHoursAuto')), findsNothing);
    });

    testWidgets('turned on, it is sent with the hours and comes back', (
      tester,
    ) async {
      final autoSent = <bool>[];
      StoreHoursSaved? result;
      await _openEditor(
        tester,
        _Opener(
          initial: _week({
            0: [_r('09:00', '17:00')],
          }),
          initialAuto: false,
          autoSent: autoSent,
          save: (hours) async => hours,
          onResult: (value) => result = value,
        ),
      );
      expect(
        find.text('افتح وسكّر المتجر تلقائياً حسب ساعات الدوام'),
        findsOneWidget,
      );
      await _tapKey(tester, 'workHoursAuto');
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(autoSent, [true]);
      expect(result!.auto, isTrue);
      expect(result!.hours!.week[0], [_r('09:00', '17:00')]);
    });

    testWidgets('on with every day closed: refused before sending', (
      tester,
    ) async {
      final autoSent = <bool>[];
      await _openEditor(
        tester,
        _Opener(
          initialAuto: true,
          autoSent: autoSent,
          save: (hours) async => hours,
          onResult: (_) {},
        ),
      );
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(autoSent, isEmpty);
      expect(
        _textOf(tester, 'storeHoursError'),
        'افتح يوم واحد على الأقل حتى يشتغل التلقائي.',
      );
      // Turned off, every day closed may be saved (nothing is shown).
      await _tapKey(tester, 'workHoursAuto');
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(autoSent, [false]);
    });

    testWidgets('«حسابي» says when the hours open and close the store', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      final profile = StoreProfile(
        id: 's1',
        name: 'مطعم الزيتون',
        sectionName: 'مطاعم',
        description: '',
        phone: '0599123456',
        governorate: 'Ramallah',
        area: 'Al-Bireh',
        lat: 31.9,
        lng: 35.2,
        ownerName: 'محمد أحمد',
        hours: _week({
          0: [_r('09:00', '17:00')],
        }),
        autoOpen: true,
      );
      final autoSent = <bool>[];
      await tester.pumpWidget(
        _app(
          StoreAccountScreen(
            user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
            token: 't',
            store: profile,
            loadChangeRequest: () async => null,
            saveHours: (hours, auto) async {
              autoSent.add(auto);
              return StoreHoursSaved(hours, auto: auto, on: false);
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await _scrollTo(tester, 'storeAccountHours');
      expect(find.text('المتجر بيفتح ويسكّر تلقائياً حسبها'), findsOneWidget);
      await _tapKey(tester, 'storeAccountHours');
      final toggle = tester.widget<SwitchListTile>(
        find.byKey(const Key('workHoursAuto')),
      );
      expect(toggle.value, isTrue);
      // Turned off and saved: back to the plain hint.
      await _tapKey(tester, 'workHoursAuto');
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(autoSent, [false]);
      expect(find.text('المتجر بيفتح ويسكّر تلقائياً حسبها'), findsNothing);
      expect(find.text('حدّد أوقات عمل متجرك لكل يوم'), findsOneWidget);
    });

    test('the store profile reads the switch', () {
      expect(StoreProfile.fromJson({'autoOpen': true}).autoOpen, isTrue);
      expect(StoreProfile.fromJson({}).autoOpen, isFalse);
    });
  });

  group('a driver\'s «مواعيد دوامي»', () {
    testWidgets('reads them, turns the switch on, saves, and returns', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      final sent = <(StoreHours?, bool)>[];
      StoreHoursSaved? result;
      await tester.pumpWidget(
        _app(
          Builder(
            builder: (context) => Scaffold(
              body: ElevatedButton(
                key: const Key('openDriverHours'),
                onPressed: () async {
                  result = await Navigator.of(context).push<StoreHoursSaved>(
                    MaterialPageRoute(
                      builder: (_) => DriverWorkHoursScreen(
                        token: 't',
                        load: () async => StoreHoursSaved(
                          _week({
                            4: [_r('18:00', '02:00')],
                          }),
                        ),
                        save: (hours, auto) async {
                          sent.add((hours, auto));
                          return StoreHoursSaved(hours, auto: auto, on: true);
                        },
                      ),
                    ),
                  );
                },
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.byKey(const Key('openDriverHours')));
      await tester.pumpAndSettle();
      // The driver's words, not the store's.
      expect(find.text('مواعيد دوامي'), findsOneWidget);
      expect(find.text('شغّل توفري تلقائياً حسب مواعيدي'), findsOneWidget);
      expect(
        find.text('افتح وسكّر المتجر تلقائياً حسب ساعات الدوام'),
        findsNothing,
      );
      await _tapKey(tester, 'workHoursAuto');
      // Wednesday past midnight, as saved.
      await tester.scrollUntilVisible(
        find.byKey(const Key('storeHoursNextDay:4:0')),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.byKey(const Key('storeHoursNextDay:4:0')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeHoursSave')));
      await tester.pumpAndSettle();
      expect(sent.single.$2, isTrue);
      expect(sent.single.$1!.week[4], [_r('18:00', '02:00')]);
      expect(find.byType(DriverWorkHoursScreen), findsNothing);
      expect(result!.auto, isTrue);
      expect(result!.on, isTrue);
    });

    testWidgets('a failed read says why and is tried again', (tester) async {
      var calls = 0;
      await tester.pumpWidget(
        _app(
          DriverWorkHoursScreen(
            token: 't',
            load: () async {
              calls++;
              if (calls == 1) throw Exception('تعذّر الاتصال بالخادم');
              return const StoreHoursSaved(null);
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('تعذّر الاتصال بالخادم'), findsOneWidget);
      expect(find.byKey(const Key('workHoursAuto')), findsNothing);
      await tester.tap(find.bySubtype<OutlinedButton>().first);
      await tester.pumpAndSettle();
      expect(calls, 2);
      expect(find.byKey(const Key('workHoursAuto')), findsOneWidget);
    });
  });

  group('what the customer sees', () {
    final closed = ShopStore(
      id: 's1',
      name: 'مطعم الزيتون',
      sectionName: 'مطاعم',
      governorate: 'Ramallah',
      area: 'Al-Bireh',
      hours: _week({
        0: [_r('09:00', '13:00'), _r('16:00', '23:00')],
        1: [_r('09:00', '17:00')],
      }),
      nextOpening: const StoreNextOpening(day: 0, daysAhead: 1, time: '09:00'),
    );

    testWidgets('a closed store says when it opens and shows its week', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(
            token: 't',
            store: closed,
            service: _FailingRefresh(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final line = _textOf(tester, 'shopStoreNextOpening');
      expect(line, startsWith('يفتح غداً'));
      expect(line, contains('9:00 AM'));
      // The week opens from the hours row («الدوام ›»).
      expect(find.byKey(const Key('shopStoreHours')), findsNothing);
      await tester.tap(find.byKey(const Key('shopStoreHoursRow')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopStoreHours')), findsOneWidget);
      expect(
        _textOf(tester, 'storeHoursDay:0'),
        'السبت',
        reason: 'the week starts on Saturday',
      );
      final saturday = tester
          .widgetList<Text>(
            find.descendant(
              of: find.byKey(const Key('storeHoursDay:0')),
              matching: find.byType(Text),
            ),
          )
          .last
          .data!;
      expect(saturday, contains('9:00 AM'));
      expect(saturday, contains('11:00 PM'));
      final monday = tester
          .widgetList<Text>(
            find.descendant(
              of: find.byKey(const Key('storeHoursDay:2')),
              matching: find.byType(Text),
            ),
          )
          .last
          .data!;
      expect(monday, 'مغلق');
      // Display only: still no order button while it is closed.
      expect(find.byKey(const Key('shopStoreOrderButton')), findsNothing);
    });

    testWidgets('an open store has no «يفتح» line; no hours, no card', (
      tester,
    ) async {
      const open = ShopStore(
        id: 's2',
        name: 'مطعم السنابل',
        open: true,
        nextOpening: StoreNextOpening(day: 0, daysAhead: 0, time: '09:00'),
      );
      await tester.pumpWidget(
        _app(
          ShopStoreScreen(token: 't', store: open, service: _FailingRefresh()),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopStoreNextOpening')), findsNothing);
      // No hours: the row says it is open and opens nothing.
      await tester.tap(find.byKey(const Key('shopStoreHoursRow')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('shopStoreHours')), findsNothing);
    });

    testWidgets('today, tomorrow or the weekday, in Arabic and English', (
      tester,
    ) async {
      final texts = <String?>[];
      Widget probe() => Builder(
        builder: (context) {
          texts
            ..clear()
            ..addAll([
              for (final next in const [
                StoreNextOpening(day: 3, daysAhead: 0, time: '09:00'),
                StoreNextOpening(day: 4, daysAhead: 1, time: '13:30'),
                StoreNextOpening(day: 0, daysAhead: 3, time: '00:00'),
                StoreNextOpening(day: 3, daysAhead: 7, time: '21:15'),
                null,
              ])
                storeNextOpeningText(context, next),
            ]);
          return const SizedBox();
        },
      );
      await tester.pumpWidget(_app(probe()));
      expect(texts, [
        'يفتح اليوم ‎9:00 AM',
        'يفتح غداً ‎1:30 PM',
        'يفتح السبت ‎12:00 AM',
        'يفتح الثلاثاء ‎9:15 PM',
        null,
      ]);
      await tester.pumpWidget(_app(probe(), locale: const Locale('en')));
      expect(texts, [
        'Opens today ‎9:00 AM',
        'Opens tomorrow ‎1:30 PM',
        'Opens Saturday ‎12:00 AM',
        'Opens Tuesday ‎9:15 PM',
        null,
      ]);
    });

    testWidgets('the store list shows «يفتح ...» under a closed store', (
      tester,
    ) async {
      await tester.pumpWidget(
        _app(
          ShopStoresScreen(
            token: 't',
            section: const StoreSection(id: 'sec1', name: 'مطاعم'),
            governorate: 'Ramallah',
            service: _ListService([
              closed,
              const ShopStore(
                id: 's3',
                name: 'مطعم البحر',
                governorate: 'Ramallah',
                open: true,
              ),
            ]),
            loadGovernorates: () async => const [
              GovernorateOption(
                name: 'Ramallah',
                nativeName: 'رام الله',
                areaValue: 'رام الله والبيرة',
                cities: ['Al-Bireh'],
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        _textOf(tester, 'shopStoreNextOpening:s1'),
        startsWith('يفتح غداً'),
      );
      expect(find.byKey(const Key('shopStoreNextOpening:s3')), findsNothing);
    });
  });
}

/// The store page's refresh fails: it keeps the store it was given.
class _FailingRefresh extends StoreService {
  @override
  Future<ShopStore> store(String token, String id) async =>
      throw const StoreRequestException('تعذر التحميل');
}

class _ListService extends StoreService {
  _ListService(this.stores);

  final List<ShopStore> stores;

  @override
  Future<ShopStorePage> browse({
    required String token,
    required String sectionId,
    String governorate = '',
    String search = '',
    int page = 1,
  }) async => ShopStorePage(stores: stores, total: stores.length);
}

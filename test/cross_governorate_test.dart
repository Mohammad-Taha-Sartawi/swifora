// Drivers working in other governorates:
//  * the driver's opt-in asks for consent to the GPS use (battery) and for
//    the location permission before it is saved;
//  * the customer's home shows the drivers of the customer's governorate
//    who are in other governorates right now;
//  * the customer can order from one of those governorates.
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/create_order_screen.dart';
import 'package:swifora/services/location_service.dart';
import 'package:swifora/services/user_service.dart';
import 'package:swifora/widgets/away_drivers_card.dart';
import 'package:swifora/widgets/cross_governorate_card.dart';

import 'ux03_screen_harness.dart';

class _FakeUserService extends UserService {
  final List<({bool enabled, bool consent})> calls = [];
  bool fail = false;
  bool forbidden = false;

  @override
  Future<bool> setCrossGovernorate(
    String token,
    bool enabled, {
    bool batteryConsent = false,
  }) async {
    calls.add((enabled: enabled, consent: batteryConsent));
    if (forbidden) throw const OutsideForbidden('ممنوع عنك. السبب: تأخير.');
    if (fail) throw Exception('offline');
    return enabled;
  }
}

const _summaryJson = {
  'homeGovernorate': 'رام الله والبيرة',
  'homeNameEn': 'Ramallah',
  'total': 12,
  'awayTotal': 3,
  'away': [
    {'governorate': 'نابلس', 'nameEn': 'Nablus', 'count': 2},
    {'governorate': 'الخليل', 'nameEn': 'Hebron', 'count': 1},
  ],
};

/// Scrolls [finder] to the middle of the form (building it first when it
/// is further down), clear of the keyboard and of any message.
Future<void> _reveal(
  WidgetTester tester,
  Finder finder, {
  double step = 200,
}) async {
  // As a person would: the keyboard closed, the last message gone.
  FocusManager.instance.primaryFocus?.unfocus();
  await tester.pumpAndSettle();
  if (finder.evaluate().isNotEmpty) {
    ScaffoldMessenger.maybeOf(tester.element(finder))?.removeCurrentSnackBar();
  }
  if (finder.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      finder,
      step,
      scrollable: find.byType(Scrollable).first,
    );
  }
  await Scrollable.ensureVisible(tester.element(finder), alignment: 0.5);
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('the summary reads the counts and names', () {
    final summary = AwayDriversSummary.fromJson(
      Map<String, dynamic>.from(_summaryJson),
    );
    expect(summary.total, 12);
    expect(summary.awayTotal, 3);
    expect(summary.away.map((g) => g.governorate), ['نابلس', 'الخليل']);
    expect(summary.away.first.displayName(false), 'Nablus');
    expect(summary.away.first.displayName(true), 'نابلس');
    expect(summary.homeDisplayName(false), 'Ramallah');
    expect(AwayDriversSummary.fromJson(const {}).awayTotal, 0);
  });

  group('driver opt-in', () {
    late _FakeUserService service;
    late List<LocationAccess> accessAnswers;
    late int accessRequests;

    setUp(() {
      service = _FakeUserService();
      accessAnswers = [LocationAccess.granted];
      accessRequests = 0;
    });

    Future<void> pumpCard(
      WidgetTester tester, {
      bool enabled = false,
      Locale locale = const Locale('en'),
      ValueChanged<bool>? onChanged,
      String? forbiddenReason,
    }) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      await tester.pumpWidget(
        harness.app(
          Scaffold(
            body: Center(
              child: CrossGovernorateCard(
                token: 'test-token',
                initialEnabled: enabled,
                forbiddenReason: forbiddenReason,
                governorateName: 'Salfit',
                userService: service,
                onChanged: onChanged,
                requestAccess: () async {
                  accessRequests += 1;
                  return accessAnswers.removeAt(0);
                },
                openSettings: (_) async {},
              ),
            ),
          ),
          themeMode: ThemeMode.light,
          locale: locale,
        ),
      );
      await tester.pump();
    }

    bool switchOn(WidgetTester tester) => tester
        .widget<Switch>(find.byKey(const Key('crossGovernorateSwitch')))
        .value;

    testWidgets('forbidden by the team: off, still, and why', (tester) async {
      await pumpCard(
        tester,
        enabled: true,
        forbiddenReason: 'Late orders',
      );
      expect(switchOn(tester), isFalse);
      expect(
        tester
            .widget<Switch>(find.byKey(const Key('crossGovernorateSwitch')))
            .onChanged,
        isNull,
      );
      expect(find.textContaining('Reason: Late orders'), findsOneWidget);
    });

    testWidgets('forbidden while the app was open: the refusal is shown', (
      tester,
    ) async {
      service.forbidden = true;
      await pumpCard(tester);
      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('I agree, allow GPS'));
      await tester.pumpAndSettle();
      expect(switchOn(tester), isFalse);
      expect(find.text('ممنوع عنك. السبب: تأخير.'), findsOneWidget);
    });

    testWidgets('turning it on asks for consent (battery), then permission', (
      tester,
    ) async {
      bool? changed;
      await pumpCard(tester, onChanged: (v) => changed = v);

      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      expect(
        find.text('Allow collecting your location with GPS'),
        findsOneWidget,
      );
      // Said plainly: every 10 minutes, also closed, for whom, and battery.
      expect(
        find.textContaining('your location with GPS every 10 minutes'),
        findsOneWidget,
      );
      expect(
        find.textContaining('even when the app is closed'),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.textContaining(
            'customers of your governorate (Salfit)',
          ),
        ),
        findsOneWidget,
      );
      expect(
        find.textContaining('increases your device battery use'),
        findsOneWidget,
      );
      expect(accessRequests, 0, reason: 'nothing is asked before consent');

      await tester.tap(find.text('I agree, allow GPS'));
      await tester.pumpAndSettle();
      expect(accessRequests, 1);
      expect(service.calls, [(enabled: true, consent: true)]);
      expect(switchOn(tester), isTrue);
      expect(changed, isTrue);
    });

    testWidgets('declining the consent changes nothing', (tester) async {
      await pumpCard(tester);
      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      expect(accessRequests, 0);
      expect(service.calls, isEmpty);
      expect(switchOn(tester), isFalse);
    });

    testWidgets('a refused permission keeps it off and offers the settings', (
      tester,
    ) async {
      accessAnswers = [LocationAccess.denied];
      await pumpCard(tester);
      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('I agree, allow GPS'));
      await tester.pumpAndSettle();

      expect(service.calls, isEmpty, reason: 'not saved without the GPS');
      expect(switchOn(tester), isFalse);
      expect(
        find.textContaining('not allowed to use your location'),
        findsOneWidget,
      );
      expect(find.text('Open settings'), findsOneWidget);
    });

    testWidgets('GPS switched off on the phone: says so', (tester) async {
      accessAnswers = [LocationAccess.serviceDisabled];
      await pumpCard(tester);
      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('I agree, allow GPS'));
      await tester.pumpAndSettle();

      expect(service.calls, isEmpty);
      expect(find.textContaining('Location (GPS) is off'), findsOneWidget);
    });

    testWidgets('turning it off says what the driver gives up', (tester) async {
      await pumpCard(tester, enabled: true);
      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();

      expect(find.text('Stop orders in other governorates?'), findsOneWidget);
      expect(
        find.textContaining(
          'you will not receive orders from customers of your governorate (Salfit)',
        ),
        findsOneWidget,
      );
      expect(accessRequests, 0);

      // Keeping it on changes nothing.
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(service.calls, isEmpty);
      expect(switchOn(tester), isTrue);

      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Turn off'));
      await tester.pumpAndSettle();
      expect(service.calls, [(enabled: false, consent: false)]);
      expect(switchOn(tester), isFalse);
    });

    testWidgets('"while using the app" is not enough: all the time', (
      tester,
    ) async {
      accessAnswers = [LocationAccess.foregroundOnly];
      await pumpCard(tester);
      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('I agree, allow GPS'));
      await tester.pumpAndSettle();

      expect(service.calls, isEmpty);
      expect(switchOn(tester), isFalse);
      expect(find.textContaining('allowed "all the time"'), findsOneWidget);
      expect(find.text('Open settings'), findsOneWidget);
    });

    testWidgets('on iPhone "Always" is chosen in Settings, and it says so', (
      tester,
    ) async {
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      try {
        accessAnswers = [LocationAccess.foregroundOnly];
        await pumpCard(tester);
        await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
        await tester.pumpAndSettle();
        expect(
          find.textContaining('On iPhone "Always" is chosen in Settings'),
          findsOneWidget,
        );
        await tester.tap(find.text('I agree, allow GPS'));
        await tester.pumpAndSettle();

        expect(switchOn(tester), isFalse);
        expect(
          find.textContaining('choose "Always" for location'),
          findsOneWidget,
        );
        expect(find.text('Open settings'), findsOneWidget);
      } finally {
        debugDefaultTargetPlatformOverride = null;
      }
    });

    testWidgets('a failed save goes back', (tester) async {
      service.fail = true;
      await pumpCard(tester);
      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('I agree, allow GPS'));
      await tester.pumpAndSettle();

      expect(switchOn(tester), isFalse);
      expect(
        find.text('Could not save the setting. Try again.'),
        findsOneWidget,
      );
    });

    testWidgets('the consent is in Arabic too', (tester) async {
      await pumpCard(tester, locale: const Locale('ar'));
      await tester.tap(find.byKey(const Key('crossGovernorateSwitch')));
      await tester.pumpAndSettle();
      expect(find.textContaining('يزيد استهلاك بطارية جهازك'), findsOneWidget);
      expect(
        find.textContaining('حتى عندما يكون التطبيق مغلقاً'),
        findsOneWidget,
      );
      expect(find.text('أوافق وأسمح بتشغيل GPS'), findsOneWidget);
    });
  });

  group('customer', () {
    testWidgets('the card lists the drivers elsewhere, per governorate', (
      tester,
    ) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      await tester.pumpWidget(
        harness.app(
          Scaffold(
            body: SingleChildScrollView(
              child: AwayDriversCard(
                summary: AwayDriversSummary.fromJson(
                  Map<String, dynamic>.from(_summaryJson),
                ),
              ),
            ),
          ),
          themeMode: ThemeMode.dark,
          locale: const Locale('en'),
        ),
      );
      await tester.pump();

      expect(find.text('12 drivers registered in Ramallah'), findsOneWidget);
      expect(find.text('Nablus'), findsOneWidget);
      expect(find.text('2 drivers'), findsOneWidget);
      expect(find.text('Hebron'), findsOneWidget);
      expect(find.text('1 drivers'), findsOneWidget);
    });

    testWidgets('the home shows the card when drivers are elsewhere', (
      tester,
    ) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      harness.api.awayDrivers = Map<String, dynamic>.from(_summaryJson);
      await harness.pumpCustomerHome(tester);
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pump(const Duration(milliseconds: 100));
      expect(
        find.byKey(const Key('awayDriversCard'), skipOffstage: false),
        findsOneWidget,
      );
    });

    testWidgets('the home has no card when no driver is elsewhere', (
      tester,
    ) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      harness.api.awayDrivers = {
        ...Map<String, dynamic>.from(_summaryJson),
        'awayTotal': 0,
        'away': <Object>[],
      };
      await harness.pumpCustomerHome(tester);
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pump(const Duration(milliseconds: 100));
      expect(
        find.byKey(const Key('awayDriversCard'), skipOffstage: false),
        findsNothing,
      );
    });

    testWidgets('an order from another governorate carries it', (tester) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      await tester.pumpWidget(
        harness.app(
          CreateOrderScreen(
            user: Ux03Harness.customer,
            token: 'test-token',
            awayGovernorates: AwayDriversSummary.fromJson(
              Map<String, dynamic>.from(_summaryJson),
            ).away,
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pump(const Duration(milliseconds: 100));

      final option = find.byKey(const Key('fromOtherGovernorateSwitch'));
      expect(option, findsOneWidget);
      expect(find.byKey(const Key('pickupGovernorateField')), findsNothing);

      await tester.tap(find.text('Product Order'));
      await tester.enterText(find.byType(TextFormField).first, 'Bread');
      await tester.ensureVisible(option);
      await tester.tap(option);
      await tester.pumpAndSettle();

      final field = find.byKey(const Key('pickupGovernorateField'));
      expect(field, findsOneWidget);

      // Sending without a governorate asks for one.
      final location = find.widgetWithText(
        TextFormField,
        'City, neighbourhood and the nearest clear landmark',
      );
      await tester.ensureVisible(location);
      await tester.enterText(location, 'Main street');
      final phone = find.widgetWithText(TextFormField, '0501234567');
      await tester.ensureVisible(phone);
      await tester.enterText(phone, '0599123456');
      await _reveal(tester, find.byKey(const Key('submitOrderButton')));
      await tester.tap(find.byKey(const Key('submitOrderButton')));
      await tester.pumpAndSettle();
      await _reveal(tester, field, step: -200);
      expect(find.text('Choose the pickup governorate.'), findsOneWidget);
      expect(harness.api.createdOrders, isEmpty);

      await tester.tap(field);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Nablus (2 drivers)').last);
      await tester.pumpAndSettle();
      await _reveal(tester, find.byKey(const Key('submitOrderButton')));
      await tester.tap(find.byKey(const Key('submitOrderButton')));
      await tester.pumpAndSettle();

      expect(harness.api.createdOrders, hasLength(1));
      expect(harness.api.createdOrders.single['pickupGovernorate'], 'نابلس');
    });

    testWidgets('no drivers elsewhere: no option, a regular order', (
      tester,
    ) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      await tester.pumpWidget(
        harness.app(
          CreateOrderScreen(user: Ux03Harness.customer, token: 'test-token'),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byKey(const Key('fromOtherGovernorateSwitch')), findsNothing);
    });
  });
}

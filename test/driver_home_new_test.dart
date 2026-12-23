// The driver's new home, earnings and «كيف بينحسب؟» (approved by the owner
// 2026-12-23): one card and one button that follow the state, and what is
// owed line by line.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/driver_dues.dart';
import 'package:swifora/screens/commission_payment_screen.dart';
import 'package:swifora/screens/driver_dues_help_screen.dart';
import 'package:swifora/screens/pending_orders_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';

import 'ux03_screen_harness.dart';

const _terms = <String, dynamic>{
  'plan': 'per_order',
  'freeUntil': null,
  'commissionType': 'fixed',
  'commissionValue': 1,
  'vatPercent': 16,
  'subscriptionAmount': 30,
  'insuranceFee': 1,
};

void main() {
  late Ux03Harness harness;
  setUp(() => harness = Ux03Harness()..api.reset());
  tearDown(() => harness.dispose());

  Finder key(String name) => find.byKey(Key(name));

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 150));
    }
  }

  Future<void> open(
    WidgetTester tester,
    Map<String, dynamic> stats, {
    Size size = const Size(400, 900),
    ThemeMode mode = ThemeMode.light,
    double textScale = 1,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    if (textScale != 1) {
      tester.platformDispatcher.textScaleFactorTestValue = textScale;
      addTearDown(tester.platformDispatcher.clearAllTestValues);
    }
    harness.api.statsJson = {
      ...harness.api.statsJson,
      'pendingOrdersCount': 0,
      'offeredOrdersCount': 0,
      'activeOrdersCount': 0,
      'isAvailable': true,
      ...stats,
    };
    await tester.pumpWidget(
      harness.app(
        ProviderHomeScreen(user: Ux03Harness.provider, token: 't'),
        themeMode: mode,
        locale: const Locale('ar'),
      ),
    );
    await settle(tester);
  }

  Future<void> earnings(WidgetTester tester) async {
    await tester.tap(key('nav_nav_earnings'));
    await settle(tester);
  }

  Finder inside(String card, String text) =>
      find.descendant(of: key(card), matching: find.text(text));

  group('one card and one button', () {
    testWidgets('nothing yet: what was earned today, and no button', (
      tester,
    ) async {
      await open(tester, {'dailyEarnings': 85.5, 'dailyOrderCount': 6});
      expect(inside('driverNowNone', 'ما في طلبات جديدة'), findsOneWidget);
      expect(
        inside('driverNowNone', 'أرباحك اليوم: 85.50 ₪ · الطلبات: 6'),
        findsOneWidget,
      );
      expect(key('waitingForOrders'), findsOneWidget);
      expect(
        find.descendant(
          of: key('waitingForOrders'),
          matching: find.byType(InkWell),
        ),
        findsNothing,
      );
    });

    testWidgets('offers waiting for the customer are said', (tester) async {
      await open(tester, {'offeredOrdersCount': 2});
      expect(
        inside('driverNowNone', 'عروضك اللي بتستنى رد الزبون: 2'),
        findsOneWidget,
      );
    });

    testWidgets('new orders: the count and where the latest one goes', (
      tester,
    ) async {
      harness.api.pendingOrders = [
        {
          '_id': 'p1',
          'type': 'product',
          'status': 'pending',
          'area': 'Bethlehem',
          'createdAt': '2026-12-23T08:00:00.000Z',
        },
        {
          '_id': 'p2',
          'type': 'product',
          'status': 'pending',
          'area': 'Ramallah',
          'createdAt': '2026-12-23T09:00:00.000Z',
        },
      ];
      await open(tester, {'pendingOrdersCount': 2});
      // The orders' screen opens by itself on arrival; back to the home.
      if (find.byType(PendingOrdersScreen).evaluate().isNotEmpty) {
        Navigator.of(tester.element(find.byType(PendingOrdersScreen))).pop();
        await settle(tester);
      }
      expect(inside('driverNowNew', '2'), findsOneWidget);
      expect(
        find.descendant(
          of: key('driverNowNew'),
          matching: find.textContaining('آخر واحد إلى'),
        ),
        findsOneWidget,
      );
      final line = tester.widget<Text>(
        find.descendant(
          of: key('driverNowNew'),
          matching: find.textContaining('آخر واحد إلى'),
        ),
      );
      expect(line.data, isNot(contains('بيت لحم')));
      expect(key('viewRequestsButton').hitTestable(), findsOneWidget);
    });

    testWidgets('the words agree with the number', (tester) async {
      for (final (count, title) in [
        (1, 'طلب بيستنى سعرك'),
        (3, 'طلبات بتستنى سعرك'),
        (12, 'طلب بيستنى سعرك'),
      ]) {
        await tester.pumpWidget(const SizedBox());
        await open(tester, {'pendingOrdersCount': count});
        expect(
          find.text(title, skipOffstage: false),
          findsOneWidget,
          reason: '$count',
        );
      }
    });

    testWidgets('off: the button turns the reception on', (tester) async {
      await open(tester, {'isAvailable': false, 'pendingOrdersCount': 3});
      expect(inside('driverNowOff', 'إنت متوقف'), findsOneWidget);
      expect(inside('driverNowOff', 'في طلبات بتستنى سعر: 3'), findsOneWidget);
      expect(key('viewRequestsButton'), findsNothing);
      final before = harness.api.availabilityCalls.length;
      await tester.tap(key('startReceivingButton'));
      await settle(tester);
      expect(harness.api.availabilityCalls.length, before + 1);
      expect(
        harness.api.availabilityCalls.last,
        containsPair('available', true),
      );
    });

    testWidgets('frozen: the button pays, it never says «start»', (
      tester,
    ) async {
      await open(tester, {
        'isAvailable': false,
        'totalCommissionDue': 40,
        'commissionBilling': {
          'enabled': true,
          'stage': 'frozen',
          'frozenAt': '2026-12-20T10:00:00.000Z',
        },
      });
      final notice = key('commissionBillingDialog');
      if (notice.evaluate().isNotEmpty) {
        await tester.tap(
          find.descendant(of: notice, matching: find.byType(TextButton)),
        );
        await settle(tester);
      }
      expect(key('startReceivingButton'), findsNothing);
      await tester.tap(key('mainPayButton'));
      await settle(tester);
      expect(find.byType(CommissionPaymentScreen), findsOneWidget);
    });

    testWidgets('the next delivery never shows the last one\'s address', (
      tester,
    ) async {
      Map<String, dynamic> delivery(String id, String street) => {
        '_id': id,
        'status': 'accepted',
        'area': 'البيرة',
        'location': street,
      };
      Future<void> refresh(int count) async {
        harness.api.statsJson = {
          ...harness.api.statsJson,
          'activeOrdersCount': count,
        };
        await tester.pump(const Duration(seconds: 31));
        await settle(tester);
      }

      Finder street(String text) => find.descendant(
        of: key('driverNowActive'),
        matching: find.textContaining(text),
      );

      harness.api.activeOrders = [delivery('a', 'شارع القدس')];
      await open(tester, {'activeOrdersCount': 1});
      expect(street('شارع القدس'), findsOneWidget);
      // Straight to another one: the count stays 1.
      harness.api.activeOrders = [delivery('b', 'شارع نابلس')];
      await refresh(1);
      expect(street('شارع القدس'), findsNothing);
      expect(street('شارع نابلس'), findsOneWidget);
      // None, then one whose details do not load at first.
      await refresh(0);
      expect(key('driverNowActive'), findsNothing);
      harness.api.activeOrders = [delivery('c', 'شارع يافا')];
      harness.api.offlinePaths = {'/api/provider/orders'};
      await refresh(1);
      expect(key('driverNowActive'), findsOneWidget);
      expect(street('شارع نابلس'), findsNothing);
      harness.api.offlinePaths = {};
      await refresh(1);
      expect(street('شارع يافا'), findsOneWidget);
    });

    testWidgets('a delivery comes before new orders', (tester) async {
      await open(tester, {'activeOrdersCount': 2, 'pendingOrdersCount': 4});
      expect(inside('driverNowActive', 'معك توصيل هلّق'), findsOneWidget);
      expect(
        inside('driverNowActive', 'عدد التوصيلات اللي معك: 2'),
        findsOneWidget,
      );
      expect(key('followDeliveryButton').hitTestable(), findsOneWidget);
      expect(key('viewRequestsButton'), findsNothing);
    });

    testWidgets('all of the home fits a phone without scrolling', (
      tester,
    ) async {
      await open(tester, {'pendingOrdersCount': 2});
      expect(key('driverWorkSettingsRow').hitTestable(), findsOneWidget);
      expect(key('viewRequestsButton').hitTestable(), findsOneWidget);
    });
  });

  group('moving between the pages', () {
    testWidgets('back from the earnings returns to the home', (tester) async {
      await open(tester, {});
      await earnings(tester);
      expect(key('driverCommissionCard'), findsOneWidget);
      expect(key('driverHomeFullName'), findsNothing);
      await tester.binding.handlePopRoute();
      await settle(tester);
      expect(key('driverHomeFullName'), findsOneWidget);
      expect(key('driverCommissionCard'), findsNothing);
    });

    testWidgets('the work settings open and close with the arrow', (
      tester,
    ) async {
      await open(tester, {});
      await tester.tap(key('driverWorkSettingsRow'));
      await settle(tester);
      expect(key('providerWorkHours'), findsOneWidget);
      await tester.tap(find.byType(BackButton));
      await settle(tester);
      expect(key('driverHomeFullName'), findsOneWidget);
    });
  });

  group('what is owed, line by line', () {
    testWidgets('every part has its line; empty ones do not show', (
      tester,
    ) async {
      await open(tester, {
        'totalCommissionDue': 23.92,
        'dues': {
          'commission': 12,
          'commissionOrders': 12,
          'vat': 1.92,
          'vatPercent': 16,
          'insurance': 14,
          'insuranceOrders': 14,
          'compensation': 4,
          'terms': _terms,
        },
      }, size: const Size(400, 1600));
      await earnings(tester);
      expect(inside('duesCommission', '12.00 ₪'), findsOneWidget);
      expect(inside('duesCommission', 'عدد الطلبات: 12'), findsOneWidget);
      expect(inside('duesVat', '1.92 ₪'), findsOneWidget);
      expect(inside('duesVat', '16% على العمولة'), findsOneWidget);
      expect(inside('duesInsurance', '14.00 ₪'), findsOneWidget);
      expect(
        find.descendant(
          of: key('duesInsurance'),
          matching: find.textContaining('قبضته من الزبائن للمنصة'),
        ),
        findsOneWidget,
      );
      expect(inside('duesCompensation', '\u2066-4.00\u2069 ₪'), findsOneWidget);
      expect(tester.widget<Text>(key('duesTotal')).data, '23.92 ₪');
      for (final line in [
        'duesSubscription',
        'duesCharged',
        'duesPartial',
        'duesOther',
        'duesCredit',
      ]) {
        expect(key(line), findsNothing, reason: line);
      }
      expect(key('payCommissionButton'), findsOneWidget);
    });

    testWidgets('the free month: no commission, the insurance stays', (
      tester,
    ) async {
      await open(tester, {
        'totalCommissionDue': 5,
        'dues': {
          'insurance': 5,
          'insuranceOrders': 5,
          'terms': {..._terms, 'freeUntil': '2027-01-18T10:00:00.000Z'},
        },
      }, size: const Size(400, 1600));
      await earnings(tester);
      expect(inside('duesCommission', 'مجاناً'), findsOneWidget);
      expect(
        find.descendant(
          of: key('duesCommission'),
          matching: find.textContaining('شهرك المجاني لغاية'),
        ),
        findsOneWidget,
      );
      expect(inside('duesInsurance', '5.00 ₪'), findsOneWidget);
    });

    testWidgets('a credit is said, with nothing to pay', (tester) async {
      await open(tester, {
        'totalCommissionDue': 0,
        'dues': {'other': -7.5, 'credit': 7.5, 'terms': _terms},
      }, size: const Size(400, 1600));
      await earnings(tester);
      expect(key('duesCredit'), findsOneWidget);
      expect(key('payCommissionButton'), findsNothing);
    });

    testWidgets('an older server: only the total, and no explanation', (
      tester,
    ) async {
      await open(tester, {
        'totalCommissionDue': 45,
      }, size: const Size(400, 1600));
      await earnings(tester);
      expect(tester.widget<Text>(key('duesTotal')).data, '45.00 ₪');
      expect(key('duesCommission'), findsNothing);
      expect(key('duesHelpButton'), findsNothing);
      expect(key('payCommissionButton'), findsOneWidget);
    });
  });

  group('«كيف بينحسب؟»', () {
    Future<void> help(WidgetTester tester, Map<String, dynamic> dues) async {
      tester.view.physicalSize = const Size(400, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        harness.app(
          DriverDuesHelpScreen(dues: DriverDues.fromJson(dues)!),
          themeMode: ThemeMode.light,
          locale: const Locale('ar'),
        ),
      );
      await settle(tester);
    }

    testWidgets('opens from the card', (tester) async {
      await open(tester, {
        'dues': {'terms': _terms},
      }, size: const Size(400, 1600));
      await earnings(tester);
      await tester.tap(key('duesHelpButton'));
      await settle(tester);
      expect(find.byType(DriverDuesHelpScreen), findsOneWidget);
    });

    testWidgets('an order of 20: 21 in, 1 insurance, 1.16 commission', (
      tester,
    ) async {
      await help(tester, {'terms': _terms});
      expect(inside('exampleCollect', '21.00 ₪'), findsOneWidget);
      expect(inside('exampleInsurance', '\u2066-1.00\u2069 ₪'), findsOneWidget);
      expect(
        inside('exampleCommission', '\u2066-1.16\u2069 ₪'),
        findsOneWidget,
      );
      expect(inside('exampleLeft', '18.84 ₪'), findsOneWidget);
      expect(key('helpInsurance'), findsOneWidget);
      expect(key('helpBenefit'), findsOneWidget);
      expect(key('helpFree'), findsNothing);
    });

    testWidgets('a percent commission', (tester) async {
      await help(tester, {
        'terms': {
          ..._terms,
          'commissionType': 'percent',
          'commissionValue': 10,
        },
      });
      // 10% of 20 is 2, with 16% VAT 2.32.
      expect(inside('exampleLeft', '17.68 ₪'), findsOneWidget);
    });

    testWidgets('the insurance off: not a word about it', (tester) async {
      await help(tester, {
        'terms': {..._terms, 'insuranceFee': 0},
      });
      expect(inside('exampleCollect', '20.00 ₪'), findsOneWidget);
      expect(key('exampleInsurance'), findsNothing);
      expect(key('helpInsurance'), findsNothing);
      expect(find.textContaining('تأمين'), findsNothing);
    });

    testWidgets('the free month keeps the whole price', (tester) async {
      await help(tester, {
        'terms': {..._terms, 'freeUntil': '2027-01-18T10:00:00.000Z'},
      });
      expect(inside('exampleCommission', 'مجاناً'), findsOneWidget);
      expect(inside('exampleLeft', '20.00 ₪'), findsOneWidget);
      expect(key('helpFree'), findsOneWidget);
    });

    testWidgets('a subscription: no commission on the order', (tester) async {
      await help(tester, {
        'terms': {..._terms, 'plan': 'subscription'},
      });
      expect(inside('exampleLeft', '20.00 ₪'), findsOneWidget);
      expect(key('helpSubscription'), findsOneWidget);
    });
  });

  testWidgets('a small phone, large text, night: every page holds', (
    tester,
  ) async {
    for (final stats in <Map<String, dynamic>>[
      {},
      {'pendingOrdersCount': 12},
      {'activeOrdersCount': 1},
      {'isAvailable': false},
    ]) {
      await tester.pumpWidget(const SizedBox());
      await open(
        tester,
        {
          ...stats,
          'totalCommissionDue': 1234.56,
          'dues': {
            'commission': 1000,
            'commissionOrders': 1000,
            'vat': 160,
            'vatPercent': 16,
            'insurance': 74.56,
            'insuranceOrders': 74,
            'terms': _terms,
          },
        },
        size: const Size(320, 568),
        mode: ThemeMode.dark,
        textScale: 1.5,
      );
      expect(tester.takeException(), isNull, reason: 'home $stats');
      await earnings(tester);
      expect(tester.takeException(), isNull, reason: 'earnings $stats');
      await tester.tap(key('nav_nav_home'));
      await settle(tester);
      await tester.ensureVisible(key('driverWorkSettingsRow'));
      await tester.pump();
      await tester.tap(key('driverWorkSettingsRow'));
      await settle(tester);
      expect(tester.takeException(), isNull, reason: 'settings $stats');
    }
  });
}

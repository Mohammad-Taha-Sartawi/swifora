// UX-01 remediation tests: ProviderHomeScreen behavioral coverage.
//
// UX01-005: the screen previously had no widget tests or runtime visual
// verification. These tests pump the real screen against the shared in-memory
// API fixture (test/mock_api_server.dart) and a no-op socket double, then
// verify initial rendering, the visible order counts, the availability toggle
// behavior, theme/locale directions, text scaling, and the bottom system
// inset behavior (UX01-007).
//
// Note on ProviderLoading/ProviderError: the ProviderBloc is constructed with
// ProviderStatsLoaded(zeros) and never emits ProviderLoading or ProviderError
// (errors are re-emitted as a loaded state, see lib/bloc/provider/provider_bloc.dart).
// Those branches are unreachable with the production bloc and are documented
// in the acceptance report rather than exercised here.
//
// No production API calls, authentication, or database mutations occur: all
// network traffic runs on the in-memory adapter, and the socket service is a
// no-op double installed through the @visibleForTesting seam.

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/app/app_event.dart';
import 'package:swifora/bloc/auth/auth_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/bloc/provider/provider_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/commission_payment_screen.dart';
import 'package:swifora/screens/earnings_history_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/screens/offered_orders_screen.dart';
import 'package:swifora/screens/pending_orders_screen.dart';
import 'package:swifora/screens/provider_active_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/session_storage.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/services/vehicle_papers.dart';
import 'package:swifora/widgets/ui/app_tone.dart';

import 'mock_api_server.dart';

class _TestVault implements TokenVault {
  @override
  Future<String?> read(String key) async => null;

  @override
  Future<void> write(String key, String value) async {}

  @override
  Future<void> delete(String key) async {}
}

/// Socket double: no real socket; streams stay silent.
class _NoopSocketService extends SocketService {
  _NoopSocketService() : super.forTest();

  int connectCalls = 0;
  int disconnectCalls = 0;

  @override
  void connect({required String token, String? area}) {
    connectCalls++;
  }

  @override
  void disconnect() {
    disconnectCalls++;
  }
}

UserModel _mockUser() {
  return UserModel(
    id: '42',
    fullName: 'Ann Provider',
    email: 'ann@stars.test',
    phone: '0501234567',
    role: 'provider',
    area: 'Jerusalem',
    publicId: 'PRV-42',
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  final mockApi = MockApi();
  _NoopSocketService? socket;
  MobileApiClient.testAdapter = mockApi.adapter;
  // The provider screen resolves its base URL via ApiConfig; a stable loopback
  // origin (the adapter ignores it in favor of fixture paths).
  ApiConfig.initForTesting('http://127.0.0.1:1');

  setUp(() {
    mockApi.reset();
    socket = _NoopSocketService();
    SocketService.testInstance = socket;
  });

  tearDownAll(() {
    SocketService.testInstance = null;
    MobileApiClient.testAdapter = null;
  });

  Widget screenHarness({required ThemeMode themeMode, required Locale locale}) {
    final appBloc = AppBloc();
    appBloc.add(SetTheme(themeMode));
    appBloc.add(SetLocale(locale));
    return MultiBlocProvider(
      providers: [
        BlocProvider(create: (_) => appBloc),
        BlocProvider(
          create: (_) => AuthBloc(
            authService: _RecordingSessionGateway(),
            sessionStorage: SessionStorage(vault: _TestVault()),
            checkOnStart: false,
          ),
        ),
        BlocProvider(create: (_) => ProviderBloc()),
        BlocProvider(create: (_) => NotificationBloc()),
      ],
      child: MaterialApp(
        theme: AppTheme.light,
        darkTheme: AppTheme.dark,
        themeMode: themeMode,
        locale: locale,
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        home: ProviderHomeScreen(user: _mockUser(), token: 'test-token'),
      ),
    );
  }

  Future<void> openEarnings(WidgetTester tester) async {
    await tester.tap(find.byKey(const Key('nav_nav_earnings')));
    await tester.pumpAndSettle();
  }

  group('UX01-005 initial rendering', () {
    testWidgets('shows greeting, tiles with counts, and availability card', (
      tester,
    ) async {
      mockApi.statsJson = <String, dynamic>{
        'dailyEarnings': 120.5,
        'monthlyEarnings': 900.0,
        'totalSuccessful': 12,
        'dailyOrderCount': 3,
        'dailyCommission': 6.0,
        'monthlyCommission': 45.0,
        'pendingOrdersCount': 4,
        'offeredOrdersCount': 2,
        'ordersReportCount': 7,
        'activeOrdersCount': 1,
        'isAvailable': true,
      };

      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      // Real providers stats were fetched through the mock adapter.
      expect(mockApi.statsRequests, 1);
      expect(find.text('Ann Provider'), findsOneWidget);
      // One slim strip that says the state itself.
      expect(find.text('Available for orders'), findsOneWidget);

      // The loaded stats must survive the concurrent pending/offered loads.
      // Bloc 9 runs event handlers concurrently, and a stale pre-await state
      // snapshot previously overwrote the freshly loaded stats with zeros.
      expect(find.text('4'), findsOneWidget);
      expect(find.text('2'), findsOneWidget);

      // Availability card reflects the loaded stats without a small switch.
      expect(
        find.byKey(const Key('providerAvailabilityToggle')),
        findsOneWidget,
      );
      expect(find.byType(SwitchListTile), findsNothing);
      // «مواعيد دوامي» is on the work settings page (2026-12-23).
      expect(find.byKey(const Key('providerWorkHours')), findsNothing);
      await tester.ensureVisible(
        find.byKey(const Key('driverWorkSettingsRow')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('driverWorkSettingsRow')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('providerWorkHours')), findsOneWidget);
      expect(find.text('My working hours'), findsOneWidget);
    });
  });

  group('live updates from the dashboard', () {
    testWidgets('a recorded commission payment reloads the driver stats', (
      tester,
    ) async {
      mockApi.statsJson = <String, dynamic>{
        'pendingOrdersCount': 4,
        'offeredOrdersCount': 2,
        'isAvailable': true,
      };
      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();
      expect(mockApi.statsRequests, 1);

      socket!.debugReceiveLiveEvent('earnings_changed');
      await tester.pumpAndSettle();
      expect(mockApi.statsRequests, 2);

      // An admin editing the account reloads the stats as well.
      socket!.debugReceiveLiveEvent('account_changed');
      await tester.pumpAndSettle();
      expect(mockApi.statsRequests, 3);
      expect(tester.takeException(), isNull);
    });
  });

  group('UX01-005 availability toggle', () {
    testWidgets(
      'paused availability fades actions but keeps support and live count',
      (tester) async {
        mockApi.statsJson = <String, dynamic>{
          'dailyEarnings': 120.5,
          'monthlyEarnings': 900.0,
          'totalSuccessful': 12,
          'dailyOrderCount': 3,
          'dailyCommission': 6.0,
          'monthlyCommission': 45.0,
          'pendingOrdersCount': 4,
          'offeredOrdersCount': 2,
          'ordersReportCount': 7,
          'activeOrdersCount': 0,
          'isAvailable': false,
        };

        await tester.pumpWidget(
          screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
        );
        await tester.pumpAndSettle();

        expect(find.text('You are off'), findsOneWidget);
        expect(find.byType(SwitchListTile), findsNothing);
        expect(find.text('Orders waiting for a price: 4'), findsOneWidget);

        // Only new-order work is faded and disabled.
        for (final key in const [
          Key('pausedPendingOrders'),
          Key('pausedOfferedOrders'),
        ]) {
          final area = find.byKey(key);
          expect(area, findsOneWidget, reason: '$key');
          expect(tester.widget<IgnorePointer>(area).ignoring, isTrue);
          final opacity = tester.widget<AnimatedOpacity>(
            find
                .descendant(of: area, matching: find.byType(AnimatedOpacity))
                .first,
          );
          expect(opacity.opacity, 0.38);
        }
        expect(
          find.descendant(
            of: find.byKey(const Key('pausedPendingOrders')),
            matching: find.text('New requests'),
          ),
          findsOneWidget,
        );
        // Same row: on screen together, only the active one can be tapped.
        await tester.ensureVisible(find.byKey(const Key('statActiveOrders')));
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('statPendingOrders')).hitTestable(),
          findsNothing,
        );

        // The delivery under way stays usable: the driver paused new
        // orders, not the one they are carrying.
        expect(
          find.byKey(const Key('statActiveOrders')).hitTestable(),
          findsOneWidget,
        );
        // The orders report opens from the bottom navigation.
        expect(find.text('Orders').hitTestable(), findsOneWidget);

        // Support (in the header) stays usable too.
        expect(find.byTooltip('Contact support'), findsOneWidget);

        // The pending counter keeps updating while the rest is paused.
        mockApi.statsJson = <String, dynamic>{
          ...mockApi.statsJson,
          'pendingOrdersCount': 7,
        };
        await tester.pump(const Duration(seconds: 30));
        await tester.pumpAndSettle();
        expect(find.text('Orders waiting for a price: 7'), findsOneWidget);

        // A delivery under way keeps its button while the rest is paused.
        mockApi.statsJson = <String, dynamic>{
          ...mockApi.statsJson,
          'activeOrdersCount': 1,
        };
        await tester.pump(const Duration(seconds: 30));
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('followDeliveryButton')).hitTestable(),
          findsOneWidget,
        );
      },
    );

    testWidgets(
      'a frozen driver can still pay, see invoices and finish the delivery',
      (tester) async {
        mockApi.statsJson = <String, dynamic>{
          'totalCommissionDue': 12.5,
          'activeOrdersCount': 1,
          'pendingOrdersCount': 2,
          'isAvailable': false,
          'commissionBilling': <String, dynamic>{
            'enabled': true,
            'stage': 'frozen',
            'frozenAt': DateTime.now().toUtc().toIso8601String(),
          },
        };

        await tester.pumpWidget(
          screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
        );
        await tester.pumpAndSettle();

        // The one-time notice: the driver chooses "later".
        final notice = find.byKey(const Key('commissionBillingDialog'));
        expect(notice, findsOneWidget);
        await tester.tap(
          find.descendant(of: notice, matching: find.byType(TextButton)),
        );
        await tester.pumpAndSettle();

        // New orders stay out of reach while frozen...
        expect(
          tester
              .widget<IgnorePointer>(
                find.byKey(const Key('pausedPendingOrders')),
              )
              .ignoring,
          isTrue,
        );

        // ...but everything needed to pay and get back to work is usable.
        for (final key in const [
          Key('followDeliveryButton'),
          Key('commissionBillingPay'),
        ]) {
          await tester.ensureVisible(find.byKey(key));
          await tester.pumpAndSettle();
          expect(find.byKey(key).hitTestable(), findsOneWidget, reason: '$key');
        }
        await openEarnings(tester);
        for (final key in const [
          Key('payCommissionButton'),
          Key('driverInvoicesButton'),
        ]) {
          await tester.ensureVisible(find.byKey(key));
          await tester.pumpAndSettle();
          expect(find.byKey(key).hitTestable(), findsOneWidget, reason: '$key');
        }
        await tester.tap(find.byKey(const Key('nav_nav_home')));
        await tester.pumpAndSettle();

        // Pay from the banner opens the payment screen.
        await tester.tap(find.byKey(const Key('commissionBillingPay')));
        await tester.pumpAndSettle();
        expect(find.byType(CommissionPaymentScreen), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets('availability card paints its list tile on its own Material', (
      tester,
    ) async {
      mockApi.statsJson = <String, dynamic>{
        'dailyEarnings': 0.0,
        'monthlyEarnings': 0.0,
        'totalSuccessful': 0,
        'dailyOrderCount': 0,
        'dailyCommission': 0.0,
        'monthlyCommission': 0.0,
        'totalCommissionDue': 0.0,
        'pendingOrdersCount': 0,
        'offeredOrdersCount': 0,
        'ordersReportCount': 0,
        'activeOrdersCount': 0,
        'isAvailable': true,
      };

      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();

      final availabilityTile = find.byKey(
        const Key('providerAvailabilityToggle'),
      );
      expect(availabilityTile, findsOneWidget);

      // Regression guard for:
      // "ListTile background color or ink splashes may be invisible."
      // The nearest structural surface must be a Material that owns the
      // availability background, never a decorated Container.
      Element? surface;
      tester.element(availabilityTile).visitAncestorElements((element) {
        if (element.widget is Material || element.widget is DecoratedBox) {
          surface = element;
          return false;
        }
        return true;
      });

      expect(surface, isNotNull);
      expect(
        surface!.widget,
        isA<Material>(),
        reason:
            'the availability card must be a Material, not a DecoratedBox '
            'with a background color',
      );
      expect(
        (surface!.widget as Material).color,
        appToneStyle(
          tester.element(availabilityTile),
          AppTone.success,
        ).background,
      );

      await tester.ensureVisible(availabilityTile);
      await tester.pumpAndSettle(const Duration(milliseconds: 100));
      await tester.tap(availabilityTile);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    });

    testWidgets(
      'pay now appears only with due commission and opens instructions',
      (tester) async {
        mockApi.statsJson = <String, dynamic>{
          'dailyEarnings': 0.0,
          'monthlyEarnings': 500.0,
          'totalSuccessful': 3,
          'dailyOrderCount': 0,
          'dailyCommission': 0.0,
          'monthlyCommission': 45.0,
          'totalCommissionDue': 45.0,
          'pendingOrdersCount': 0,
          'offeredOrdersCount': 0,
          'ordersReportCount': 0,
          'activeOrdersCount': 0,
          'isAvailable': true,
        };

        await tester.pumpWidget(
          screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
        );
        await tester.pumpAndSettle();

        await openEarnings(tester);
        final payButton = find.byKey(const Key('payCommissionButton'));
        await tester.ensureVisible(payButton);
        await tester.pumpAndSettle(const Duration(milliseconds: 100));
        expect(find.text('Pay now'), findsOneWidget);

        await tester.tap(payButton);
        await tester.pumpAndSettle();

        expect(find.text('Pay platform commission'), findsOneWidget);
        expect(find.text('+970569571995'), findsOneWidget);
        expect(find.text('Copy WhatsApp number'), findsOneWidget);
      },
    );

    testWidgets('pay now is hidden when no commission is due', (tester) async {
      mockApi.statsJson = <String, dynamic>{
        'dailyEarnings': 0.0,
        'monthlyEarnings': 0.0,
        'totalSuccessful': 0,
        'dailyOrderCount': 0,
        'dailyCommission': 0.0,
        'monthlyCommission': 0.0,
        'pendingOrdersCount': 0,
        'offeredOrdersCount': 0,
        'ordersReportCount': 0,
        'activeOrdersCount': 0,
        'isAvailable': true,
      };

      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();

      expect(find.text('Pay now'), findsNothing);
      await openEarnings(tester);
      expect(find.byKey(const Key('driverCommissionCard')), findsOneWidget);
      expect(find.byKey(const Key('payCommissionButton')), findsNothing);
      expect(find.text('Pay now'), findsNothing);
    });

    testWidgets('"Earnings history" under the earnings opens the history', (
      tester,
    ) async {
      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();

      await openEarnings(tester);
      final row = find.byKey(const Key('earningsHistoryRow'));
      await tester.ensureVisible(row);
      await tester.pumpAndSettle();
      await tester.tap(row);
      await tester.pumpAndSettle();

      expect(find.byType(EarningsHistoryScreen), findsOneWidget);
      // The fixture server has no history: an error with retry, not zeros.
      expect(find.text("Couldn't load your earnings history."), findsOneWidget);
      expect(find.text('Retry'), findsOneWidget);
    });

    testWidgets('dispatches the service call, refreshes stats and snackbar', (
      tester,
    ) async {
      mockApi.statsJson = <String, dynamic>{
        'dailyEarnings': 0.0,
        'monthlyEarnings': 0.0,
        'totalSuccessful': 0,
        'dailyOrderCount': 0,
        'dailyCommission': 0.0,
        'monthlyCommission': 0.0,
        'pendingOrdersCount': 0,
        'offeredOrdersCount': 0,
        'ordersReportCount': 0,
        'activeOrdersCount': 0,
        'isAvailable': true,
      };

      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();
      final initialStatsRequests = mockApi.statsRequests;

      final availabilityTile = find.byKey(
        const Key('providerAvailabilityToggle'),
      );
      await tester.ensureVisible(availabilityTile);
      await tester.pumpAndSettle(const Duration(milliseconds: 100));

      final beforeCalls = mockApi.availabilityCalls.length;
      await tester.tap(availabilityTile);
      await tester.pumpAndSettle();

      // The provider service PUT becomes exactly one availability call.
      expect(mockApi.availabilityCalls.length, beforeCalls + 1);
      expect(mockApi.availabilityCalls.last, containsPair('available', false));

      // The screen refreshes the stats after a successful update.
      expect(mockApi.statsRequests, greaterThan(initialStatsRequests));

      // Success snackbar:
      expect(find.text('Availability updated'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('UX01-007 bottom system inset', () {
    testWidgets('the last action row clears a simulated navigation inset', (
      tester,
    ) async {
      mockApi.statsJson = <String, dynamic>{
        'dailyEarnings': 0.0,
        'monthlyEarnings': 0.0,
        'totalSuccessful': 0,
        'dailyOrderCount': 0,
        'dailyCommission': 0.0,
        'monthlyCommission': 0.0,
        'pendingOrdersCount': 0,
        'offeredOrdersCount': 0,
        'ordersReportCount': 0,
        'activeOrdersCount': 0,
        'isAvailable': true,
      };

      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();

      // Simulate a system navigation bar inset of 40 logical pixels.
      tester.view.viewPadding = const FakeViewPadding(
        left: 0,
        top: 0,
        right: 0,
        bottom: 40,
      );
      await tester.pumpAndSettle();

      final logicalHeight =
          tester.view.physicalSize.height / tester.view.devicePixelRatio;

      // The last row of the home.
      final lastTile = find.byKey(const Key('driverWorkSettingsRow'));
      expect(lastTile, findsOneWidget);
      await tester.ensureVisible(lastTile);
      await tester.pumpAndSettle(const Duration(milliseconds: 150));

      // The SafeArea wrapper keeps the last row above the system inset.
      final lowestBottom = tester.getRect(lastTile).bottom;
      expect(
        logicalHeight - lowestBottom,
        greaterThanOrEqualTo(39),
        reason: 'the provider dashboard must respect the 40px bottom inset',
      );
      tester.view.resetViewPadding();
      expect(tester.takeException(), isNull);
    });
  });

  group('UX01-005 theme/locale matrix', () {
    for (final (themeMode, locale, expectedTitle) in [
      (ThemeMode.dark, const Locale('en'), 'New requests'),
      (ThemeMode.light, const Locale('ar'), 'طلبات جديدة'),
      (ThemeMode.dark, const Locale('ar'), 'طلبات جديدة'),
    ]) {
      testWidgets(
        'renders the dashboard in ${themeMode.name}/${locale.languageCode}',
        (tester) async {
          mockApi.statsJson = <String, dynamic>{
            'dailyEarnings': 0.0,
            'monthlyEarnings': 0.0,
            'totalSuccessful': 0,
            'dailyOrderCount': 0,
            'dailyCommission': 0.0,
            'monthlyCommission': 0.0,
            'pendingOrdersCount': 1,
            'offeredOrdersCount': 0,
            'ordersReportCount': 0,
            'activeOrdersCount': 0,
            'isAvailable': true,
          };

          await tester.pumpWidget(
            screenHarness(themeMode: themeMode, locale: locale),
          );
          await tester.pumpAndSettle();

          expect(tester.takeException(), isNull);
          expect(find.text(expectedTitle), findsWidgets);

          if (locale.languageCode == 'ar') {
            expect(
              Directionality.of(tester.element(find.text(expectedTitle).first)),
              TextDirection.rtl,
            );
          }
        },
      );
    }
  });

  group('UX01-005 text scaling', () {
    testWidgets('dashboard renders without errors at 1.5x text scale', (
      tester,
    ) async {
      mockApi.statsJson = <String, dynamic>{
        'dailyEarnings': 0.0,
        'monthlyEarnings': 0.0,
        'totalSuccessful': 0,
        'dailyOrderCount': 0,
        'dailyCommission': 0.0,
        'monthlyCommission': 0.0,
        'pendingOrdersCount': 1,
        'offeredOrdersCount': 0,
        'ordersReportCount': 0,
        'activeOrdersCount': 0,
        'isAvailable': true,
      };

      tester.platformDispatcher.textScaleFactorTestValue = 1.5;
      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      try {
        await tester.pumpAndSettle();
        expect(find.text('Available for orders'), findsOneWidget);
        expect(tester.takeException(), isNull);
      } finally {
        tester.platformDispatcher.clearAllTestValues();
      }
    });
  });

  group('what is waiting opens on the first tap', () {
    Map<String, dynamic> stats({
      int pending = 0,
      int offered = 0,
      int active = 0,
    }) => <String, dynamic>{
      'dailyEarnings': 0,
      'monthlyEarnings': 0,
      'totalSuccessful': 0,
      'dailyOrderCount': 0,
      'pendingOrdersCount': pending,
      'offeredOrdersCount': offered,
      'ordersReportCount': 0,
      'activeOrdersCount': active,
      'isAvailable': true,
    };

    Future<void> tapKey(WidgetTester tester, String key) async {
      await tester.ensureVisible(find.byKey(Key(key)));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(Key(key)));
      await tester.pumpAndSettle();
    }

    testWidgets('an offer made after the lists loaded: the offers screen', (
      tester,
    ) async {
      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();

      // The driver offered meanwhile: the count says 1, the list on hand
      // is still the empty one loaded at start.
      mockApi.offeredOrders = [
        <String, dynamic>{
          '_id': 'offered-1',
          'type': 'product',
          'status': 'offered',
          'description': 'Falafel',
          'offeredPrice': 9,
          'offeredTime': 15,
        },
      ];
      mockApi.statsJson = stats(offered: 1);
      await tester.pump(const Duration(seconds: 30));
      await tester.pumpAndSettle();

      await tapKey(tester, 'statOfferedOrders');
      expect(find.byType(OfferedOrdersScreen), findsOneWidget);
      expect(find.text('Falafel'), findsOneWidget);
    });

    testWidgets('only a delivery under way: the active orders screen', (
      tester,
    ) async {
      mockApi.statsJson = stats(active: 1);
      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();

      await tapKey(tester, 'followDeliveryButton');
      expect(find.byType(ProviderActiveOrdersScreen), findsOneWidget);
    });

    testWidgets('new orders: the big button opens them once', (tester) async {
      mockApi.statsJson = stats(pending: 1);
      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('en')),
      );
      await tester.pumpAndSettle();
      // The screen opened by itself when the orders arrived; back home.
      if (find.byType(PendingOrdersScreen).evaluate().isNotEmpty) {
        Navigator.of(tester.element(find.byType(PendingOrdersScreen))).pop();
        await tester.pumpAndSettle();
      }
      mockApi.pendingOrders = [
        <String, dynamic>{
          '_id': 'pending-1',
          'type': 'product',
          'status': 'pending',
          'description': 'Shawarma',
        },
      ];

      await tapKey(tester, 'viewRequestsButton');
      expect(find.byType(PendingOrdersScreen), findsOneWidget);
      expect(find.byType(ProviderActiveOrdersScreen), findsNothing);
    });
  });

  // Up to 3 orders of one store with one driver (the owner, 2026-12-20).
  group('orders of one store', () {
    Map<String, dynamic> batchStats({
      required bool open,
      required int count,
      int pending = 0,
    }) => <String, dynamic>{
      'dailyEarnings': 0,
      'monthlyEarnings': 0,
      'totalSuccessful': 0,
      'dailyOrderCount': 0,
      'pendingOrdersCount': pending,
      'offeredOrdersCount': 0,
      'ordersReportCount': 0,
      'activeOrdersCount': count,
      'isAvailable': true,
      'storeBatch': {
        'open': open,
        'storeName': 'مطعم الباشا',
        'count': count,
        'max': 3,
      },
    };

    testWidgets(
      'room for more: the home says so and opens that store\'s orders '
      'under a banner',
      (tester) async {
        mockApi.statsJson = batchStats(open: true, count: 1);
        await tester.pumpWidget(
          screenHarness(themeMode: ThemeMode.light, locale: const Locale('ar')),
        );
        await tester.pumpAndSettle();

        final note = find.byKey(const Key('storeBatchOpenNote'));
        expect(note, findsOneWidget);
        expect(
          find.descendant(
            of: note,
            matching: find.textContaining('معك 1 من 3 من «مطعم الباشا»'),
          ),
          findsOneWidget,
        );

        // Its orders: the new orders screen with the store's banner.
        mockApi.pendingOrders = [
          <String, dynamic>{
            '_id': 'pending-2',
            'type': 'product',
            'status': 'pending',
            'description': 'شاورما',
          },
        ];
        await tester.ensureVisible(
          find.byKey(const Key('storeBatchSeeOrders')),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('storeBatchSeeOrders')));
        await tester.pumpAndSettle();
        expect(find.byType(PendingOrdersScreen), findsOneWidget);
        final banner = find.byKey(const Key('storeBatchListBanner'));
        expect(banner, findsOneWidget);
        expect(
          find.descendant(
            of: banner,
            matching: find.textContaining('طلبات جديدة من «مطعم الباشا»'),
          ),
          findsOneWidget,
        );
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets('three of the store: the full note, no button', (tester) async {
      mockApi.statsJson = batchStats(open: false, count: 3);
      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('ar')),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeBatchOpenNote')), findsNothing);
      expect(find.byKey(const Key('storeBatchSeeOrders')), findsNothing);
      expect(
        find.textContaining('معك 3 طلبات من «مطعم الباشا»'),
        findsOneWidget,
      );
    });

    testWidgets('one ordinary order: no store note', (tester) async {
      final stats = batchStats(open: false, count: 1)..remove('storeBatch');
      mockApi.statsJson = stats;
      await tester.pumpWidget(
        screenHarness(themeMode: ThemeMode.light, locale: const Locale('ar')),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeBatchOpenNote')), findsNothing);
      expect(find.byKey(const Key('storeBatchFullNote')), findsNothing);
    });
  });
}

class _RecordingSessionGateway implements AuthGateway {
  @override
  Future<Map<String, dynamic>> login(String a, String b, String c) async => {
    'error': 'unused',
  };

  @override
  Future<Map<String, dynamic>> register(
    String a,
    String b,
    String c,
    String d,
    String e,
    String f, {
    String governorate = '',
    bool privacyPolicy = true,
    String commissionPlan = '',
    String repCode = '',
    VehiclePapers? papers,
    void Function(double)? onProgress,
  }) async => {'error': 'unused'};

  @override
  Future<Map<String, dynamic>> validateSession(String token) async => {
    'error': 'unused',
  };
}

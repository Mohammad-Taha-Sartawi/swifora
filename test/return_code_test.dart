// The return code (services/storeReturns.js on the server; the owner,
// 2026-12-13): the driver's panel waits 10 minutes for the customer, then
// offers «استرجاع» and the code; the store sees the code and its stage.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/delivery_return_panel.dart';
import 'package:swifora/widgets/handover_code_dialog.dart';

Widget _app(Widget child) => MaterialApp(
  theme: AppTheme.light,
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: Scaffold(body: child),
);

void main() {
  Future<({int started, int code})> pumpPanel(
    WidgetTester tester,
    Map issue,
  ) async {
    var started = 0;
    var code = 0;
    await tester.pumpWidget(
      _app(
        DeliveryReturnPanel(
          orderId: 'o1',
          issue: issue,
          busy: false,
          onStartReturn: () => started++,
          onEnterCode: () => code++,
        ),
      ),
    );
    await tester.pump();
    return (started: started, code: code);
  }

  testWidgets('while waiting the driver sees the countdown and no return yet', (
    tester,
  ) async {
    final until = DateTime.now().add(const Duration(minutes: 9, seconds: 30));
    await pumpPanel(tester, {
      'waitUntil': until.toUtc().toIso8601String(),
      'storeReturn': true,
      'returnStarted': false,
    });
    expect(find.byKey(const Key('returnWait:o1')), findsOneWidget);
    expect(find.textContaining('9:'), findsOneWidget);
    expect(find.byKey(const Key('returnStart:o1')), findsNothing);
    // Let the periodic timer go before the test ends.
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('the wait runs on the server clock, not the phone\'s', (
    tester,
  ) async {
    // The phone is an hour ahead of the server: by its own clock the wait
    // ended long ago, and «استرجاع» would be refused by the server.
    final server = DateTime.now().subtract(const Duration(hours: 1));
    await pumpPanel(tester, {
      'serverNow': server.toUtc().toIso8601String(),
      'waitUntil': server
          .add(const Duration(minutes: 4, seconds: 30))
          .toUtc()
          .toIso8601String(),
      'storeReturn': true,
      'returnStarted': false,
    });
    expect(find.byKey(const Key('returnWait:o1')), findsOneWidget);
    expect(find.textContaining('4:'), findsOneWidget);
    expect(find.byKey(const Key('returnStart:o1')), findsNothing);
    await tester.pumpWidget(const SizedBox());

    // An hour behind: its own clock would show 64 minutes left.
    final ahead = DateTime.now().add(const Duration(hours: 1));
    await pumpPanel(tester, {
      'serverNow': ahead.toUtc().toIso8601String(),
      'waitUntil': ahead
          .subtract(const Duration(seconds: 1))
          .toUtc()
          .toIso8601String(),
      'storeReturn': true,
      'returnStarted': false,
    });
    expect(find.byKey(const Key('returnWait:o1')), findsNothing);
    expect(find.byKey(const Key('returnStart:o1')), findsOneWidget);
  });

  testWidgets(
    'after the wait «استرجاع» shows, then the code button once pressed',
    (tester) async {
      var started = 0;
      var code = 0;
      Widget panel(bool returnStarted) => _app(
        DeliveryReturnPanel(
          orderId: 'o1',
          issue: {
            'waitUntil': DateTime.now()
                .subtract(const Duration(seconds: 5))
                .toUtc()
                .toIso8601String(),
            'storeReturn': true,
            'returnStarted': returnStarted,
          },
          busy: false,
          onStartReturn: () => started++,
          onEnterCode: () => code++,
        ),
      );
      await tester.pumpWidget(panel(false));
      await tester.tap(find.byKey(const Key('returnStart:o1')));
      expect(started, 1);
      expect(find.byKey(const Key('returnCode:o1')), findsNothing);

      await tester.pumpWidget(panel(true));
      expect(find.byKey(const Key('returnStarted:o1')), findsOneWidget);
      await tester.tap(find.byKey(const Key('returnCode:o1')));
      expect(code, 1);
    },
  );

  testWidgets(
    'a refusal needs no wait; an ordinary order is left to the team',
    (tester) async {
      await pumpPanel(tester, {
        'waitUntil': null,
        'storeReturn': true,
        'returnStarted': false,
      });
      expect(find.byKey(const Key('returnStart:o1')), findsOneWidget);

      await pumpPanel(tester, {
        'waitUntil': null,
        'storeReturn': false,
        'returnStarted': false,
      });
      expect(find.byKey(const Key('returnTeam:o1')), findsOneWidget);
      expect(find.byKey(const Key('returnStart:o1')), findsNothing);
    },
  );

  testWidgets(
    'the return code dialog returns the 4 digits typed (Arabic too)',
    (tester) async {
      String? result;
      await tester.pumpWidget(
        _app(
          Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                result = await showReturnCodeDialog(
                  context,
                  order: {
                    'goodsPrice': 30,
                    'store': {'name': 'مطعم الزيتون'},
                  },
                );
              },
              child: const Text('open'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('returnCodeDialog')), findsOneWidget);
      expect(find.textContaining('مطعم الزيتون'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('returnCodeField')), '٤٢٠٧');
      await tester.pump();
      await tester.tap(find.byKey(const Key('returnCodeSend')));
      await tester.pumpAndSettle();
      expect(result, '4207');
    },
  );

  test(
    'the store order carries the return code and the kept-by-driver stage',
    () {
      final returning = StoreOrderItem.fromJson({
        'id': 's1',
        'status': 'ready',
        'description': 'x',
        'delivery': {'stage': 'returning', 'returnCode': '0381'},
      });
      expect(returning.deliveryStage, StoreDeliveryStage.returning);
      expect(returning.returnCode, '0381');

      final kept = StoreOrderItem.fromJson({
        'id': 's2',
        'status': 'ready',
        'description': 'x',
        'delivery': {'stage': 'kept_by_driver'},
      });
      expect(kept.deliveryStage, StoreDeliveryStage.keptByDriver);
      expect(kept.returnCode, '');
    },
  );
}

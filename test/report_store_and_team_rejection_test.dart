// Audit 2026-12-10: customers and drivers can report a store, and a
// driver's offer refused by the team is not told as "another driver".
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/report_screen.dart';
import 'package:swifora/widgets/store_report.dart';

import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  Future<void> openChooser(WidgetTester tester, List<String> types) async {
    await tester.pumpWidget(
      harness.app(
        Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                key: const Key('openReport'),
                onPressed: () =>
                    showReportChooser(context, token: 't', types: types),
                child: const Text('report'),
              ),
            ),
          ),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.tap(find.byKey(const Key('openReport')));
    await tester.pumpAndSettle();
  }

  testWidgets('the customer reports a driver or a store', (tester) async {
    await openChooser(tester, const ['driver', 'store']);
    expect(find.text('الابلاغ عن سائق'), findsOneWidget);
    expect(find.text('الابلاغ عن متجر'), findsOneWidget);
    expect(find.byKey(const Key('reportAbout:user')), findsNothing);

    await tester.tap(find.byKey(const Key('reportAbout:store')));
    await tester.pumpAndSettle();
    final screen = tester.widget<ReportScreen>(find.byType(ReportScreen));
    expect(screen.reportType, 'store');
    expect(screen.title, 'الابلاغ عن متجر');
  });

  testWidgets('the driver reports a customer or a store', (tester) async {
    await openChooser(tester, const ['user', 'store']);
    expect(find.text('الابلاغ عن زبون'), findsOneWidget);
    expect(find.text('الابلاغ عن متجر'), findsOneWidget);
    expect(find.byKey(const Key('reportAbout:driver')), findsNothing);

    await tester.tap(find.byKey(const Key('reportAbout:user')));
    await tester.pumpAndSettle();
    expect(
      tester.widget<ReportScreen>(find.byType(ReportScreen)).reportType,
      'user',
    );
  });

  test('the home screens open the chooser with the right kinds', () {
    final customer = File('lib/screens/home_screen.dart').readAsStringSync();
    expect(customer, contains("types: const ['driver', 'store']"));
    final driver = File(
      'lib/screens/provider_home_screen.dart',
    ).readAsStringSync();
    expect(driver, contains("types: const ['user', 'store']"));
  });

  test('a refusal by the team says so, to the driver and the customer', () {
    for (final path in [
      'lib/screens/provider_home_screen.dart',
      'lib/screens/offered_orders_screen.dart',
    ]) {
      final source = File(path).readAsStringSync();
      expect(source, contains("data['byAdmin'] == true"), reason: path);
      expect(source, contains("'offer_rejected_by_team_body'"), reason: path);
    }
    final offers = File(
      'lib/screens/order_offers_screen.dart',
    ).readAsStringSync();
    expect(offers, contains("data['byAdmin'] == true"));
    expect(offers, contains("'offer_removed_by_team'"));
  });
}

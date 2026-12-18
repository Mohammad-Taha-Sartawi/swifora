// «بلّغ» from an order (the owner, 2026-12-18): the customer reports the
// driver or the store of their order, the driver the customer or the store,
// with no ID to type: the server finds who from the order.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/report_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_report.dart';

class _Reports extends ReportService {
  final List<Map<String, Object>> sent = [];

  @override
  Future<List<Map<String, dynamic>>> getMyReports(String token) async => [];

  @override
  Future<Map<String, dynamic>> submitReport({
    required String token,
    required String reportedPublicId,
    required String reportType,
    required String content,
    Map<String, String> about = const {},
  }) async {
    sent.add({
      'id': reportedPublicId,
      'type': reportType,
      'content': content,
      'about': about,
    });
    return {'success': true};
  }
}

Widget _app(Widget child, {Locale locale = const Locale('ar')}) => MaterialApp(
  theme: AppTheme.light,
  locale: locale,
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: Scaffold(body: Center(child: child)),
);

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  testWidgets('the driver reports the customer or the store of the order', (
    tester,
  ) async {
    final reports = _Reports();
    await tester.pumpWidget(
      _app(
        ReportOrderButtons(
          token: 't',
          about: const {'orderId': 'o1'},
          types: const ['user', 'store'],
          service: reports,
        ),
      ),
    );
    expect(find.text('بلّغ عن الزبون'), findsOneWidget);
    expect(find.text('بلّغ عن المتجر'), findsOneWidget);

    await tester.tap(find.text('بلّغ عن الزبون'));
    await tester.pumpAndSettle();
    expect(find.text('البلاغ عن: زبون هالطلب'), findsOneWidget);
    expect(find.byKey(const Key('pasteReportedId')), findsNothing);

    // Nothing written: not sent.
    await tester.tap(find.text('إرسال البلاغ'));
    await tester.pumpAndSettle();
    expect(reports.sent, isEmpty);

    await tester.enterText(find.byType(TextFormField), 'ما رد على التلفون');
    await tester.tap(find.text('إرسال البلاغ'));
    await tester.pumpAndSettle();
    expect(reports.sent.single, {
      'id': '',
      'type': 'user',
      'content': 'ما رد على التلفون',
      'about': {'orderId': 'o1'},
    });
    // Back on the order.
    expect(find.text('بلّغ عن المتجر'), findsOneWidget);
  });

  testWidgets('the customer reports the driver, in English too', (
    tester,
  ) async {
    final reports = _Reports();
    await tester.pumpWidget(
      _app(
        ReportOrderButtons(
          token: 't',
          about: const {'orderId': 'o2'},
          types: const ['driver'],
          service: reports,
        ),
        locale: const Locale('en'),
      ),
    );
    await tester.tap(find.text('Report the driver'));
    await tester.pumpAndSettle();
    expect(find.text("About: This order's driver"), findsOneWidget);
    await tester.enterText(find.byType(TextFormField), 'Rude');
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();
    expect(reports.sent.single['type'], 'driver');
    expect(reports.sent.single['about'], {'orderId': 'o2'});
  });
}

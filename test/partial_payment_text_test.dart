// A partial payment confirmed with a code (owner request 2026-12-04): the
// driver was told "تم تأكيد دفع المستحقات" as if everything was paid. The
// app now says how much was paid, what is left and by when, as the
// notification from the server does.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/commission_payment_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/provider_service.dart';
import 'package:swifora/services/theme_service.dart';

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

class _Opener extends StatelessWidget {
  const _Opener(this.screen);
  final Widget screen;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: TextButton(
      onPressed: () => Navigator.push(
        context,
        MaterialPageRoute<bool>(builder: (_) => screen),
      ),
      child: const Text('open'),
    ),
  );
}

class _Server implements HttpClientAdapter {
  _Server(this.reply);
  final Map<String, dynamic> reply;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async => ResponseBody.fromString(
    jsonEncode(reply),
    200,
    headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    },
  );

  @override
  void close({bool force = false}) {}
}

Future<String> _confirmWith(
  WidgetTester tester,
  PaymentCodeResult result, {
  Locale locale = const Locale('ar'),
}) async {
  await tester.pumpWidget(
    _app(
      _Opener(
        CommissionPaymentScreen(
          dueAmount: 35.5,
          confirmCode: (_) async => result,
        ),
      ),
      locale: locale,
    ),
  );
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
  await tester.enterText(find.byKey(const Key('paymentCodeField')), '48213975');
  await tester.ensureVisible(find.byKey(const Key('paymentCodeSubmit')));
  await tester.tap(find.byKey(const Key('paymentCodeSubmit')));
  await tester.pump();
  final shown = tester
      .widgetList<Text>(find.byType(Text))
      .map((t) => t.data ?? '')
      .firstWhere((t) => t.contains('تم تأكيد') || t.contains('confirmed'));
  await tester.pumpAndSettle();
  return shown;
}

void main() {
  testWidgets('a partial payment says what was paid, what is left and by '
      'when', (tester) async {
    final text = await _confirmWith(
      tester,
      PaymentCodeResult(
        success: true,
        partial: true,
        amount: 20,
        remaining: 15.5,
        unfrozen: true,
        // 18:30 in Palestine (UTC+2 in December).
        payBy: DateTime.utc(2026, 12, 20, 16, 30),
      ),
    );
    expect(
      text,
      'تم تأكيد دفع 20 شيكل من عمولة المنصة وإعادة تفعيل حسابك. '
      'المتبقي عليك 15.50 شيكل، ادفعه قبل 20/12/2026 \u200E6:30 PM حتى لا تُجمَّد '
      'الخدمة لديك.',
    );
  });

  testWidgets('without a deadline (the account was not frozen)', (
    tester,
  ) async {
    expect(
      await _confirmWith(
        tester,
        const PaymentCodeResult(
          success: true,
          partial: true,
          amount: 20,
          remaining: 15,
        ),
      ),
      'تم تأكيد دفع 20 شيكل من عمولة المنصة. المتبقي عليك 15 شيكل.',
    );
  });

  testWidgets('in English', (tester) async {
    expect(
      await _confirmWith(
        tester,
        const PaymentCodeResult(
          success: true,
          partial: true,
          amount: 20,
          remaining: 15,
        ),
        locale: const Locale('en'),
      ),
      'Payment of 20 SHE of the platform commission confirmed. '
      'You still owe 15 SHE.',
    );
  });

  testWidgets('a full payment keeps its message', (tester) async {
    expect(
      await _confirmWith(
        tester,
        const PaymentCodeResult(success: true, amount: 35.5),
      ),
      'تم تأكيد دفع المستحقات',
    );
  });

  test(
    'the answer of the server is read as partial, with its deadline',
    () async {
      ApiConfig.initForTesting('http://127.0.0.1:1');
      MobileApiClient.testAdapter = _Server({
        'success': true,
        'partial': true,
        'amount': 20,
        'remaining': 15.5,
        'payBy': '2026-12-20T16:30:00.000Z',
        'unfrozen': true,
        'invoice': {'id': 'inv-1', 'code': 'S-1'},
      });
      addTearDown(() => MobileApiClient.testAdapter = null);

      final result = await ProviderService().confirmPaymentCode(
        't',
        '48213975',
      );
      expect(result.success, isTrue);
      expect(result.partial, isTrue);
      expect(result.remaining, 15.5);
      expect(result.payBy, DateTime.utc(2026, 12, 20, 16, 30));
      expect(result.unfrozen, isTrue);
    },
  );
}

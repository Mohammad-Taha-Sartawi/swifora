// The customer's delivery code ("رمز الاستلام"): the customer's card shows
// it with the note to give it only after receiving the order; the driver's
// window takes the code (Arabic digits too) or "the customer has no code".
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/delivery_code_card.dart';
import 'package:swifora/widgets/delivery_code_dialog.dart';

Widget _app(Widget home) => MaterialApp(
  theme: AppTheme.light,
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: home,
);

void main() {
  test('a store order on its way reads the customer code', () {
    final order = StoreOrderItem.fromJson({
      'id': 'o1',
      'status': 'ready',
      'delivery': {'stage': 'picked_up', 'deliveryCode': '0427'},
    });
    expect(order.deliveryCode, '0427');
    expect(
      StoreOrderItem.fromJson({'id': 'o1', 'status': 'ready'}).deliveryCode,
      '',
    );
  });

  testWidgets('the customer card shows the code and when to give it', (
    tester,
  ) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String?;
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    await tester.pumpWidget(
      _app(
        const Scaffold(
          body: SingleChildScrollView(child: DeliveryCodeCard(code: '0427')),
        ),
      ),
    );
    expect(find.text('رمز الاستلام'), findsOneWidget);
    expect(find.text('0427'), findsOneWidget);
    expect(
      find.textContaining(
        'فقط بعد ما تستلم طلبك وتتأكد منه',
        findRichText: true,
      ),
      findsOneWidget,
    );
    expect(find.text('إذا حدا غيرك رح يستلم، ابعتله الرمز.'), findsOneWidget);
    await tester.tap(find.byKey(const Key('deliveryCodeCopy')));
    await tester.pump();
    expect(copied, '0427');
    await tester.pump(const Duration(seconds: 5));
  });

  testWidgets('the driver types the code, Arabic digits too', (tester) async {
    DeliveryCodeAnswer? answer;
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async =>
                  answer = await showDeliveryCodeDialog(context),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('تسليم الطلب للزبون'), findsOneWidget);
    final send = find.byKey(const Key('deliveryCodeSend'));
    expect(tester.widget<ElevatedButton>(send).onPressed, isNull);

    await tester.enterText(find.byKey(const Key('deliveryCodeField')), '٠٤٢٧');
    await tester.pump();
    await tester.tap(send);
    await tester.pumpAndSettle();
    expect(answer?.code, '0427');
    expect(answer?.withoutCode, isFalse);
  });

  testWidgets('"the customer has no code" asks first, then answers so', (
    tester,
  ) async {
    DeliveryCodeAnswer? answer;
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async =>
                  answer = await showDeliveryCodeDialog(context),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('deliveryWithoutCode')));
    await tester.pumpAndSettle();
    expect(find.text('التسليم بدون رمز'), findsOneWidget);
    await tester.tap(find.text('اطلب التأكيد من الزبون'));
    await tester.pumpAndSettle();
    expect(answer?.withoutCode, isTrue);
    expect(answer?.code, isNull);
    expect(find.byKey(const Key('deliveryCodeDialog')), findsNothing);
  });
}

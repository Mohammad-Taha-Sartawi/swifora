// «رمز الاستلام» is a must (the owner, 2026-12-23): an order finished
// without its code waits for the customer or the team, the driver may still
// type the code, and every code is copied and pasted.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/my_orders_screen.dart';
import 'package:swifora/screens/provider_active_orders_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/localization_service.dart';
import 'package:swifora/widgets/awaiting_confirmation_box.dart';
import 'package:swifora/widgets/delivery_code_dialog.dart';
import 'package:swifora/widgets/handover_code_dialog.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _waiting({bool held = true}) => {
  '_id': 'w-1',
  'type': 'product',
  'status': 'fulfilling',
  'description': 'خبز وحليب',
  'location': 'الشارع الرئيسي',
  'phone': '0590000011',
  'createdAt': '2026-12-23T08:00:00.000Z',
  'acceptedAt': '2026-12-23T08:05:00.000Z',
  'fulfillingAt': '2026-12-23T08:10:00.000Z',
  'completionRequestedAt': '2026-12-23T08:20:00.000Z',
  'deliveryCodeRequired': true,
  'deliveredWithoutCode': held,
  'customerMustConfirm': held,
  'estimatedTime': 20,
  'price': 20,
};

void main() {
  late Ux03Harness harness;
  String? clipboard;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
    clipboard = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
          if (call.method == 'Clipboard.setData') {
            clipboard = (call.arguments as Map)['text'] as String?;
          }
          if (call.method == 'Clipboard.getData') return {'text': clipboard};
          return null;
        });
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, null);
    harness.dispose();
  });

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> pump(WidgetTester tester, Widget screen) async {
    await tester.pumpWidget(
      harness.app(
        screen,
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await settle(tester);
  }

  testWidgets('the driver waiting with no code may still type it', (
    tester,
  ) async {
    harness.api.activeOrders = [_waiting()];
    await pump(tester, const ProviderActiveOrdersScreen(token: 't'));
    expect(find.textContaining('سلّمت بدون رمز'), findsOneWidget);

    final type = find.byKey(const Key('codeWhileAwaiting'));
    await tester.ensureVisible(type);
    await settle(tester);
    await tester.tap(type);
    await settle(tester);
    expect(find.byKey(const Key('deliveryCodeDialog')), findsOneWidget);
    expect(
      find.byKey(const Key('deliveryWithoutCode')),
      findsNothing,
      reason: 'the customer is already asked',
    );
  });

  testWidgets('a passenger order only waits: no code to type', (tester) async {
    await pump(
      tester,
      Scaffold(
        body: AwaitingConfirmationBox(
          order: {..._waiting(held: false), 'deliveryCodeRequired': false},
          onCode: () {},
        ),
      ),
    );
    expect(find.byKey(const Key('codeWhileAwaiting')), findsNothing);
    expect(find.textContaining('سلّمت بدون رمز'), findsNothing);
  });

  testWidgets('the customer reads that nothing completes without them', (
    tester,
  ) async {
    for (final held in [true, false]) {
      harness.api.customerOrders = [_waiting(held: held)];
      await pump(
        tester,
        MyOrdersScreen(
          key: ValueKey(held),
          token: 't',
          statuses: const {'fulfilling'},
          titleKey: 'in_progress_orders_btn',
        ),
      );
      expect(
        find.textContaining('ما بيكتمل بدون تأكيدك'),
        held ? findsOneWidget : findsNothing,
      );
      expect(
        find.textContaining('يكتمل الطلب تلقائياً'),
        held ? findsNothing : findsOneWidget,
      );
    }
  });

  test('«ما معه الرمز» no longer promises 15 minutes', () {
    for (final lang in ['ar', 'en']) {
      expect(
        AppLocalization.getForLanguage(lang, 'delivery_without_code_message'),
        isNot(contains('15')),
      );
    }
  });

  testWidgets('the store copies its hand-over code', (tester) async {
    await pump(
      tester,
      const Scaffold(body: StoreHandoverCodeBox(code: '4821')),
    );
    await tester.tap(find.byKey(const Key('storeHandoverCodeCopy')));
    await tester.pump();
    expect(clipboard, '4821');
    expect(find.text('تم نسخ الرمز'), findsOneWidget);
    await tester.pump(const Duration(seconds: 5));
  });

  testWidgets('the driver pastes a code, also out of a whole message', (
    tester,
  ) async {
    DeliveryCodeAnswer? delivery;
    String? handover;
    await pump(
      tester,
      Builder(
        builder: (context) => Column(
          children: [
            TextButton(
              onPressed: () async =>
                  delivery = await showDeliveryCodeDialog(context),
              child: const Text('delivery'),
            ),
            TextButton(
              onPressed: () async =>
                  handover = await showHandoverCodeDialog(context, order: {}),
              child: const Text('handover'),
            ),
          ],
        ),
      ),
    );
    clipboard = 'رمز استلام طلبي من سويفورا: 0427\nأعطِه للسائق';
    await tester.tap(find.text('delivery'));
    await settle(tester);
    await tester.tap(find.byKey(const Key('deliveryCodePaste')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('deliveryCodeSend')));
    await settle(tester);
    expect(delivery?.code, '0427');

    clipboard = '٤٨٢١';
    await tester.tap(find.text('handover'));
    await settle(tester);
    await tester.tap(find.byKey(const Key('handoverCodePaste')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('handoverCodeSend')));
    await settle(tester);
    expect(handover, '4821');
  });
}

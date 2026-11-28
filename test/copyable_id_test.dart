// Account IDs can be copied wherever they are shown, and pasted into the
// report screen's ID field (digits only).
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/offered_orders_screen.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/copyable_id.dart';

import 'ux03_screen_harness.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  String? clipboard;

  setUp(() {
    clipboard = null;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
          switch (call.method) {
            case 'Clipboard.setData':
              clipboard = (call.arguments as Map)['text'] as String?;
              return null;
            case 'Clipboard.getData':
              return clipboard == null ? null : {'text': clipboard};
          }
          return null;
        });
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, null);
  });

  Widget app(Widget home) => MaterialApp(
    theme: AppTheme.light,
    locale: const Locale('en'),
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: Scaffold(body: Center(child: home)),
  );

  testWidgets('a tap copies the ID digits and says so', (tester) async {
    await tester.pumpWidget(
      app(const CopyableId(id: '81001', child: Text('ID 81001'))),
    );
    await tester.tap(find.byKey(const Key('copyId:81001')));
    await tester.pump();
    expect(clipboard, '81001');
    expect(find.text('ID 81001 copied'), findsOneWidget);
  });

  testWidgets('a long press copies too', (tester) async {
    await tester.pumpWidget(
      app(const CopyableId(id: '71001', child: Text('ID 71001'))),
    );
    await tester.longPress(find.byKey(const Key('copyId:71001')));
    await tester.pump();
    expect(clipboard, '71001');
  });

  testWidgets('pasting keeps the digits only', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    clipboard = 'ID ٨١٠٠١';
    expect(await pasteAccountId(controller), isTrue);
    expect(controller.text, '81001');

    clipboard = 'no digits here';
    expect(await pasteAccountId(controller), isFalse);
    expect(
      controller.text,
      '81001',
      reason: 'nothing to paste changes nothing',
    );

    clipboard = '1234567890123456';
    await pasteAccountId(controller);
    expect(controller.text, '123456789012');
  });

  testWidgets('the driver copies the customer ID from an offered order', (
    tester,
  ) async {
    final harness = Ux03Harness()..api.reset();
    addTearDown(harness.dispose);
    final order = {
      '_id': 'o-1',
      'type': 'product',
      'description': 'Bread',
      'phone': '0569571***',
      'area': 'Al-Bireh',
      'customerId': {'fullName': 'Mohamad Hussen', 'publicId': '611434882593'},
      'offeredPrice': 9,
      'offeredTime': 20,
    };
    harness.api.offeredOrders = [order];
    await tester.pumpWidget(
      harness.app(
        OfferedOrdersScreen(orders: [order], token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));

    await tester.tap(find.byKey(const Key('copyId:611434882593')));
    await tester.pump();
    expect(clipboard, '611434882593');
  });
}

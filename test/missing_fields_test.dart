// A failed form check says which fields are missing or wrong, as their
// labels read, from the top of the screen down, and goes to the first
// (widgets/missing_fields.dart; the owner, 2026-12-13), instead of
// "complete the required fields". The store's sign-up and creating an
// account are covered in stores_stage1_test.dart.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/create_order_screen.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/missing_fields.dart';

import 'ux03_screen_harness.dart';

Widget _app(Widget body) => MaterialApp(
  theme: AppTheme.light,
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: Scaffold(body: body),
);

String _shown(WidgetTester tester) => tester
    .widget<Text>(
      find.descendant(of: find.byType(SnackBar), matching: find.byType(Text)),
    )
    .data!;

void main() {
  group('the helper', () {
    const phoneKey = Key('phone');
    final formKey = GlobalKey<FormState>();
    final mapKey = GlobalKey();
    var mapChosen = false;
    bool? missing;

    Future<void> pumpForm(WidgetTester tester) async {
      mapChosen = false;
      missing = null;
      await tester.binding.setSurfaceSize(const Size(400, 600));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        _app(
          Form(
            key: formKey,
            child: SingleChildScrollView(
              child: Column(
                children: [
                  TextFormField(
                    initialValue: 'مطعم الزيتون',
                    decoration: const InputDecoration(labelText: 'اسم المتجر'),
                    validator: (v) => v!.isEmpty ? 'مطلوب' : null,
                  ),
                  // Its label is a text above it, not in its decoration.
                  const Text('رقم الجوال *'),
                  TextFormField(
                    key: phoneKey,
                    decoration: const InputDecoration(hintText: '05x xxx xxxx'),
                    validator: (v) => v!.isEmpty ? 'مطلوب' : null,
                  ),
                  SizedBox(key: mapKey, height: 900, child: const Text('map')),
                  TextFormField(
                    initialValue: 'abc',
                    decoration: const InputDecoration(
                      label: Text('البريد الإلكتروني:'),
                    ),
                    validator: (v) =>
                        v!.contains('@') ? null : 'بريد إلكتروني غير صالح',
                  ),
                  Builder(
                    builder: (context) => TextButton(
                      onPressed: () {
                        missing = showMissingFields(
                          context,
                          formKey.currentState!.validateGranularly(),
                          items: [
                            if (!mapChosen)
                              MissingItem(
                                'موقع المتجر على الخريطة مطلوب',
                                at: mapKey.currentContext,
                              ),
                          ],
                          names: {phoneKey: 'رقم الجوال *'},
                        );
                      },
                      child: const Text('send'),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    Future<void> send(WidgetTester tester) async {
      await tester.ensureVisible(find.text('send'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('send'));
      await tester.pump();
    }

    testWidgets(
      'names the fields and what is wrong, in the screen\'s order, and goes to the first',
      (tester) async {
        await pumpForm(tester);
        await send(tester);
        expect(missing, isTrue);
        // The map is between the phone and the email on the screen, and
        // so in the list; the names lose their star and colon.
        expect(
          _shown(tester),
          'راجع هذه الحقول:\n'
          '• رقم الجوال: مطلوب\n'
          '• موقع المتجر على الخريطة مطلوب\n'
          '• البريد الإلكتروني: بريد إلكتروني غير صالح',
        );
        // Far above the button: brought back into view.
        await tester.pumpAndSettle();
        final first = tester.getRect(find.byKey(phoneKey));
        expect(first.top, greaterThanOrEqualTo(0));
        expect(first.bottom, lessThanOrEqualTo(600));
        await tester.pumpAndSettle(const Duration(seconds: 11));
      },
    );

    testWidgets(
      'one thing missing is said on one line; nothing missing says nothing',
      (tester) async {
        await pumpForm(tester);
        await tester.enterText(find.byKey(phoneKey), '0599123456');
        await tester.enterText(find.byType(TextFormField).at(2), 'a@b.co');
        await send(tester);
        expect(missing, isTrue);
        expect(_shown(tester), 'موقع المتجر على الخريطة مطلوب');
        await tester.pumpAndSettle(const Duration(seconds: 5));

        mapChosen = true;
        await send(tester);
        expect(missing, isFalse);
        expect(find.byType(SnackBar), findsNothing);
      },
    );
  });

  group('a new order', () {
    late Ux03Harness harness;

    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
    });
    tearDown(() => harness.dispose());

    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    testWidgets('sending it empty says what is missing, the type first', (
      tester,
    ) async {
      await tester.pumpWidget(
        harness.app(
          CreateOrderScreen(user: Ux03Harness.customer, token: 'test-token'),
          themeMode: ThemeMode.light,
          locale: const Locale('ar'),
        ),
      );
      await settle(tester);
      // The account's own number is filled in: emptied to see it named.
      await tester.enterText(find.byKey(const Key('orderPhoneField')), '');
      final submit = find.byKey(const Key('submitOrderButton'));
      await tester.ensureVisible(submit);
      await settle(tester);
      await tester.tap(submit);
      await tester.pump();

      final lines = _shown(tester).split('\n');
      expect(lines.first, 'راجع هذه الحقول:');
      expect(lines[1], '• نوع الطلب: اختر ماذا نوصل لك');
      expect(lines[2], '• وصف الطلب: مطلوب');
      // Then the place, when the account's area is not enough, and:
      expect(lines, contains('• موقع التوصيل: مطلوب'));
      expect(lines.last, '• رقم الهاتف للتواصل: مطلوب');
      expect(
        lines.indexOf('• موقع التوصيل: مطلوب'),
        lessThan(lines.length - 1),
      );
      // The screen goes back up to where the type is chosen.
      await settle(tester);
      await settle(tester);
      final title = tester.getRect(find.text('ماذا تريد أن نوصل لك؟').first);
      expect(title.top, greaterThanOrEqualTo(0));
      expect(
        title.bottom,
        lessThanOrEqualTo(
          tester.view.physicalSize.height / tester.view.devicePixelRatio,
        ),
      );
      await tester.pumpAndSettle(const Duration(seconds: 11));
    });
  });
}

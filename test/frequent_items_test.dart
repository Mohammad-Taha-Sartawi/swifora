// "طلباتك المتكررة" on the new order screen (owner request 2026-12-04): the
// customer saves texts they order often and adds one to the description
// with a tap. Kept on the account through /users/frequent-items.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/create_order_screen.dart';

import 'ux03_screen_harness.dart';

void main() {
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

  Future<void> pumpScreen(WidgetTester tester, {Locale? locale}) async {
    await tester.pumpWidget(
      harness.app(
        CreateOrderScreen(user: Ux03Harness.customer, token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: locale ?? const Locale('en'),
      ),
    );
    await settle(tester);
  }

  TextField description(WidgetTester tester) =>
      tester.widget<TextField>(find.byType(TextField).first);

  Future<void> tapKey(WidgetTester tester, Key key) async {
    await tester.ensureVisible(find.byKey(key));
    await settle(tester);
    await tester.tap(find.byKey(key));
    await settle(tester);
  }

  testWidgets('saved items show newest first; a tap adds one to the '
      'description on its own line', (tester) async {
    harness.api.frequentItems = ['Bread and milk', 'Gas cylinder'];
    await pumpScreen(tester);

    expect(find.text('Your frequent items'), findsOneWidget);
    final first = tester.getTopLeft(
      find.byKey(const Key('frequentItem:Gas cylinder')),
    );
    final second = tester.getTopLeft(
      find.byKey(const Key('frequentItem:Bread and milk')),
    );
    expect(first.dx < second.dx || first.dy < second.dy, isTrue);

    await tapKey(tester, const Key('frequentItem:Gas cylinder'));
    expect(description(tester).controller!.text, 'Gas cylinder');
    await tapKey(tester, const Key('frequentItem:Bread and milk'));
    expect(
      description(tester).controller!.text,
      'Gas cylinder\nBread and milk',
    );
    expect(harness.api.createdOrders, isEmpty, reason: 'nothing is sent');
  });

  testWidgets('what is written can be saved once; it then shows as an item', (
    tester,
  ) async {
    await pumpScreen(tester);
    expect(
      find.text(
        'Write something you order often and save it, to add it with a tap next time.',
      ),
      findsOneWidget,
    );
    TextButton save() =>
        tester.widget<TextButton>(find.byKey(const Key('frequentItemSave')));
    expect(save().onPressed, isNull, reason: 'nothing written yet');

    await tester.enterText(
      find.byType(TextField).first,
      '  Medicine from the pharmacy ',
    );
    await settle(tester);
    expect(save().onPressed, isNotNull);
    await tapKey(tester, const Key('frequentItemSave'));

    expect(harness.api.frequentItems, ['Medicine from the pharmacy']);
    expect(find.text('Saved to your frequent items.'), findsOneWidget);
    expect(
      find.byKey(const Key('frequentItem:Medicine from the pharmacy')),
      findsOneWidget,
    );
    expect(save().onPressed, isNull, reason: 'already saved');
  });

  testWidgets('an item can be removed', (tester) async {
    harness.api.frequentItems = ['Bread and milk', 'Gas cylinder'];
    await pumpScreen(tester);

    final chip = find.byKey(const Key('frequentItem:Bread and milk'));
    await tester.ensureVisible(chip);
    await settle(tester);
    await tester.tap(
      find.descendant(
        of: chip,
        matching: find.byTooltip('Remove from your frequent items'),
      ),
    );
    await settle(tester);

    expect(harness.api.frequentItems, ['Gas cylinder']);
    expect(chip, findsNothing);
    expect(description(tester).controller!.text, isEmpty);
  });

  testWidgets('a text longer than the server keeps is not sent', (
    tester,
  ) async {
    await pumpScreen(tester);
    await tester.enterText(find.byType(TextField).first, 'x' * 101);
    await settle(tester);
    await tapKey(tester, const Key('frequentItemSave'));

    expect(harness.api.frequentItems, isEmpty);
    expect(
      find.text('Only a text of up to 100 characters can be saved.'),
      findsOneWidget,
    );
  });

  testWidgets('a full list is explained, in Arabic too', (tester) async {
    harness.api.frequentItemsFailCode = 'TOO_MANY_ITEMS';
    await pumpScreen(tester, locale: const Locale('ar'));
    expect(find.text('طلباتك المتكررة'), findsOneWidget);
    await tester.enterText(find.byType(TextField).first, 'خبز');
    await settle(tester);
    await tapKey(tester, const Key('frequentItemSave'));

    expect(
      find.text('لا يمكن حفظ أكثر من 50. احذف واحداً أولاً.'),
      findsOneWidget,
    );
    expect(harness.api.frequentItems, isEmpty);
  });

  testWidgets('if the list cannot be loaded the order is written as before', (
    tester,
  ) async {
    harness.api.frequentItemsLoadFails = true;
    await pumpScreen(tester);
    expect(find.byKey(const Key('frequentItemsSection')), findsNothing);
    expect(find.byKey(const Key('submitOrderButton')), findsOneWidget);
  });
}

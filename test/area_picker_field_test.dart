import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';

const _choices = [
  AreaChoice('رام الله والبيرة', 'من رام الله نفسها'),
  AreaChoice('Al-Bireh', 'البيرة'),
  AreaChoice('Bir Zeit', 'بيرزيت'),
  AreaChoice('Beitunia', 'بيتونيا'),
  AreaChoice("Deir Ghassana (Bani Zeid)", 'دير غسانة بني زيد'),
];

Future<GlobalKey<FormFieldState<String>>> _pump(
  WidgetTester tester, {
  List<String?>? changes,
  bool enabled = true,
}) async {
  final key = GlobalKey<FormFieldState<String>>();
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: Form(
          child: AreaPickerField(
            key: key,
            choices: enabled ? _choices : const [],
            onChanged: enabled ? (v) => changes?.add(v) : null,
            decoration: const InputDecoration(labelText: 'City / Village'),
            validator: (v) => v == null ? 'required' : null,
          ),
        ),
      ),
    ),
  );
  return key;
}

void main() {
  test('search folds the letters people write either way', () {
    List<String> find(String q) =>
        filterAreaChoices(_choices, q).map((c) => c.value).toList();
    expect(find(''), hasLength(5));
    // ة/ه and without «ال»; «رام الله والبيرة» holds it too.
    expect(find('بيره'), ['رام الله والبيرة', 'Al-Bireh']);
    expect(find('البيرة'), ['رام الله والبيرة', 'Al-Bireh']);
    expect(find('بيرز'), ['Bir Zeit']);
    expect(find('bir zeit'), ['Bir Zeit']); // the English stored name
    expect(find('بني زيد'), ['Deir Ghassana (Bani Zeid)']);
    expect(find('إبرة'), isEmpty);
    expect(normalizeAreaSearch('أَرِيحا'), normalizeAreaSearch('اريحا'));
  });

  testWidgets('a tap opens the list; typing narrows it; a tap picks', (
    tester,
  ) async {
    final changes = <String?>[];
    final key = await _pump(tester, changes: changes);

    await tester.tap(find.byType(AreaPickerField));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('areaPickerSearch')), findsOneWidget);
    for (final c in _choices) {
      expect(find.byKey(Key('areaPickerOption:${c.value}')), findsOneWidget);
    }

    await tester.enterText(find.byKey(const Key('areaPickerSearch')), 'بيرز');
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('areaPickerOption:Bir Zeit')), findsOneWidget);
    expect(find.byKey(const Key('areaPickerOption:Al-Bireh')), findsNothing);

    await tester.tap(find.byKey(const Key('areaPickerOption:Bir Zeit')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('areaPickerSearch')), findsNothing);
    expect(key.currentState!.value, 'Bir Zeit');
    expect(changes, ['Bir Zeit']);
    expect(find.text('بيرزيت'), findsOneWidget); // the label shows in the field
  });

  testWidgets('no match says so', (tester) async {
    await _pump(tester);
    await tester.tap(find.byType(AreaPickerField));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('areaPickerSearch')), 'xyz');
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('areaPickerEmpty')), findsOneWidget);
  });

  testWidgets('without a governorate the field is shut and required', (
    tester,
  ) async {
    final key = await _pump(tester, enabled: false);
    await tester.tap(find.byType(AreaPickerField));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('areaPickerSearch')), findsNothing);
    expect(key.currentState!.validate(), isFalse);
  });

  testWidgets('clearing from outside empties the field', (tester) async {
    final key = await _pump(tester);
    key.currentState!.didChange('Al-Bireh');
    await tester.pump();
    expect(find.text('البيرة'), findsOneWidget);
    key.currentState!.didChange(null);
    await tester.pump();
    expect(find.text('البيرة'), findsNothing);
  });
}

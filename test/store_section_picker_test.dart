import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_section_picker.dart';
import 'package:swifora/widgets/store_section_visual.dart';

const _sections = [
  StoreSection(id: 'food', name: 'مطاعم'),
  StoreSection(id: 'pharmacy', name: 'صيدليات'),
  StoreSection(id: 'gas', name: 'مياه وغاز'),
  StoreSection(id: 'kids', name: 'مستلزمات أطفال'),
];

void main() {
  Future<List<StoreSection?>> open(
    WidgetTester tester, {
    String? selectedId,
  }) async {
    final picked = <StoreSection?>[];
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light,
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                onPressed: () async => picked.add(
                  await showStoreSectionPicker(
                    context,
                    sections: _sections,
                    selectedId: selectedId,
                  ),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    return picked;
  }

  testWidgets('shows every section with its icon, and returns the one tapped', (
    tester,
  ) async {
    final picked = await open(tester);

    expect(find.text('اختر قسم متجرك'), findsOneWidget);
    for (final section in _sections) {
      expect(
        find.byKey(Key('storeSectionOption:${section.id}')),
        findsOneWidget,
      );
    }
    expect(find.byIcon(Icons.water_drop), findsOneWidget);
    expect(find.byIcon(Icons.child_friendly), findsOneWidget);

    await tester.tap(find.byKey(const Key('storeSectionOption:gas')));
    await tester.pumpAndSettle();
    expect(picked.single?.id, 'gas');
  });

  testWidgets('search narrows the sections, folding Arabic letters', (
    tester,
  ) async {
    await open(tester);

    await tester.enterText(
      find.byKey(const Key('storeSectionSearch')),
      'صيدلي',
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('storeSectionOption:pharmacy')),
      findsOneWidget,
    );
    expect(find.byKey(const Key('storeSectionOption:food')), findsNothing);

    await tester.enterText(
      find.byKey(const Key('storeSectionSearch')),
      'اطفال',
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeSectionOption:kids')), findsOneWidget);
    expect(find.byKey(const Key('storeSectionOption:food')), findsNothing);

    await tester.enterText(
      find.byKey(const Key('storeSectionSearch')),
      'سيارات',
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeSectionNoMatch')), findsOneWidget);
  });

  testWidgets('closing the sheet picks nothing', (tester) async {
    final picked = await open(tester, selectedId: 'food');
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();
    expect(picked.single, isNull);
  });

  test('the new sections have icons of their own', () {
    IconData icon(String name) => StoreSectionVisual.forName(name).icon;
    expect(icon('حلويات'), Icons.cake);
    expect(icon('قهوة وكافيهات'), Icons.local_cafe);
    expect(icon('عصائر ومشروبات'), Icons.local_drink);
    expect(icon('لحوم ودواجن'), Icons.kebab_dining);
    expect(icon('أسماك'), Icons.set_meal);
    expect(icon('ألبان وأجبان'), Icons.egg_alt);
    expect(icon('بهارات وعطارة'), Icons.soup_kitchen);
    expect(icon('مياه وغاز'), Icons.water_drop);
    expect(icon('إلكترونيات وجوالات'), Icons.devices);
    expect(icon('أجهزة كهربائية'), Icons.devices);
    expect(icon('أدوات منزلية ومنظفات'), Icons.cleaning_services);
    expect(icon('أدوات بناء وعدة'), Icons.hardware);
    expect(icon('أثاث ومفروشات'), Icons.chair);
    expect(icon('عطور وتجميل'), Icons.spa);
    expect(icon('ساعات ومجوهرات'), Icons.watch);
    expect(icon('بصريات ونظارات'), Icons.visibility);
    expect(icon('مستلزمات أطفال'), Icons.child_friendly);
    expect(icon('رياضة ولياقة'), Icons.sports_soccer);
    expect(icon('ورود ونباتات'), Icons.local_florist);
    expect(icon('مستلزمات حيوانات أليفة'), Icons.pets);
    expect(icon('قطع سيارات'), Icons.car_repair);
    expect(icon('ألعاب أطفال'), Icons.toys);
  });
}

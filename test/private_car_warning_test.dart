import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/services/driver_vehicle.dart';
import 'package:swifora/widgets/ui/private_car_warning.dart';

/// «احذر» before a private car prices a ride (the owner, 2026-12-21).
void main() {
  bool? answer;

  Future<void> open(WidgetTester tester, Map<String, dynamic> order) async {
    answer = null;
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: FilledButton(
                key: const Key('openOffer'),
                onPressed: () async {
                  answer = await confirmPrivateCarRide(context, order);
                },
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const Key('openOffer')));
    await tester.pumpAndSettle();
  }

  tearDown(() => DriverVehicle.type = '');

  test('the driver profile sets the vehicle; a customer never does', () {
    UserModel.fromJson({'id': 'c', 'role': 'customer', 'vehicleType': 'x'});
    expect(DriverVehicle.type, '');
    final driver = UserModel.fromJson({
      'id': 'd',
      'role': 'provider',
      'vehicleType': 'private_car',
    });
    expect(driver.vehicleType, 'private_car');
    expect(DriverVehicle.type, 'private_car');
    expect(DriverVehicle.warnsFor({'type': 'people'}), isTrue);
    expect(DriverVehicle.warnsFor({'type': 'product'}), isFalse);
    UserModel.fromJson({'id': 'd', 'role': 'provider', 'vehicleType': 'public_car'});
    expect(DriverVehicle.warnsFor({'type': 'people'}), isFalse);
  });

  testWidgets('a private car must tick the box before going on', (
    tester,
  ) async {
    DriverVehicle.type = 'private_car';
    await open(tester, {'type': 'people'});

    expect(find.byKey(const Key('privateCarWarning')), findsOneWidget);
    expect(find.text('احذر'), findsOneWidget);
    expect(find.textContaining('إنت غير مخوّل بنقل ركاب'), findsOneWidget);
    final go = find.byKey(const Key('privateCarWarningGo'));
    expect(tester.widget<FilledButton>(go).onPressed, isNull);

    await tester.tap(find.byKey(const Key('privateCarWarningRead')));
    await tester.pumpAndSettle();
    expect(tester.widget<FilledButton>(go).onPressed, isNotNull);
    await tester.tap(go);
    await tester.pumpAndSettle();
    expect(answer, isTrue);
    expect(find.byKey(const Key('privateCarWarning')), findsNothing);
  });

  testWidgets('«رجوع» stops the offer', (tester) async {
    DriverVehicle.type = 'private_car';
    await open(tester, {'type': 'people'});
    await tester.tap(find.byKey(const Key('privateCarWarningBack')));
    await tester.pumpAndSettle();
    expect(answer, isFalse);
  });

  testWidgets('no warning for a public car, a product, or no vehicle set', (
    tester,
  ) async {
    for (final (vehicle, type) in [
      ('public_car', 'people'),
      ('private_car', 'product'),
      ('', 'people'),
    ]) {
      DriverVehicle.type = vehicle;
      await open(tester, {'type': type});
      expect(find.byKey(const Key('privateCarWarning')), findsNothing);
      expect(answer, isTrue, reason: '$vehicle $type');
    }
  });
}

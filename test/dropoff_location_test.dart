// The exact delivery place on the map (the owner, 2026-12-10): the customer
// is asked for it under the address of a new order, the driver whose offer
// was accepted is led to that point, and the customer following the driver
// sees how far away the driver is.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:swifora/screens/order_tracking_screen.dart';
import 'package:swifora/screens/provider_active_orders_screen.dart';
import 'package:swifora/widgets/dropoff_pin_card.dart';
import 'package:swifora/widgets/ui/directions_button.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, {Map<String, dynamic>? dropoff}) => {
  '_id': id,
  'type': 'product',
  'status': 'accepted',
  'description': 'Bread and milk',
  'location': 'Main street, near the mosque',
  'area': 'Nablus',
  'governorate': 'Nablus',
  'phone': '0590000011',
  'createdAt': '2026-12-10T18:00:00.000Z',
  'acceptedAt': '2026-12-10T18:05:00.000Z',
  'estimatedTime': 20,
  'price': 20,
  'dropoff': ?dropoff,
};

void main() {
  late Ux03Harness harness;
  late List<Uri> launched;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
    launched = [];
    DirectionsButton.launch = (uri) async {
      launched.add(uri);
      return true;
    };
  });
  tearDown(() => harness.dispose());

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
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
  }

  group('the driver', () {
    const screen = ProviderActiveOrdersScreen(token: 'test-token');

    testWidgets('is led to the exact point the customer set', (tester) async {
      harness.api.activeOrders = [
        _order('a-1', dropoff: {'lat': 32.22111, 'lng': 35.25444}),
      ];
      await pump(tester, screen);

      final button = find.byKey(const Key('directions:a-1'));
      await tester.ensureVisible(button);
      await settle(tester);
      expect(
        find.descendant(of: button, matching: find.text('Way to the customer')),
        findsOneWidget,
      );
      await tester.tap(button);
      await settle(tester);
      expect(
        find.text("Open the way to the customer's place in:"),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const Key('directionsWaze')));
      await settle(tester);

      final uri = launched.single;
      expect(uri.queryParameters['ll'], '32.22111,35.25444');
      expect(uri.queryParameters.containsKey('q'), isFalse);
    });

    testWidgets('without a point, the written address as before', (
      tester,
    ) async {
      harness.api.activeOrders = [_order('a-1')];
      await pump(tester, screen);

      final button = find.byKey(const Key('directions:a-1'));
      await tester.ensureVisible(button);
      await settle(tester);
      expect(
        find.descendant(of: button, matching: find.text('Directions')),
        findsOneWidget,
      );
      await tester.tap(button);
      await settle(tester);
      await tester.tap(find.byKey(const Key('directionsGoogleMaps')));
      await settle(tester);
      expect(
        launched.single.queryParameters['destination'],
        'Main street, near the mosque، Nablus، فلسطين',
      );
    });
  });

  group('the customer', () {
    test('the point goes to the server as {lat, lng}', () {
      expect(DropoffPinCard.toJson(null), isNull);
      expect(DropoffPinCard.toJson(const LatLng(31.9, 35.2)), {
        'lat': 31.9,
        'lng': 35.2,
      });
    });

    testWidgets('is asked for the exact place, and can remove it', (
      tester,
    ) async {
      LatLng? value;
      await pump(
        tester,
        Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => DropoffPinCard(
              value: value,
              onChanged: (point) => setState(() => value = point),
            ),
          ),
        ),
      );
      expect(find.text('Set your exact place on the map'), findsOneWidget);
      expect(find.text('Set my place on the map'), findsOneWidget);
      expect(find.byKey(const Key('dropoffClear')), findsNothing);

      // As if chosen on the map.
      final state = tester.state<State>(find.byType(StatefulBuilder));
      // ignore: invalid_use_of_protected_member
      state.setState(() => value = const LatLng(31.9, 35.2));
      await settle(tester);
      expect(find.text('Your place is set on the map'), findsOneWidget);
      expect(find.text('Change the place'), findsOneWidget);

      await tester.tap(find.byKey(const Key('dropoffClear')));
      await settle(tester);
      expect(value, isNull);
      expect(find.text('Set your exact place on the map'), findsOneWidget);
    });

    testWidgets('sees how far away the driver is', (tester) async {
      final texts = <String>[];
      await pump(
        tester,
        Builder(
          builder: (context) {
            texts
              ..clear()
              ..add(
                OrderTrackingScreen.distanceText(
                  context,
                  const LatLng(31.90, 35.20),
                  const LatLng(31.92, 35.20),
                ),
              )
              ..add(
                OrderTrackingScreen.distanceText(
                  context,
                  const LatLng(31.900, 35.20),
                  const LatLng(31.903, 35.20),
                ),
              )
              ..add(
                OrderTrackingScreen.distanceText(
                  context,
                  const LatLng(31.9, 35.2),
                  const LatLng(31.9, 35.2),
                ),
              );
            return const SizedBox();
          },
        ),
      );
      expect(texts, [
        'The driver is 2.2 km away',
        'The driver is 330 m away',
        'The driver is 10 m away',
      ]);
    });
  });
}

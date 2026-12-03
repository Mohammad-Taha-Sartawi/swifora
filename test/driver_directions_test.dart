// A driver delivering an order opens the way to the delivery place in
// Google Maps or Waze. The order keeps the place as text (no coordinates),
// so the maps app searches for the place, the city/village and the
// governorate.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/provider_active_orders_screen.dart';
import 'package:swifora/widgets/ui/directions_button.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, String status) => {
  '_id': id,
  'type': 'product',
  'status': status,
  'description': 'Bread and milk',
  'location': 'Main street, near the mosque',
  'area': 'Nablus',
  'governorate': 'Nablus',
  'phone': '0590000011',
  'createdAt': '2026-11-19T18:00:00.000Z',
  'acceptedAt': '2026-11-19T18:05:00.000Z',
  'estimatedTime': 20,
  'price': 20,
};

void main() {
  late Ux03Harness harness;
  late List<Uri> launched;
  var launchSucceeds = true;
  const screen = ProviderActiveOrdersScreen(token: 'test-token');

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
    launched = [];
    launchSucceeds = true;
    DirectionsButton.launch = (uri) async {
      launched.add(uri);
      return launchSucceeds;
    };
  });
  tearDown(() => harness.dispose());

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> pump(WidgetTester tester) async {
    await tester.pumpWidget(
      harness.app(
        screen,
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
  }

  Future<void> openSheet(WidgetTester tester, String id) async {
    final button = find.byKey(Key('directions:$id'));
    await tester.ensureVisible(button);
    await settle(tester);
    await tester.tap(button);
    await settle(tester);
  }

  test('the destination is the place, then the city and the governorate', () {
    expect(
      DirectionsButton.destinationOf(_order('a-1', 'accepted')),
      'Main street, near the mosque، Nablus',
      reason: 'the same name twice is written once',
    );
    expect(DirectionsButton.destinationOf({'location': '  '}), isEmpty);
  });

  testWidgets('Google Maps gets the way to the delivery place', (tester) async {
    harness.api.activeOrders = [_order('a-1', 'accepted')];
    await pump(tester);

    await openSheet(tester, 'a-1');
    await tester.tap(find.byKey(const Key('directionsGoogleMaps')));
    await settle(tester);

    final uri = launched.single;
    expect(uri.host, 'www.google.com');
    expect(uri.path, '/maps/dir/');
    expect(uri.queryParameters, {
      'api': '1',
      'destination': 'Main street, near the mosque، Nablus',
      'travelmode': 'driving',
    });
  });

  testWidgets('Waze navigates to the delivery place', (tester) async {
    harness.api.activeOrders = [_order('f-1', 'fulfilling')];
    await pump(tester);

    await openSheet(tester, 'f-1');
    await tester.tap(find.byKey(const Key('directionsWaze')));
    await settle(tester);

    final uri = launched.single;
    expect(uri.host, 'waze.com');
    expect(uri.queryParameters['q'], 'Main street, near the mosque، Nablus');
    expect(uri.queryParameters['navigate'], 'yes');
  });

  testWidgets('closing the sheet opens nothing', (tester) async {
    harness.api.activeOrders = [_order('a-1', 'accepted')];
    await pump(tester);

    await openSheet(tester, 'a-1');
    await tester.tapAt(const Offset(10, 10));
    await settle(tester);
    expect(launched, isEmpty);
  });

  testWidgets('says so when no maps app opens', (tester) async {
    launchSucceeds = false;
    harness.api.activeOrders = [_order('a-1', 'accepted')];
    await pump(tester);

    await openSheet(tester, 'a-1');
    await tester.tap(find.byKey(const Key('directionsWaze')));
    await settle(tester);
    expect(find.text("Couldn't open the maps app."), findsOneWidget);
  });

  testWidgets('no button without a place to go to', (tester) async {
    harness.api.activeOrders = [
      {
        ..._order('a-1', 'accepted'),
        'location': '',
        'area': '',
        'governorate': '',
      },
    ];
    await pump(tester);
    expect(find.byKey(const Key('directions:a-1')), findsNothing);
  });
}

// The store's map link left the order's description (the owner,
// 2026-12-08): the driver opens the way to the store from its card.
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_contact_card.dart';
import 'package:swifora/widgets/ui/directions_button.dart';

Widget _card(Map<String, dynamic> order) => BlocProvider(
  create: (_) => AppBloc(),
  child: MaterialApp(
    theme: AppTheme.light,
    locale: const Locale('ar'),
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: Scaffold(
      body: Builder(
        builder: (context) =>
            StoreContactCard.forDriver(context, order) ?? const SizedBox(),
      ),
    ),
  ),
);

void main() {
  late List<Uri> launched;

  setUp(() {
    launched = [];
    DirectionsButton.launch = (uri) async {
      launched.add(uri);
      return true;
    };
  });

  testWidgets('"الطريق للمتجر" opens the store\'s point in the maps app', (
    tester,
  ) async {
    await tester.pumpWidget(
      _card({
        '_id': 'o1',
        'store': {
          'name': 'nimer',
          'phone': '0569571995',
          'area': 'Bethlehem',
          'location': {'lat': 31.90143, 'lng': 35.19502},
        },
      }),
    );
    expect(find.text('الطريق للمتجر'), findsOneWidget);

    await tester.tap(find.byKey(const Key('directionsToStore')));
    await tester.pumpAndSettle();
    expect(find.text('افتح الطريق إلى المتجر في:'), findsOneWidget);
    await tester.tap(find.byKey(const Key('directionsWaze')));
    await tester.pumpAndSettle();
    expect(launched.single.host, 'waze.com');
    expect(launched.single.queryParameters['ll'], '31.90143,35.19502');

    await tester.tap(find.byKey(const Key('directionsToStore')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('directionsGoogleMaps')));
    await tester.pumpAndSettle();
    expect(launched.last.queryParameters['destination'], '31.90143,35.19502');
  });

  testWidgets('"تطبيق خرائط آخر" offers every maps app on an Android phone', (
    tester,
  ) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    await tester.pumpWidget(
      _card({
        '_id': 'o1',
        'store': {
          'name': 'nimer',
          'phone': '0569571995',
          'location': {'lat': 31.9, 'lng': 35.2},
        },
      }),
    );
    await tester.tap(find.byKey(const Key('directionsToStore')));
    await tester.pumpAndSettle();
    expect(find.text('تطبيق خرائط آخر'), findsOneWidget);
    await tester.tap(find.byKey(const Key('directionsOtherApp')));
    await tester.pumpAndSettle();
    expect(launched.single.toString(), 'geo:0,0?q=31.9%2C35.2');
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('on an iPhone the other app is Apple Maps', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    await tester.pumpWidget(
      _card({
        '_id': 'o1',
        'store': {
          'name': 'nimer',
          'phone': '0569571995',
          'location': {'lat': 31.9, 'lng': 35.2},
        },
      }),
    );
    await tester.tap(find.byKey(const Key('directionsToStore')));
    await tester.pumpAndSettle();
    expect(find.text('خرائط Apple'), findsOneWidget);
    await tester.tap(find.byKey(const Key('directionsOtherApp')));
    await tester.pumpAndSettle();
    expect(launched.single.host, 'maps.apple.com');
    expect(launched.single.queryParameters['daddr'], '31.9,35.2');
    debugDefaultTargetPlatformOverride = null;
  });

  test('the place, not the way, when the customer only looks at it', () {
    expect(
      DirectionsButton.googleMapsUri('31.9,35.2', navigate: false).path,
      '/maps/search/',
    );
    final waze = DirectionsButton.wazeUri('31.9,35.2', navigate: false);
    expect(waze.queryParameters['ll'], '31.9,35.2');
    expect(waze.queryParameters.containsKey('navigate'), isFalse);
  });

  testWidgets('without a location there is no button', (tester) async {
    await tester.pumpWidget(
      _card({
        '_id': 'o1',
        'store': {'name': 'nimer', 'phone': '0569571995'},
      }),
    );
    expect(find.byKey(const Key('directionsToStore')), findsNothing);
  });
}

// The map's blue line and time of arrival (the approved look «الخريطة»,
// 2026-12-18): the route as the server sends it; the customer's tracking
// screen shows the minutes, the time of arrival and the distance, what the
// driver is doing (picking up at the store first), and the blue line; the
// store's screen shows the way to the store with «بيوصل محلك» and the
// driver; without a route both say so.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/app/app_event.dart';
import 'package:swifora/screens/driver_route_screen.dart';
import 'package:swifora/screens/order_tracking_screen.dart';
import 'package:swifora/screens/store_driver_tracking_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/order_route.dart';
import 'package:swifora/services/order_service.dart';
import 'package:swifora/widgets/order_route_map.dart';
import 'package:swifora/widgets/swifora_map.dart';

Widget _app(Widget child) => BlocProvider(
  create: (_) => AppBloc()..add(const SetLocale(Locale('ar'))),
  child: MaterialApp(
    locale: const Locale('ar'),
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: child,
  ),
);

Map<String, dynamic> _routeJson({
  String target = 'dropoff',
  bool withStore = true,
  bool approximate = false,
  bool stale = false,
  int seconds = 410,
}) => {
  'points': [
    [31.9038, 35.2034],
    [31.9100, 35.2137],
    [31.9200, 35.2200],
  ],
  'distanceMeters': 2140,
  'durationSeconds': seconds,
  'etaAt': DateTime.utc(2026, 12, 18, 13, 42).toIso8601String(),
  'target': target,
  'driver': {'lat': 31.9038, 'lng': 35.2034, 'updatedAt': null},
  'store': withStore ? {'lat': 31.91, 'lng': 35.2137} : null,
  'dropoff': target == 'dropoff' ? {'lat': 31.92, 'lng': 35.22} : null,
  'approximate': approximate,
  'stale': stale,
};

class _Orders extends OrderService {
  _Orders(this.order, this.route);

  final Map<String, dynamic> order;
  final OrderRoute? route;
  int routeCalls = 0;

  @override
  Future<Map<String, dynamic>> getOrder(String token, String orderId) async =>
      order;

  @override
  Future<OrderRoute?> getRoute(String token, String orderId) async {
    routeCalls++;
    return route;
  }
}

String _text(WidgetTester tester, String key) =>
    tester.widget<Text>(find.byKey(Key(key))).data ?? '';

void main() {
  setUp(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  test('the route as the server sends it', () {
    final route = OrderRoute.fromJson(_routeJson())!;
    expect(route.points, hasLength(3));
    expect(route.points.first, const LatLng(31.9038, 35.2034));
    expect(route.minutes, 7);
    expect(route.target, OrderRouteTarget.dropoff);
    expect(route.store, const LatLng(31.91, 35.2137));
    expect(route.dropoff, const LatLng(31.92, 35.22));
    expect(route.approximate, isFalse);
    // Half way lies between the first and the last point.
    expect(route.middle.latitude, inExclusiveRange(31.9038, 31.92));
    expect(
      OrderRoute.fromJson(_routeJson(target: 'store'))!.target,
      OrderRouteTarget.store,
    );
    // No line, or no driver: no route.
    expect(OrderRoute.fromJson(null), isNull);
    expect(OrderRoute.fromJson({'points': [], 'driver': null}), isNull);
    expect(OrderRoute.fromJson(_routeJson(seconds: 20))!.minutes, 1);
  });

  testWidgets('the customer: minutes, time of arrival, distance, the store '
      'first, the blue line', (tester) async {
    final service = _Orders({
      '_id': 'o1',
      'status': 'accepted',
      'storeName': 'بيتزا الحارة',
      'providerName': 'محمود سالم',
      'providerLocation': {'latitude': 31.9038, 'longitude': 35.2034},
      'dropoff': {'lat': 31.92, 'lng': 35.22},
    }, OrderRoute.fromJson(_routeJson()));
    await tester.pumpWidget(
      _app(OrderTrackingScreen(token: 't', orderId: 'o1', service: service)),
    );
    await tester.pump();
    await tester.pump();

    expect(_text(tester, 'routeMinutes'), '7 دقايق');
    expect(_text(tester, 'routeArrives'), contains('بيوصلك الساعة'));
    expect(_text(tester, 'routeArrives'), contains('2.1 كم'));
    expect(
      _text(tester, 'routeDoing'),
      'السائق رايح يستلم طلبك من بيتزا الحارة',
    );
    expect(find.byKey(const Key('routeNote')), findsNothing);
    expect(find.text('محمود سالم'), findsOneWidget);
    expect(find.byKey(const Key('trackingChat')), findsOneWidget);
    // The blue line and the marks.
    final lines = tester
        .widget<PolylineLayer>(find.byKey(const Key('routeLine')))
        .polylines;
    expect(lines.last.color, routeBlue);
    expect(lines.last.points, hasLength(3));
    expect(find.byKey(const Key('trackingStore')), findsOneWidget);
    expect(find.byKey(const Key('trackingDropoff')), findsOneWidget);
    expect(find.byKey(const Key('trackingDriver')), findsOneWidget);
    expect(find.byKey(const Key('routeEtaBubble')), findsOneWidget);
  });

  testWidgets('on the way to the customer; an estimate and an old position '
      'say so', (tester) async {
    final service = _Orders(
      {
        '_id': 'o1',
        'status': 'fulfilling',
        'providerName': 'محمود',
        'providerLocation': {'latitude': 31.9038, 'longitude': 35.2034},
      },
      OrderRoute.fromJson(
        _routeJson(withStore: false, approximate: true, stale: true),
      ),
    );
    await tester.pumpWidget(
      _app(OrderTrackingScreen(token: 't', orderId: 'o1', service: service)),
    );
    await tester.pump();
    await tester.pump();
    expect(_text(tester, 'routeDoing'), 'السائق جايك');
    expect(_text(tester, 'routeNote'), contains('وقت تقريبي'));
    expect(_text(tester, 'routeNote'), contains('5 دقايق'));
    expect(find.byKey(const Key('trackingStore')), findsNothing);
  });

  testWidgets('no route: the straight distance as before', (tester) async {
    final service = _Orders({
      '_id': 'o1',
      'status': 'accepted',
      'providerName': 'محمود',
      'providerLocation': {'latitude': 31.9038, 'longitude': 35.2034},
      'dropoff': {'lat': 31.92, 'lng': 35.22},
    }, null);
    await tester.pumpWidget(
      _app(OrderTrackingScreen(token: 't', orderId: 'o1', service: service)),
    );
    await tester.pump();
    await tester.pump();
    expect(find.byKey(const Key('routeMinutes')), findsNothing);
    expect(find.byKey(const Key('routeLine')), findsNothing);
    expect(find.byKey(const Key('trackingDistance')), findsOneWidget);
  });

  testWidgets('the store: the way to it, «بيوصل محلك», the driver', (
    tester,
  ) async {
    final service = _Orders(
      const {},
      OrderRoute.fromJson(_routeJson(target: 'store', seconds: 240)),
    );
    await tester.pumpWidget(
      _app(
        StoreDriverTrackingScreen(
          token: 't',
          orderId: 'o1',
          driverName: 'محمود سالم',
          driverPhone: '0599123456',
          service: service,
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(_text(tester, 'routeMinutes'), '4 دقايق');
    expect(_text(tester, 'routeArrives'), contains('بيوصل محلك الساعة'));
    expect(_text(tester, 'storeRouteDoing'), 'جهّز الطلب، السائق جاي يستلم');
    expect(find.byKey(const Key('storeRouteDriver')), findsOneWidget);
    // The store never sees the customer's place.
    expect(find.byKey(const Key('trackingDropoff')), findsNothing);
  });

  testWidgets('the store, no route (picked up or no position)', (tester) async {
    final service = _Orders(const {}, null);
    await tester.pumpWidget(
      _app(
        StoreDriverTrackingScreen(token: 't', orderId: 'o1', service: service),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.byKey(const Key('storeRouteNone')), findsOneWidget);
    expect(find.byKey(const Key('routeLine')), findsNothing);
    expect(service.routeCalls, 1);
  });

  // The one map of the app (the owner, 2026-12-20): held in Palestine, a
  // wrong place (Bangladesh) never shown; the driver sees the blue line.
  test('Palestine and nothing else', () {
    expect(isInPalestine(const LatLng(31.9038, 35.2034)), isTrue);
    expect(isInPalestine(const LatLng(31.5, 34.45)), isTrue, reason: 'Gaza');
    expect(isInPalestine(const LatLng(23.81, 90.41)), isFalse);
    expect(isInPalestine(const LatLng(0, 0)), isFalse);
    expect(isInPalestine(const LatLng(35.2034, 31.9038)), isFalse);
    expect(palestinePointOrNull(const LatLng(23.81, 90.41)), isNull);
  });

  testWidgets('a driver place outside Palestine is never shown', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        const Scaffold(
          body: OrderRouteMap(
            driver: LatLng(23.81, 90.41),
            dropoff: LatLng(31.92, 35.22),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.byKey(const Key('trackingDriver')), findsNothing);
    expect(find.byKey(const Key('trackingDropoff')), findsOneWidget);
    final camera = tester.widget<FlutterMap>(find.byType(FlutterMap)).options;
    expect(isInPalestine(camera.initialCenter), isTrue);
    expect(camera.cameraConstraint, isA<ContainCameraCenter>());
    expect(find.byKey(const Key('routeRecenter')), findsOneWidget);
  });

  testWidgets('the driver: the blue line to the store, then the spoken way', (
    tester,
  ) async {
    final service = _Orders(
      const {},
      OrderRoute.fromJson(_routeJson(seconds: 300)),
    );
    await tester.pumpWidget(
      _app(DriverRouteScreen(token: 't', orderId: 'o1', service: service)),
    );
    await tester.pump();
    await tester.pump();
    expect(find.byKey(const Key('routeLine')), findsOneWidget);
    expect(_text(tester, 'routeMinutes'), '5 دقايق');
    expect(_text(tester, 'routeArrives'), contains('بتوصل الساعة'));
    expect(_text(tester, 'driverRouteDoing'), 'رايح عالمتجر تستلم الطلب');
    expect(find.byKey(const Key('driverRouteSpoken')), findsOneWidget);
  });

  testWidgets('the driver after the pick-up: to the customer', (tester) async {
    final service = _Orders(
      const {},
      OrderRoute.fromJson(_routeJson(withStore: false)),
    );
    await tester.pumpWidget(
      _app(DriverRouteScreen(token: 't', orderId: 'o1', service: service)),
    );
    await tester.pump();
    await tester.pump();
    expect(_text(tester, 'driverRouteDoing'), 'رايح عالزبون');
    expect(find.byKey(const Key('trackingDropoff')), findsOneWidget);
  });

  testWidgets('the driver, no route: says why', (tester) async {
    await tester.pumpWidget(
      _app(
        DriverRouteScreen(
          token: 't',
          orderId: 'o1',
          service: _Orders(const {}, null),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.byKey(const Key('driverRouteNone')), findsOneWidget);
    expect(find.byKey(const Key('driverRouteSpoken')), findsNothing);
  });
}

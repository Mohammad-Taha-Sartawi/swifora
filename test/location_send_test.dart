// The driver's location updates on a slow or dead network (audit
// 2026-12-23): each is given up after 10 seconds and they never pile up.
import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/location_service.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/poll_gate.dart';

class _DeadNetwork implements HttpClientAdapter {
  final List<RequestOptions> sent = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    sent.add(options);
    return Completer<ResponseBody>().future;
  }

  @override
  void close({bool force = false}) {}
}

Position _at(double latitude) => Position(
  latitude: latitude,
  longitude: 35.2,
  timestamp: DateTime(2026, 12, 23),
  accuracy: 5,
  altitude: 0,
  altitudeAccuracy: 0,
  heading: 0,
  headingAccuracy: 0,
  speed: 0,
  speedAccuracy: 0,
);

void main() {
  late _DeadNetwork network;

  setUp(() {
    network = _DeadNetwork();
    ApiConfig.initForTesting('http://127.0.0.1:1');
    MobileApiClient.testAdapter = network;
    // The area is known: only the location itself is sent.
    NearestAreaCache.remember(31.9, 35.2, 'Al-Bireh');
  });
  tearDown(() {
    MobileApiClient.testAdapter = null;
    NearestAreaCache.reset();
  });

  testWidgets('one at a time, given up after 10 seconds', (tester) async {
    var ended = 0;
    unawaited(
      LocationService.sendPosition('t', _at(31.9)).then((_) => ended++),
    );
    await tester.pump(const Duration(milliseconds: 10));
    expect(network.sent, hasLength(1));
    expect(network.sent.single.receiveTimeout, LocationService.sendTimeout);

    // The next updates come while the first is still waiting: not sent.
    await LocationService.sendPosition('t', _at(31.901));
    await LocationService.sendPosition('t', _at(31.902));
    expect(network.sent, hasLength(1));
    expect(ended, 0);

    await tester.pump(const Duration(seconds: 11));
    expect(ended, 1);

    // The way is free again.
    unawaited(LocationService.sendPosition('t', _at(31.903)));
    await tester.pump(const Duration(milliseconds: 10));
    expect(network.sent, hasLength(2));
    await tester.pump(const Duration(seconds: 11));
  });
}

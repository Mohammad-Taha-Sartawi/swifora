// Up to 3 orders of one store with one driver (the owner, 2026-12-20): the
// app asks for it (multiOrder) when offering and listing, reads the store
// batch and the counts, and labels the bags the same for store and driver.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/offer_model.dart';
import 'package:swifora/models/provider_stats.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/offer_service.dart';
import 'package:swifora/services/provider_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/widgets/store_batch_parts.dart';

/// Answers every request with [answer] and keeps what was asked.
class _RecordingAdapter implements HttpClientAdapter {
  _RecordingAdapter(this.answer);

  final Object answer;
  final List<RequestOptions> requests = [];
  final List<Object?> bodies = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    bodies.add(options.data);
    return ResponseBody.fromString(
      jsonEncode(answer),
      200,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  ApiConfig.initForTesting('http://127.0.0.1:1');
  tearDown(() => MobileApiClient.testAdapter = null);

  test('the driver app asks for the store orders: offers and lists', () async {
    final adapter = _RecordingAdapter(<String, dynamic>{});
    MobileApiClient.testAdapter = adapter;
    await OfferService().submitOffer('t', 'o1', 12, 15);
    final body = adapter.bodies.single as Map;
    expect(body['multiOrder'], isTrue);
    expect(body['orderId'], 'o1');

    final list = _RecordingAdapter(<Object>[]);
    MobileApiClient.testAdapter = list;
    await ProviderService().getPendingOrders('t');
    expect(list.requests.single.uri.queryParameters['multiOrder'], '1');

    final stats = _RecordingAdapter(<String, dynamic>{});
    MobileApiClient.testAdapter = stats;
    await ProviderService().getStats('t');
    expect(stats.requests.single.uri.queryParameters['multiOrder'], '1');
    expect(stats.requests.single.uri.queryParameters['papersPage'], '2');
  });

  test('the store batch on the stats: open, full, or none', () {
    final open = ProviderStats.fromJson({
      'storeBatch': {
        'open': true,
        'storeName': 'مطعم الباشا',
        'count': 1,
        'max': 3,
      },
    }).storeBatch!;
    expect(open.open, isTrue);
    expect(open.storeName, 'مطعم الباشا');
    expect(open.count, 1);
    expect(open.max, 3);
    expect(open.displayName, 'مطعم الباشا');
    expect(
      ProviderStats.fromJson({
        'storeBatch': {'open': true, 'count': 1},
      }).storeBatch!.displayName,
      '—',
    );
    expect(
      ProviderStats.fromJson({
        'storeBatch': {'open': false, 'count': 3},
      }).storeBatch!.open,
      isFalse,
    );
    expect(ProviderStats.fromJson({}).storeBatch, isNull);
    expect(
      ProviderStats.fromJson({
        'storeBatch': {'open': true, 'count': 0},
      }).storeBatch,
      isNull,
    );
  });

  test(
    'the customer sees how many other orders of the store the driver has',
    () {
      final offer = OfferModel.fromJson({
        '_id': 'x',
        'price': 12,
        'status': 'pending',
        'sameStoreOrders': 2,
        'providerId': {'_id': 'd', 'fullName': 'أحمد'},
        'orderId': {'description': 'd', 'area': 'a'},
      });
      expect(offer.sameStoreOrders, 2);
      expect(
        OfferModel.fromJson({
          '_id': 'y',
          'price': 12,
          'status': 'pending',
          'providerId': {'_id': 'd'},
          'orderId': {'description': 'd', 'area': 'a'},
        }).sameStoreOrders,
        0,
      );
    },
  );

  test(
    'the store sees the driver count; the bag label is the same both sides',
    () {
      final order = StoreOrderItem.fromJson({
        'id': 's1',
        'status': 'ready',
        'orderId': '64f0c0ffee0000000000ab12',
        'driver': {'name': 'أحمد', 'phone': '0599', 'ordersHere': 3},
        'customer': {'name': 'محمود'},
      });
      expect(order.driverOrdersHere, 3);
      final label = storeBagLabel(order.orderId!, order.customerName);
      expect(label, '#AB12 محمود');
      // The driver has the full name: the same label.
      expect(storeBagLabel('64f0c0ffee0000000000ab12', 'محمود علي'), label);
      expect(storeBagLabel('ab', ''), '#AB');
    },
  );

  testWidgets('the note shows its text and its button', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StoreBatchNote(
            text: 'معك 1 من 3',
            action: TextButton(onPressed: () {}, child: const Text('شوف')),
          ),
        ),
      ),
    );
    expect(find.text('معك 1 من 3'), findsOneWidget);
    expect(find.text('شوف'), findsOneWidget);
  });
}

// Failures read as plain sentences in the app's language: the server's
// codes ("the order is no longer available" when the customer took it back
// as the driver tapped Start), its English texts, its HTTP statuses, and a
// request that never reached it; Arabic text from the server is kept, and
// code-level text is never shown.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/provider_active_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/error_text.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/provider_service.dart';

import 'ux03_screen_harness.dart';

const _orderGone = 'الطلب لم يعد متاحاً.';
const _network =
    'تعذّر الاتصال بالخادم. تحقّق من اتصال الإنترنت وحاول مرة أخرى.';
const _generic = 'تعذّر إتمام العملية. حاول مرة أخرى.';

/// The customer took the order back: the server's 409 for a trip update.
const _conflict = {
  'conflict': true,
  'code': 'ORDER_NOT_AVAILABLE',
  'message': 'The order is no longer available for this action.',
};

/// Answers trip updates with [reply] (or no connection at all) and passes
/// everything else to [inner].
class _TripAdapter implements HttpClientAdapter {
  _TripAdapter(this.inner, {this.reply});

  final HttpClientAdapter inner;
  final Map<String, dynamic>? reply;
  final List<String> tripUpdates = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final path = options.uri.path;
    if (path.endsWith('/fulfilling') || path.endsWith('/complete')) {
      tripUpdates.add(path);
      final body = reply;
      if (body == null) {
        throw DioException.connectionError(
          requestOptions: options,
          reason: 'SocketException: Failed host lookup',
        );
      }
      return ResponseBody.fromString(
        jsonEncode(body),
        409,
        headers: {
          Headers.contentTypeHeader: [Headers.jsonContentType],
        },
      );
    }
    return inner.fetch(options, requestStream, cancelFuture);
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  tearDown(() => ErrorText.languageCode = 'ar');

  group('the translator', () {
    test('a server code reads in the app language, whatever its text', () {
      expect(ErrorText.forResponse(409, _conflict), _orderGone);
      ErrorText.languageCode = 'en';
      expect(
        ErrorText.forResponse(409, _conflict),
        'This order is no longer available.',
      );
    });

    test('Arabic from the server is kept; known English is translated', () {
      expect(
        ErrorText.forResponse(400, {'error': 'لقد قيّمت هذا الزبون مسبقاً.'}),
        'لقد قيّمت هذا الزبون مسبقاً.',
      );
      expect(
        ErrorText.forResponse(404, {'error': 'Order not found'}),
        'الطلب غير موجود.',
      );
      expect(
        ErrorText.forResponse(503, {
          'error': 'Order service is temporarily unavailable',
        }),
        'الخدمة غير متاحة مؤقتاً. حاول بعد قليل.',
      );
    });

    test('unknown English text: what the status means, in Arabic', () {
      expect(
        ErrorText.forResponse(429, {'error': 'Slow down'}),
        'محاولات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.',
      );
      expect(
        ErrorText.forResponse(500, '<html>Bad gateway</html>'),
        'حدث خطأ في الخادم. حاول مرة أخرى بعد قليل.',
      );
      expect(ErrorText.forResponse(400, {'error': 'Weird thing'}), _generic);
      // An English-speaking user reads the server's English as it is.
      ErrorText.languageCode = 'en';
      expect(
        ErrorText.forResponse(400, {'error': 'Weird thing'}),
        'Weird thing',
      );
    });

    test('no answer from the server: network or timeout', () {
      final options = RequestOptions(path: '/x');
      expect(
        ErrorText.forDio(
          DioException.connectionError(
            requestOptions: options,
            reason: 'offline',
          ),
        ),
        _network,
      );
      expect(
        ErrorText.forDio(
          DioException.receiveTimeout(
            timeout: const Duration(seconds: 8),
            requestOptions: options,
          ),
        ),
        'انتهت مهلة الاتصال. تحقّق من الإنترنت وحاول مرة أخرى.',
      );
    });

    test('code-level text is never shown', () {
      expect(ErrorText.of(Exception('Failed to update')), _generic);
      expect(ErrorText.of(TypeError()), _generic);
      expect(ErrorText.of(Exception('الطلب غير موجود.')), 'الطلب غير موجود.');
      ErrorText.languageCode = 'en';
      expect(ErrorText.of(Exception('Failed to update')), 'Failed to update');
      expect(
        ErrorText.of(Exception("DioException [bad response]: {error: x}")),
        'Something went wrong. Please try again.',
      );
    });
  });

  group('every request', () {
    late Ux03Harness harness;

    setUp(() => harness = Ux03Harness());
    tearDown(() => harness.dispose());

    test('a refused trip update says why, in Arabic', () async {
      MobileApiClient.testAdapter = _TripAdapter(
        harness.api.adapter,
        reply: _conflict,
      );
      Object? caught;
      try {
        await ProviderService().markFulfilling('test-token', 'order-1');
      } catch (error) {
        caught = error;
      }
      expect(caught, isNotNull);
      expect(ErrorText.of(caught!), _orderGone);
    });

    test(
      'no connection: the services get a sentence and code NETWORK',
      () async {
        MobileApiClient.testAdapter = _TripAdapter(harness.api.adapter);
        final dio = MobileApiClient.create(baseUrl: ApiConfig.apiUrl);
        DioException? caught;
        try {
          await dio.put('/orders/order-1/complete');
        } on DioException catch (error) {
          caught = error;
        }
        expect(caught?.response?.data['error'], _network);
        expect(caught?.response?.data['code'], 'NETWORK');
        expect(caught?.type, DioExceptionType.connectionError);
      },
    );
  });

  testWidgets('the customer took the order back as the driver tapped Start: '
      'the driver reads why', (tester) async {
    final harness = Ux03Harness();
    addTearDown(harness.dispose);
    harness.api.activeOrders = [
      {
        '_id': 'order-1',
        'status': 'accepted',
        'type': 'product',
        'description': 'Medicine from the pharmacy',
        'area': 'Jerusalem',
        'phone': '0591234567',
        'price': 20,
      },
    ];
    final adapter = _TripAdapter(harness.api.adapter, reply: _conflict);
    MobileApiClient.testAdapter = adapter;

    await tester.pumpWidget(
      harness.app(
        const ProviderActiveOrdersScreen(token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));

    await tester.tap(find.text('Start Delivering'));
    await tester.pumpAndSettle();
    await tester.tap(
      find.widgetWithText(ElevatedButton, 'Start Delivering').last,
    );
    await tester.pump(const Duration(milliseconds: 300));

    expect(adapter.tripUpdates, ['/api/orders/order-1/fulfilling']);
    expect(find.text('This order is no longer available.'), findsOneWidget);
    expect(find.textContaining('Failed to update'), findsNothing);
    await tester.pumpAndSettle(const Duration(seconds: 5));
  });
}

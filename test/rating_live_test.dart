// "وصلك تقييم" (owner request 2026-12-04): the server tells an online driver
// right away when a customer rates them (`rating_received`). The driver's
// home says so and reloads the figures, so the average on screen is the new
// one. With the live connection up, the push of the same rating is not
// shown a second time.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/services/push_notification_service.dart';
import 'package:swifora/services/socket_service.dart';

import 'ux03_screen_harness.dart';

class _LiveSocket extends SocketService {
  _LiveSocket() : super.forTest();

  bool connected = false;

  @override
  bool get isConnected => connected;

  @override
  void connect({required String token, String? area}) {}

  @override
  void disconnect() {}
}

void main() {
  late Ux03Harness harness;
  late _LiveSocket socket;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
    socket = _LiveSocket();
    SocketService.testInstance = socket;
  });
  tearDown(() => harness.dispose());

  Future<void> openDashboard(WidgetTester tester, {Locale? locale}) async {
    await tester.pumpWidget(
      harness.app(
        ProviderHomeScreen(user: Ux03Harness.provider, token: 'test-token'),
        themeMode: ThemeMode.light,
        locale: locale ?? const Locale('en'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));
  }

  Future<void> closeDashboard(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 5));
  }

  testWidgets('a new rating is shown at once and the figures reload', (
    tester,
  ) async {
    await openDashboard(tester);
    final before = harness.api.statsRequests;

    socket.debugReceiveRating({'orderId': 'order-1', 'rating': 4});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('You got a new rating: 4 out of 5.'), findsOneWidget);
    expect(harness.api.statsRequests, greaterThan(before));
    await closeDashboard(tester);
  });

  testWidgets('in Arabic, and without a usable number', (tester) async {
    await openDashboard(tester, locale: const Locale('ar'));
    socket.debugReceiveRating({'orderId': 'order-1', 'rating': 5});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('وصلك تقييم جديد: 5 من 5.'), findsOneWidget);

    await tester.pump(const Duration(seconds: 6));
    socket.debugReceiveRating({'orderId': 'order-2'});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('وصلك تقييم جديد.'), findsOneWidget);
    await closeDashboard(tester);
  });

  test('the push of a new rating is not shown twice while connected', () async {
    final push = PushNotificationService.instance;
    final shown = <String>[];
    final sub = push.onForeground.listen((p) => shown.add(p.body));
    const rating = ForegroundPush(
      title: 'تقييم جديد',
      body: 'قيّم الزبون خدمتك بـ 4 من 5.',
      data: {'type': 'new_rating', 'orderId': 'order-1'},
    );

    socket.connected = true;
    push.handleForeground(rating);
    await Future<void>.delayed(Duration.zero);
    expect(shown, isEmpty, reason: 'the live connection already said it');

    socket.connected = false;
    push.handleForeground(rating);
    await Future<void>.delayed(Duration.zero);
    expect(shown, ['قيّم الزبون خدمتك بـ 4 من 5.']);
    await sub.cancel();
  });
}

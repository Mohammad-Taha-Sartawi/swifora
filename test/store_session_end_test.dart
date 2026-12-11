// Full-app review (2026-12-09): a store whose account the team blocked or
// deleted, or whose session ended, stayed on its home with every action
// failing. Now it goes back to the sign-in screen, as customers and drivers
// do.
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/login_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/services/mobile_session_failure.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';

import 'ux03_screen_harness.dart';

class _OneStore extends StoreService {
  @override
  Future<StoreProfile> me(String token) async => const StoreProfile(
    id: 's1',
    name: 'مطعم الزيتون',
    sectionName: 'مطاعم',
    description: '',
    phone: '0599123456',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    lat: 31.9,
    lng: 35.2,
    ownerName: 'محمد',
  );
}

class _NoStoreOrders extends StoreOrderService {
  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      const StoreOrderList();
}

/// A request sent with [token] that the server refused with [code].
DioException _refused(String token, int status, String code) {
  final request = RequestOptions(
    path: '/stores/me',
    headers: {'Authorization': 'Bearer $token'},
  );
  return DioException(
    requestOptions: request,
    response: Response(
      requestOptions: request,
      statusCode: status,
      data: {'code': code},
    ),
  );
}

void main() {
  late Ux03Harness harness;

  setUp(() => harness = Ux03Harness());
  tearDown(() => harness.dispose());

  Future<void> pumpStoreHome(WidgetTester tester) async {
    tester.view.physicalSize = const Size(800, 2200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      harness.app(
        StoreHomeScreen(
          live: false,
          orderService: _NoStoreOrders(),
          service: _OneStore(),
          user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
          token: 'store-token',
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.pumpAndSettle(const Duration(milliseconds: 50));
    expect(find.byType(StoreHomeScreen), findsOneWidget);
  }

  testWidgets('a blocked store is sent back to the sign-in screen', (
    tester,
  ) async {
    await pumpStoreHome(tester);

    // Another session's refusal is not this store's.
    MobileSessionFailure.instance.report(
      _refused('other-token', 403, 'ACCOUNT_INACTIVE'),
    );
    await tester.pumpAndSettle(const Duration(milliseconds: 50));
    expect(find.byType(StoreHomeScreen), findsOneWidget);

    MobileSessionFailure.instance.report(
      _refused('store-token', 403, 'ACCOUNT_INACTIVE'),
    );
    await tester.pumpAndSettle(const Duration(milliseconds: 50));
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(find.byType(StoreHomeScreen), findsNothing);
  });

  testWidgets('a store whose session ended is sent back to sign in', (
    tester,
  ) async {
    await pumpStoreHome(tester);
    MobileSessionFailure.instance.report(
      _refused('store-token', 401, 'SESSION_INVALID'),
    );
    await tester.pumpAndSettle(const Duration(milliseconds: 50));
    expect(find.byType(LoginScreen), findsOneWidget);
  });
}

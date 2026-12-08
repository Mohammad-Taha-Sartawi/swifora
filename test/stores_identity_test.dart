// A store's ID and the blue "verified" badge, as customers and drivers have
// them: the store sees both on its home, customers see the badge next to
// the store's name, and the driver's pick-up card shows both.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_contact_card.dart';

class _FakeStoreService extends StoreService {
  _FakeStoreService(this.verified);

  final bool verified;

  @override
  Future<StoreProfile> me(String token) async => StoreProfile.fromJson({
    'id': 's1',
    'name': 'مطعم الزيتون',
    'sectionName': 'مطاعم',
    'phone': '0599123456',
    'governorate': 'رام الله والبيرة',
    'area': 'Al-Bireh',
    'ownerName': 'محمد',
    'publicId': '3530889202',
    'verified': verified,
  });
}

class _NoStoreOrders extends StoreOrderService {
  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      const StoreOrderList();
}

Widget _app(Widget home) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(create: (_) => NotificationBloc()),
  ],
  child: MaterialApp(
    theme: AppTheme.light,
    locale: const Locale('ar'),
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: home,
  ),
);

Future<void> _pumpHome(WidgetTester tester, {required bool verified}) async {
  tester.view.physicalSize = const Size(800, 2000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    _app(
      StoreHomeScreen(
        // A new screen each time (not the previous one's state).
        key: ValueKey(verified),
        live: false,
        orderService: _NoStoreOrders(),
        user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
        token: 't',
        service: _FakeStoreService(verified),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  test('the store, its customers and their orders read the ID and badge', () {
    final shop = ShopStore.fromJson({
      'id': 's1',
      'name': 'مطعم',
      'publicId': '3530889202',
      'verified': true,
    });
    expect(shop.publicId, '3530889202');
    expect(shop.verified, isTrue);
    expect(ShopStore.fromJson({'id': 's1', 'name': 'x'}).verified, isFalse);
    final order = StoreOrderItem.fromJson({
      'id': 'o1',
      'status': 'pending',
      'store': {'id': 's1', 'name': 'مطعم', 'publicId': '1', 'verified': true},
    });
    expect(order.storeVerified, isTrue);
    expect(order.storePublicId, '1');
  });

  testWidgets('the store home shows its ID, and the badge once verified', (
    tester,
  ) async {
    await _pumpHome(tester, verified: false);
    expect(find.text('ID 3530889202'), findsOneWidget);
    expect(find.byKey(const Key('verifiedBadge')), findsNothing);

    await _pumpHome(tester, verified: true);
    expect(
      find.descendant(
        of: find.byKey(const Key('storeHomeName')),
        matching: find.byKey(const Key('verifiedBadge')),
      ),
      findsOneWidget,
    );
  });

  testWidgets('the driver pick-up card shows the store ID and badge', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        Scaffold(
          body: Builder(
            builder: (context) =>
                StoreContactCard.forDriver(context, {
                  '_id': 'o1',
                  'store': {
                    'name': 'nimer',
                    'phone': '0569571995',
                    'publicId': '3530889202',
                    'verified': true,
                  },
                }) ??
                const SizedBox(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('nimer'), findsOneWidget);
    expect(find.text('ID 3530889202'), findsOneWidget);
    expect(find.byKey(const Key('verifiedBadge')), findsOneWidget);
  });
}

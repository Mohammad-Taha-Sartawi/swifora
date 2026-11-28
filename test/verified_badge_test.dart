// The blue "verified account" badge: next to names (customers and drivers),
// next to the ID in the profile, and the driver's service types in the
// driver's profile.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/offer_model.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/offered_orders_screen.dart';
import 'package:swifora/screens/profile_screen.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/ui/verified_badge.dart';

import 'ux03_screen_harness.dart';

UserModel _user({
  required String role,
  bool verified = false,
  List<String> serviceTypes = const [],
}) => UserModel(
  id: '9',
  fullName: role == 'provider' ? 'Driver Nine' : 'Customer Nine',
  email: 'nine@example.test',
  phone: '0501112223',
  role: role,
  area: 'Jerusalem',
  governorate: 'القدس',
  publicId: '90009',
  accountVerified: verified,
  serviceTypes: serviceTypes,
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  Widget plain(Widget child, {Locale locale = const Locale('en')}) =>
      MaterialApp(
        theme: AppTheme.light,
        locale: locale,
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        home: Scaffold(body: Center(child: child)),
      );

  group('models', () {
    test('the user reads the badge and the service types', () {
      final user = UserModel.fromJson({
        'id': '1',
        'fullName': 'A',
        'role': 'provider',
        'accountVerified': true,
        'serviceTypes': ['people', 'goods'],
      });
      expect(user.accountVerified, isTrue);
      expect(user.serviceTypes, ['people', 'goods']);
      expect(user.toJson()['accountVerified'], isTrue);

      final old = UserModel.fromJson({'id': '2', 'fullName': 'B'});
      expect(old.accountVerified, isFalse, reason: 'older servers omit it');
      expect(old.serviceTypes, isEmpty);
    });

    test('an offer reads its driver\'s badge', () {
      final offer = OfferModel.fromJson({
        '_id': 'f1',
        'providerId': {'fullName': 'D', 'accountVerified': true},
      });
      expect(offer.providerAccountVerified, isTrue);
      expect(
        OfferModel.fromJson({
          '_id': 'f2',
          'providerId': {'fullName': 'E'},
        }).providerAccountVerified,
        isFalse,
      );
    });
  });

  group('NameWithBadge', () {
    testWidgets('shows the badge only for a verified account', (tester) async {
      await tester.pumpWidget(
        plain(const NameWithBadge(name: 'Sara', verified: true)),
      );
      expect(find.text('Sara'), findsOneWidget);
      expect(find.byKey(const Key('verifiedBadge')), findsOneWidget);
      expect(find.bySemanticsLabel('Verified account'), findsOneWidget);

      await tester.pumpWidget(
        plain(const NameWithBadge(name: 'Sara', verified: false)),
      );
      expect(find.text('Sara'), findsOneWidget);
      expect(find.byKey(const Key('verifiedBadge')), findsNothing);
    });

    testWidgets('screen readers hear it in Arabic', (tester) async {
      await tester.pumpWidget(
        plain(
          const NameWithBadge(name: 'سارة', verified: true),
          locale: const Locale('ar'),
        ),
      );
      expect(find.bySemanticsLabel('حساب موثّق'), findsOneWidget);
    });

    testWidgets('a long name ellipsizes and keeps the badge on screen', (
      tester,
    ) async {
      await tester.pumpWidget(
        plain(
          const SizedBox(
            width: 160,
            child: NameWithBadge(
              name: 'A very very long customer name that does not fit',
              verified: true,
            ),
          ),
        ),
      );
      expect(tester.takeException(), isNull);
      final badge = tester.getRect(find.byKey(const Key('verifiedBadge')));
      expect(badge.width, greaterThan(0));
      expect(badge.right, lessThanOrEqualTo(800));
    });
  });

  group('profile', () {
    testWidgets('a verified driver sees the badge by the ID and the services', (
      tester,
    ) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      await tester.pumpWidget(
        harness.app(
          ProfileScreen(
            user: _user(
              role: 'provider',
              verified: true,
              serviceTypes: ['people', 'goods'],
            ),
            token: 'test-token',
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.text('ID 90009'), findsOneWidget);
      expect(find.byKey(const Key('profileVerifiedBadge')), findsOneWidget);
      expect(find.byKey(const Key('profileServiceTypes')), findsOneWidget);
      expect(find.text('Passenger transport'), findsOneWidget);
      expect(find.text('Freight shipping'), findsOneWidget);
      expect(
        find.text('Goods delivery'),
        findsNothing,
        reason: 'only the services the driver offers',
      );
    });

    testWidgets('an unverified driver: no badge, services in Arabic', (
      tester,
    ) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      await tester.pumpWidget(
        harness.app(
          ProfileScreen(
            user: _user(role: 'provider', serviceTypes: ['product']),
            token: 'test-token',
          ),
          themeMode: ThemeMode.dark,
          locale: const Locale('ar'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.byKey(const Key('profileVerifiedBadge')), findsNothing);
      expect(find.text('توصيل بضائع'), findsOneWidget);
    });

    testWidgets('a verified customer sees the badge, and no service types', (
      tester,
    ) async {
      final harness = Ux03Harness()..api.reset();
      addTearDown(harness.dispose);
      await tester.pumpWidget(
        harness.app(
          ProfileScreen(
            user: _user(role: 'customer', verified: true),
            token: 'test-token',
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.byKey(const Key('profileVerifiedBadge')), findsOneWidget);
      expect(find.byKey(const Key('profileServiceTypes')), findsNothing);
    });
  });

  testWidgets('the driver sees the badge by a verified customer\'s name', (
    tester,
  ) async {
    final harness = Ux03Harness()..api.reset();
    addTearDown(harness.dispose);
    Map<String, dynamic> order(String id, {required bool verified}) => {
      '_id': id,
      'type': 'product',
      'description': 'Bread',
      'phone': '0569571***',
      'area': 'Al-Bireh',
      'customerId': {
        'fullName': 'Customer $id',
        'publicId': '6114$id',
        'accountVerified': verified,
      },
      'offeredPrice': 9,
      'offeredTime': 20,
    };
    Future<void> show(Map<String, dynamic> o) async {
      harness.api.offeredOrders = [o];
      await tester.pumpWidget(
        harness.app(
          OfferedOrdersScreen(
            key: ValueKey(o['_id']),
            orders: [o],
            token: 'test-token',
          ),
          themeMode: ThemeMode.light,
          locale: const Locale('en'),
        ),
      );
      await tester.pump(const Duration(milliseconds: 300));
    }

    await show(order('1', verified: true));
    expect(find.text('Customer 1'), findsOneWidget);
    expect(find.byKey(const Key('verifiedBadge')), findsOneWidget);

    await show(order('2', verified: false));
    expect(find.text('Customer 2'), findsOneWidget);
    expect(
      find.byKey(const Key('verifiedBadge')),
      findsNothing,
      reason: 'only a verified customer has the badge',
    );
  });
}

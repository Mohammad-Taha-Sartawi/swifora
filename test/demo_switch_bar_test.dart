// «حساب عرض» (the owner, 2026-12-18): one username opens a customer, a
// driver and a store; the bar on top of their homes moves between them with
// one tap. Nothing for any other account.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/home_screen.dart';
import 'package:swifora/screens/provider_home_screen.dart';
import 'package:swifora/services/auth_service.dart';
import 'package:swifora/widgets/demo_switch_bar.dart';

import 'session_lifecycle_test.dart' show fakeJwt;
import 'ux03_screen_harness.dart';

class _FakeAuth extends AuthService {
  final calls = <String>[];
  bool refuse = false;

  @override
  Future<Map<String, dynamic>> demoSwitch(String token, String role) async {
    calls.add('$token>$role');
    if (refuse) throw const AuthRequestException('حساب العرض موقوف.');
    return {
      'token': fakeJwt(
        expiresAt: DateTime.now().add(const Duration(hours: 1)),
        role: role,
      ),
      'user': {
        'id': 'demo-$role',
        'fullName': 'أحمد (عرض سائق)',
        'email': 'ahmad+$role@demo.swifora.com',
        'phone': '0599111222',
        'role': role,
        'area': 'Al-Bireh',
        'publicId': '70001',
        'demo': true,
      },
    };
  }
}

final _demoCustomer = UserModel(
  id: 'demo-customer',
  fullName: 'أحمد (عرض زبون)',
  email: 'ahmad+customer@demo.swifora.com',
  phone: '0599111222',
  role: 'customer',
  area: 'Al-Bireh',
  governorate: 'رام الله والبيرة',
  publicId: '70000',
  demo: true,
);

void main() {
  late Ux03Harness harness;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  void tallPhone(WidgetTester tester) {
    tester.view.physicalSize = const Size(1080, 6000);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
  }

  test('the server says which account is a demo one', () {
    expect(UserModel.fromJson({'demo': true}).demo, isTrue);
    expect(UserModel.fromJson({}).demo, isFalse);
    expect(UserModel.fromJson({'demo': true}).toJson()['demo'], isTrue);
  });

  testWidgets('a real account has no bar', (tester) async {
    tallPhone(tester);
    await tester.pumpWidget(
      harness.app(
        HomeScreen(
          user: Ux03Harness.customer,
          role: 'customer',
          token: 'test-token',
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byKey(const Key('demoSwitchBar')), findsNothing);
    expect(find.text('حساب عرض'), findsNothing);
  });

  testWidgets('on top of the demo home; «سائق» opens the driver home', (
    tester,
  ) async {
    tallPhone(tester);
    final auth = _FakeAuth();
    await tester.pumpWidget(
      harness.app(
        Scaffold(
          body: ListView(
            children: [
              DemoSwitchBar(
                user: _demoCustomer,
                token: 'demo-token',
                auth: auth,
              ),
            ],
          ),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.pump();
    expect(find.text('حساب عرض'), findsOneWidget);
    for (final label in ['زبون', 'سائق', 'متجر']) {
      expect(find.text(label), findsOneWidget);
    }

    // The account it is on: nothing to do.
    await tester.tap(find.byKey(const Key('demoSwitch:customer')));
    await tester.pump();
    expect(auth.calls, isEmpty);

    await tester.tap(find.byKey(const Key('demoSwitch:provider')));
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    expect(auth.calls, ['demo-token>provider']);
    final home = tester.widget<ProviderHomeScreen>(
      find.byType(ProviderHomeScreen),
    );
    expect(home.user.role, 'provider');
    expect(home.user.demo, isTrue);
    expect(find.byKey(const Key('demoSwitchBar')), findsOneWidget);
  });

  testWidgets('refused (stopped): says why and stays', (tester) async {
    tallPhone(tester);
    final auth = _FakeAuth()..refuse = true;
    await tester.pumpWidget(
      harness.app(
        Scaffold(
          body: ListView(
            children: [
              DemoSwitchBar(
                user: _demoCustomer,
                token: 'demo-token',
                auth: auth,
              ),
            ],
          ),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('ar'),
      ),
    );
    await tester.pump();
    await tester.tap(find.byKey(const Key('demoSwitch:store')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('حساب العرض موقوف.'), findsOneWidget);
    expect(find.byType(DemoSwitchBar), findsOneWidget);
  });
}

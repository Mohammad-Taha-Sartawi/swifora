// A driver's or a store's governorate is changed by the team only (the owner,
// 2026-12-25): the profile shows it with a lock and «احكي مع الدعم», the
// village inside it stays the driver's own to pick, and a customer's page is
// as it was.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/profile_screen.dart';
import 'package:swifora/screens/store_account_screen.dart';
import 'package:swifora/screens/support_chat_screen.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';

import 'rep_code_test_kit.dart';
import 'ux03_screen_harness.dart';

/// What the live connection tells while the page is open.
class _Socket extends SocketService {
  _Socket() : super.forTest();

  final profile = StreamController<Map<String, dynamic>>.broadcast();

  @override
  Stream<Map<String, dynamic>> get onProviderProfileUpdated => profile.stream;
}

Map<String, dynamic> _json({
  String role = 'provider',
  String governorate = 'نابلس',
  String area = 'Huwara',
}) => {
  'id': 'u1',
  'fullName': 'عمر المثال',
  'email': 'omar@example.test',
  'phone': '0599123456',
  'role': role,
  'governorate': governorate,
  'area': area,
  'publicId': '71004',
};

void main() {
  late Ux03Harness harness;
  late RepServer server;
  late _Socket socket;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    LocationCatalog.clearCache();
    harness = Ux03Harness();
    SocketService.testInstance = socket = _Socket();
    MobileApiClient.testAdapter = server = RepServer();
    server.replies['/users/phones'] = (200, {'phones': <Object>[]});
  });
  tearDown(() => harness.dispose());

  final locked = find.byKey(const Key('governorateLocked'));
  final dropdown = find.byKey(const Key('profileGovernorateDropdown'));
  final save = find.byKey(const Key('profileSaveLocation'));

  Future<void> show(
    WidgetTester tester,
    Widget page, {
    Size size = const Size(390, 844),
    double scale = 1,
    Locale locale = const Locale('ar'),
    ThemeMode mode = ThemeMode.light,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpWidget(harness.app(page, themeMode: mode, locale: locale));
    await tester.pumpAndSettle();
  }

  /// Down the page as a finger does: what is below is not built yet.
  Future<void> scrollToSupport(WidgetTester tester) async {
    final support = find.byKey(const Key('governorateSupport'));
    await tester.scrollUntilVisible(
      support,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(support);
    await tester.pumpAndSettle();
  }

  Widget profile(Map<String, dynamic> user) =>
      ProfileScreen(user: UserModel.fromJson(user), token: 't');

  Future<void> pickVillage(WidgetTester tester, String value) async {
    await tester.ensureVisible(find.byType(AreaPickerField));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('areaPickerOpen')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(Key('areaPickerOption:$value')));
    await tester.pumpAndSettle();
  }

  testWidgets('a driver: locked, only the villages of it, and saved', (
    tester,
  ) async {
    await show(tester, profile(_json()));
    expect(dropdown, findsNothing);
    expect(find.descendant(of: locked, matching: find.text('نابلس')), findsOne);
    expect(find.byIcon(Icons.lock_rounded), findsOneWidget);
    expect(find.text('حوارة'), findsOneWidget);
    // Nothing to save until he picks another village.
    expect(save, findsNothing);

    await pickVillage(tester, 'Beita');
    server.replies['/users/area'] = (200, {'user': _json(area: 'Beita')});
    await tester.ensureVisible(save);
    await tester.pumpAndSettle();
    // A double press sends it once.
    await tester.tap(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    final sent = [
      for (final (path, body) in server.calls)
        if (path.endsWith('/users/area')) body,
    ];
    expect(sent.single, {'governorate': 'نابلس', 'area': 'Beita'});
    expect(find.textContaining('انحفظت'), findsOneWidget);
    expect(find.text('بيتا'), findsOneWidget);
    expect(save, findsNothing);
  });

  testWidgets('«احكي مع الدعم» opens the support chat', (tester) async {
    await show(tester, profile(_json()));
    expect(find.textContaining('المحافظة ثابتة'), findsOneWidget);
    await scrollToSupport(tester);
    await tester.tap(find.byKey(const Key('governorateSupport')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byType(SupportChatScreen), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('the team moves him while the page is open', (tester) async {
    await show(tester, profile(_json()));
    socket.profile.add({
      'user': _json(governorate: 'رام الله والبيرة', area: 'Birzeit'),
    });
    await tester.pumpAndSettle();
    expect(
      find.descendant(of: locked, matching: find.text('رام الله والبيرة')),
      findsOneWidget,
    );
    expect(find.text('بيرزيت'), findsOneWidget);
    // And he can pick a village there.
    await pickVillage(tester, 'Al-Bireh');
    expect(save, findsOneWidget);
  });

  testWidgets('moved without his page knowing: refused, and told why', (
    tester,
  ) async {
    await show(tester, profile(_json()));
    await pickVillage(tester, 'Beita');
    server.replies['/users/area'] = (
      409,
      {
        'error': 'ما بتقدر تغيّر محافظتك لحالك. احكي مع الدعم.',
        'code': 'GOVERNORATE_LOCKED',
      },
    );
    await tester.ensureVisible(save);
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.textContaining('ما بتقدر تغيّر محافظتك'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('an old account that has only the village is locked too', (
    tester,
  ) async {
    await show(tester, profile(_json(governorate: '')));
    expect(find.descendant(of: locked, matching: find.text('نابلس')), findsOne);
    expect(dropdown, findsNothing);
  });

  testWidgets('a driver without any governorate picks his first one', (
    tester,
  ) async {
    await show(tester, profile(_json(governorate: '', area: '')));
    expect(locked, findsNothing);
    expect(dropdown, findsOneWidget);
    expect(save, findsOneWidget);
    expect(find.byKey(const Key('governorateSupport')), findsNothing);
  });

  testWidgets('a customer changes his own as before', (tester) async {
    await show(tester, profile(_json(role: 'customer')));
    expect(locked, findsNothing);
    expect(dropdown, findsOneWidget);
    expect(find.text('المحافظة والقرية / المدينة'), findsOneWidget);
    expect(find.text('حفظ المحافظة والقرية'), findsOneWidget);
    expect(find.byKey(const Key('governorateSupport')), findsNothing);
    tester.state<FormFieldState<String>>(dropdown).didChange('Ramallah');
    await tester.pumpAndSettle();
    await pickVillage(tester, 'Birzeit');
    server.replies['/users/area'] = (
      200,
      {
        'user': _json(
          role: 'customer',
          governorate: 'رام الله والبيرة',
          area: 'Birzeit',
        ),
      },
    );
    await tester.ensureVisible(save);
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(server.calls.last.$2, {
      'governorate': 'رام الله والبيرة',
      'area': 'Birzeit',
    });
    expect(find.textContaining('تم تحديث المحافظة'), findsOneWidget);
  });

  Widget store() => StoreAccountScreen(
    user: UserModel.fromJson(_json(role: 'store')),
    token: 't',
    store: const StoreProfile(
      id: 's1',
      name: 'دكان المثال',
      sectionName: 'خضار',
      description: '',
      phone: '0599123456',
      governorate: 'نابلس',
      area: 'Huwara',
      lat: 32.2,
      lng: 35.2,
      ownerName: 'محمد المثال',
    ),
    loadChangeRequest: () async => null,
  );

  testWidgets('a store: its place with a lock, and support', (tester) async {
    await show(tester, store());
    expect(find.byIcon(Icons.lock_rounded), findsOneWidget);
    await scrollToSupport(tester);
    await tester.tap(find.byKey(const Key('governorateSupport')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byType(SupportChatScreen), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  for (final locale in const [Locale('ar'), Locale('en')]) {
    for (final scale in [1.3, 2.0]) {
      testWidgets('a small phone, $scale words, ${locale.languageCode}', (
        tester,
      ) async {
        for (final page in [profile(_json()), store()]) {
          await tester.pumpWidget(const SizedBox());
          await show(
            tester,
            page,
            size: const Size(320, 640),
            scale: scale,
            locale: locale,
            mode: scale == 2 ? ThemeMode.dark : ThemeMode.light,
          );
          final support = find.byKey(const Key('governorateSupport'));
          await scrollToSupport(tester);
          expect(support.hitTestable(), findsOneWidget);
          expect(tester.takeException(), isNull);
        }
      });
    }
  }
}

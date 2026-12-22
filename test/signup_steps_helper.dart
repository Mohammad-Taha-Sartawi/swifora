// Shared by the sign-up tests: the sign-up goes in steps (owner's pick «ب»,
// 2026-12-22), so a test fills the first step (name, phone, governorate,
// city) before it reaches the email and the password.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/location_catalog.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/widgets/ui/area_picker_field.dart';

/// One governorate with one city, as the server sends the catalog.
class SignupLocations implements HttpClientAdapter {
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final body = options.uri.path.endsWith('/locations/governorates')
        ? [
            {
              'name': 'Ramallah',
              'native': 'رام الله والبيرة',
              'cities': [
                {'name': 'Al-Bireh', 'native': 'البيرة'},
              ],
            },
          ]
        : <String, dynamic>{};
    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// Serves the catalog to the sign-up form of every test in the file.
void useSignupLocations() {
  setUpAll(() => MobileApiClient.testAdapter = SignupLocations());
  tearDownAll(() => MobileApiClient.testAdapter = null);
  setUp(LocationCatalog.clearCache);
}

/// Waits until the governorate list has come.
Future<void> waitForGovernorates(WidgetTester tester) async {
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 20)),
  );
  final field = find.byKey(const Key('governorateDropdown'));
  for (var attempt = 0; attempt < 40; attempt++) {
    await tester.pump(const Duration(milliseconds: 50));
    final button = find.descendant(
      of: field,
      matching: find.byType(DropdownButton<String>),
    );
    if (button.evaluate().isEmpty) continue;
    final items = tester.widget<DropdownButton<String>>(button).items;
    if (items != null && items.isNotEmpty) return;
  }
  fail('The governorate list did not load.');
}

/// Fills the first step. A dropdown's menu cannot open in a widget test, so
/// the governorate and the city are set as a pick sets them.
Future<void> fillSignupDetails(
  WidgetTester tester, {
  String name = 'Test Person',
  String phone = '0599123456',
}) async {
  await waitForGovernorates(tester);
  await tester.enterText(find.byKey(const Key('registerNameField')), name);
  await tester.enterText(find.byKey(const Key('registerPhoneField')), phone);
  tester
      .widget<DropdownButtonFormField<String>>(
        find.byKey(const Key('governorateDropdown')),
      )
      .onChanged!('Ramallah');
  await tester.pumpAndSettle();
  tester.widget<AreaPickerField>(find.byType(AreaPickerField)).onChanged!(
    'Al-Bireh',
  );
  await tester.pumpAndSettle();
  tester
      .state<FormFieldState<String>>(
        find.byKey(const Key('governorateDropdown')),
      )
      .didChange('Ramallah');
  tester
      .state<FormFieldState<String>>(find.byType(AreaPickerField))
      .didChange('Al-Bireh');
  await tester.pumpAndSettle();
}

/// «التالي».
Future<void> tapSignupNext(WidgetTester tester) async {
  final next = find.byKey(const Key('signupNext'));
  await tester.ensureVisible(next);
  await tester.tap(next);
  await tester.pumpAndSettle();
}

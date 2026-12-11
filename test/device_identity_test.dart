import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/device_identity.dart';

void main() {
  final uuid = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  );

  test('a new install id is a version 4 UUID the server accepts', () {
    for (var seed = 0; seed < 50; seed++) {
      expect(DeviceIdentity.newInstallId(Random(seed)), matches(uuid));
    }
  });

  test('install ids differ', () {
    final ids = List.generate(100, (_) => DeviceIdentity.newInstallId());
    expect(ids.toSet(), hasLength(100));
  });

  test('no header off a phone (tests run on the computer)', () async {
    DeviceIdentity.reset();
    expect(await DeviceIdentity.header(), isNull);
  });
}

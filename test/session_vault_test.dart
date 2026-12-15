// On iPhone the session is kept readable from the first unlock on, so a
// silent push on a locked phone can still send the driver's location. A
// session saved by an earlier version (readable only while unlocked) is
// moved once; Android keeps it as it was.
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/session_storage.dart';

/// A Keychain stand-in that records what was asked of it.
class _FakeKeychain implements FlutterSecureStorage {
  _FakeKeychain(this.name, this.log, [Map<String, String>? items])
    : items = {...?items};

  final String name;
  final List<String> log;
  final Map<String, String> items;

  /// Writing fails once with a duplicate item (an old item, other access).
  bool duplicateOnce = false;

  @override
  dynamic noSuchMethod(Invocation invocation) {
    final key = invocation.namedArguments[#key] as String?;
    switch (invocation.memberName) {
      case #read:
        log.add('$name.read');
        return Future<String?>.value(items[key]);
      case #write:
        log.add('$name.write');
        if (duplicateOnce) {
          duplicateOnce = false;
          return Future<void>.error(
            PlatformException(code: 'Unexpected security result code'),
          );
        }
        items[key!] = invocation.namedArguments[#value] as String;
        return Future<void>.value();
      case #delete:
        log.add('$name.delete');
        items.remove(key);
        return Future<void>.value();
    }
    return super.noSuchMethod(invocation);
  }
}

void main() {
  const key = SessionStorage.secureTokenKey;

  test('iPhone: an old session is moved once, the old item first', () async {
    final log = <String>[];
    final current = _FakeKeychain('new', log);
    final legacy = _FakeKeychain('old', log, {key: 'token-1'});
    final vault = FlutterSecureTokenVault(storage: current, legacy: legacy);

    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    try {
      expect(await vault.read(key), 'token-1');
      expect(current.items[key], 'token-1');
      expect(legacy.items, isEmpty);
      // The Keychain keeps one item per key: delete before the new write.
      expect(log, ['new.read', 'old.read', 'old.delete', 'new.write']);

      log.clear();
      expect(await vault.read(key), 'token-1');
      expect(log, ['new.read'], reason: 'moved once');
    } finally {
      debugDefaultTargetPlatformOverride = null;
    }
  });

  test('iPhone: a write over an old item replaces it', () async {
    final log = <String>[];
    final current = _FakeKeychain('new', log)..duplicateOnce = true;
    final vault = FlutterSecureTokenVault(
      storage: current,
      legacy: _FakeKeychain('old', log),
    );

    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    try {
      await vault.write(key, 'token-2');
    } finally {
      debugDefaultTargetPlatformOverride = null;
    }
    expect(current.items[key], 'token-2');
    expect(log, ['new.write', 'new.delete', 'new.write']);
  });

  test('Android: nothing moves and no old item is looked for', () async {
    final log = <String>[];
    final vault = FlutterSecureTokenVault(
      storage: _FakeKeychain('new', log),
      legacy: _FakeKeychain('old', log, {key: 'token-1'}),
    );

    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    try {
      expect(await vault.read(key), isNull);
    } finally {
      debugDefaultTargetPlatformOverride = null;
    }
    expect(log, ['new.read']);
  });
}

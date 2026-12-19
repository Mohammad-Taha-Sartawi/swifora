// A new order has its own sound: with the app closed Android plays it from
// the `swifora_new_order` notification channel the server sends it on;
// with the app open the app plays the same sound itself.
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/new_order_sound.dart';
import 'package:swifora/services/push_notification_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final service = PushNotificationService.instance;
  final devicePlayer = NewOrderSound.player;
  late int played;

  setUp(() {
    played = 0;
    NewOrderSound.player = () async => played++;
  });
  tearDown(() {
    NewOrderSound.stopRepeating();
    NewOrderSound.player = devicePlayer;
  });

  ForegroundPush push(String type) => ForegroundPush(
    title: 'طلب جديد',
    body: 'نابلس',
    data: {'type': type, 'orderId': 'o1'},
  );

  test('a new order in the open app sounds and is still shown', () async {
    final received = <ForegroundPush>[];
    final sub = service.onForeground.listen(received.add);
    service.handleForeground(push(newOrderPushType));
    await Future<void>.delayed(Duration.zero);

    expect(played, 1);
    expect(received.single.data['type'], 'new_order');
    await sub.cancel();
  });

  test('on iPhone the open app plays it too (AppDelegate.swift)', () async {
    final calls = <String>[];
    const channel = MethodChannel('swifora/sound');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      return true;
    });
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    try {
      await devicePlayer();
    } finally {
      debugDefaultTargetPlatformOverride = null;
      messenger.setMockMethodCallHandler(channel, null);
    }
    expect(calls, ['playNewOrder']);
  });

  group('it rings again until it is opened (the owner, 2026-12-18)', () {
    Future<void> wait(WidgetTester tester, int seconds) =>
        tester.pump(Duration(seconds: seconds));

    testWidgets('every 5 seconds, for 30 seconds', (tester) async {
      await tester.pumpWidget(const SizedBox());
      NewOrderSound.playAndRepeat();
      await tester.pump();
      expect(played, 1);
      expect(NewOrderSound.ringingSince.value, isNotNull);
      await wait(tester, 5);
      expect(played, 2);
      await wait(tester, 4);
      expect(played, 2, reason: 'not before 5 seconds');
      await wait(tester, 1);
      expect(played, 3);
      await wait(tester, 20);
      expect(played, 7, reason: 'the last ring at 30 seconds');
      await wait(tester, 5);
      expect(played, 7);
      expect(NewOrderSound.isRepeating, isFalse);
      expect(NewOrderSound.ringingSince.value, isNull);
      await wait(tester, 60);
      expect(played, 7);
    });

    testWidgets('a touch elsewhere does not stop it', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(home: Scaffold(body: Text('طلبات جديدة'))),
      );
      NewOrderSound.playAndRepeat();
      await wait(tester, 5);
      expect(played, 2);
      await tester.tapAt(const Offset(10, 10));
      expect(NewOrderSound.isRepeating, isTrue);
      await wait(tester, 5);
      expect(played, 3);
      NewOrderSound.stopRepeating();
    });

    testWidgets('leaving the app stops it (the notification rings there)', (
      tester,
    ) async {
      await tester.pumpWidget(const SizedBox());
      NewOrderSound.playAndRepeat();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      expect(NewOrderSound.isRepeating, isFalse);
      await wait(tester, 60);
      expect(played, 1);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    });

    testWidgets('a newer order rings again and restarts the 30 seconds', (
      tester,
    ) async {
      await tester.pumpWidget(const SizedBox());
      NewOrderSound.playAndRepeat();
      await wait(tester, 25);
      expect(played, 6);
      NewOrderSound.playAndRepeat();
      expect(played, 7, reason: 'the new order rings at once');
      await wait(tester, 30);
      expect(played, 13, reason: 'one timer only, counted again');
      await wait(tester, 5);
      expect(NewOrderSound.isRepeating, isFalse);
    });
  });

  // One Swifora sound for every notification (the owner, 2026-12-18):
  // another notice rings once, without ringing again.
  test('other pushes ring once with the same sound, not again', () async {
    for (final type in ['new_offer', 'offer_accepted', 'order_chat', '']) {
      service.handleForeground(push(type));
    }
    await Future<void>.delayed(Duration.zero);
    expect(played, 4);
    expect(NewOrderSound.isRepeating, isFalse);
  });

  test('a sound that fails to play changes nothing', () async {
    NewOrderSound.player = () async => throw PlatformException(code: 'x');
    final received = <ForegroundPush>[];
    final sub = service.onForeground.listen(received.add);
    service.handleForeground(push(newOrderPushType));
    await Future<void>.delayed(Duration.zero);
    expect(received, hasLength(1));
    await sub.cancel();
  });

  test('on Android the app asks MainActivity to play it', () async {
    NewOrderSound.player = devicePlayer;
    const channel = MethodChannel('swifora/sound');
    final calls = <String>[];
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    await NewOrderSound.play();
    expect(calls, ['playNewOrder']);
  });

  group('the Android side matches', () {
    final activity = File(
      'android/app/src/main/kotlin/com/swifora/app/MainActivity.kt',
    ).readAsStringSync();
    final server = File(
      'swifora_backend/src/services/pushNotifications.js',
    ).readAsStringSync();

    test('the channel the server sends new orders on is created', () {
      expect(activity, contains('NEW_ORDER_CHANNEL_ID = "swifora_new_order"'));
      expect(activity, contains('setSound(newOrderSoundUri(), audio)'));
      expect(server, contains("'swifora_new_order'"));
    });

    test('the open-app call is answered', () {
      expect(activity, contains('SOUND_CHANNEL = "swifora/sound"'));
      expect(activity, contains('call.method == "playNewOrder"'));
    });

    test('the sound is a short PCM wave kept in release builds', () {
      final bytes = File(
        'android/app/src/main/res/raw/new_order.wav',
      ).readAsBytesSync();
      final header = ByteData.sublistView(bytes);
      String ascii(int at) => String.fromCharCodes(bytes.sublist(at, at + 4));
      expect(ascii(0), 'RIFF');
      expect(ascii(8), 'WAVE');
      expect(header.getUint16(20, Endian.little), 1, reason: 'PCM');
      final seconds =
          header.getUint32(40, Endian.little) /
          header.getUint32(28, Endian.little);
      expect(seconds, inInclusiveRange(0.3, 2.0));

      expect(
        File('android/app/src/main/res/raw/keep.xml').readAsStringSync(),
        contains('tools:keep="@raw/new_order"'),
      );
    });
  });
}

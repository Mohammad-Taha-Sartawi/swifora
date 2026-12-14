// A new order has its own sound: with the app closed Android plays it from
// the `swifora_new_order` notification channel the server sends it on;
// with the app open the app plays the same sound itself.
import 'dart:io';
import 'dart:typed_data';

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
  tearDown(() => NewOrderSound.player = devicePlayer);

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

  test('other pushes do not play the new-order sound', () async {
    for (final type in ['new_offer', 'offer_accepted', 'order_chat', '']) {
      service.handleForeground(push(type));
    }
    await Future<void>.delayed(Duration.zero);
    expect(played, 0);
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

  group('the iPhone side matches', () {
    final delegate = File('ios/Runner/AppDelegate.swift').readAsStringSync();
    final project = File(
      'ios/Runner.xcodeproj/project.pbxproj',
    ).readAsStringSync();
    final server = File(
      'swifora_backend/src/services/pushNotifications.js',
    ).readAsStringSync();

    test('the open-app call is answered', () {
      expect(delegate, contains('name: "swifora/sound"'));
      expect(delegate, contains('call.method == "playNewOrder"'));
    });

    test('the sound is in the app and named by the server', () {
      expect(
        File('ios/Runner/new_order.wav').readAsBytesSync(),
        File('android/app/src/main/res/raw/new_order.wav').readAsBytesSync(),
      );
      expect(project, contains('new_order.wav in Resources'));
      expect(server, contains("'new_order.wav'"));
    });
  });
}

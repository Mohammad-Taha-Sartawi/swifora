// A new order has its own sound: with the app closed Android plays it from
// the `swifora_new_order_v3` notification channel the server sends it on;
// with the app open the app plays the same sound itself. Every other
// notification has the short sound (the owner, 2026-12-23).
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/new_order_sound.dart';
import 'package:swifora/services/push_notification_service.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/widgets/new_order_seen_on_touch.dart';

class _ConnectedSocket extends SocketService {
  _ConnectedSocket() : super.forTest();

  @override
  bool get isConnected => true;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final service = PushNotificationService.instance;
  final devicePlayer = NewOrderSound.player;
  final deviceNoticePlayer = NewOrderSound.noticePlayer;
  late int played;
  late int notices;

  setUp(() {
    played = 0;
    notices = 0;
    NewOrderSound.player = () async => played++;
    NewOrderSound.noticePlayer = () async => notices++;
  });
  tearDown(() {
    NewOrderSound.stopRepeating();
    NewOrderSound.player = devicePlayer;
    NewOrderSound.noticePlayer = deviceNoticePlayer;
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
    expect(notices, 0);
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
      await deviceNoticePlayer();
    } finally {
      debugDefaultTargetPlatformOverride = null;
      messenger.setMockMethodCallHandler(channel, null);
    }
    expect(calls, ['playNewOrder', 'playNotice']);
  });

  group('it rings again until it is opened (the owner, 2026-12-24)', () {
    Future<void> wait(WidgetTester tester, int seconds) =>
        tester.pump(Duration(seconds: seconds));

    testWidgets('every 15 seconds, with no end of its own', (tester) async {
      await tester.pumpWidget(const SizedBox());
      NewOrderSound.playAndRepeat();
      await tester.pump();
      expect(played, 1);
      expect(NewOrderSound.ringingSince.value, isNotNull);
      await wait(tester, 14);
      expect(played, 1, reason: 'not before 15 seconds');
      await wait(tester, 1);
      expect(played, 2);
      await wait(tester, 15 * 20);
      expect(played, 22, reason: 'still ringing after 5 minutes');
      expect(NewOrderSound.isRepeating, isTrue);
      NewOrderSound.stopRepeating();
      await wait(tester, 60);
      expect(played, 22);
      expect(NewOrderSound.ringingSince.value, isNull);
    });

    testWidgets('opened or silenced, it stops and tells the server', (
      tester,
    ) async {
      final reported = <String>[];
      NewOrderSound.seenReporter = reported.add;
      addTearDown(() => NewOrderSound.seenReporter = null);
      await tester.pumpWidget(const SizedBox());
      NewOrderSound.playAndRepeat();
      NewOrderSound.seen('order');
      expect(NewOrderSound.isRepeating, isFalse);
      expect(reported, ['order']);
      await wait(tester, 60);
      expect(played, 1);
    });

    testWidgets('a touch elsewhere does not stop it', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(home: Scaffold(body: Text('طلبات جديدة'))),
      );
      NewOrderSound.playAndRepeat();
      await wait(tester, 15);
      expect(played, 2);
      await tester.tapAt(const Offset(10, 10));
      expect(NewOrderSound.isRepeating, isTrue);
      await wait(tester, 15);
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

    // The review of 2026-12-25: back in the app the sound here is off, but
    // the server still rings; it was only told by a touch during a ring.
    testWidgets('back in the app, the first touch on the fresh list is what '
        'opens it', (tester) async {
      final reported = <String>[];
      NewOrderSound.seenReporter = reported.add;
      addTearDown(() => NewOrderSound.seenReporter = null);
      var asked = 1;
      var loaded = 1;
      var shown = true;
      await tester.pumpWidget(
        MaterialApp(
          home: NewOrderSeenOnTouch(
            kind: 'order',
            shown: () => shown,
            asked: () => asked,
            loaded: () => loaded,
            child: const Scaffold(body: SizedBox.expand()),
          ),
        ),
      );
      Future<void> touch() => tester.tapAt(const Offset(100, 100));
      await touch();
      expect(reported, isEmpty, reason: 'nothing rang');

      NewOrderSound.playAndRepeat();
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(state);
      }
      await tester.pump();
      expect(NewOrderSound.isRepeating, isFalse);
      await touch();
      expect(reported, isEmpty, reason: 'still the list from before');
      loaded = ++asked;
      shown = false;
      await touch();
      expect(reported, isEmpty, reason: 'the new orders are not on screen');
      shown = true;
      await touch();
      expect(reported, ['order'], reason: 'the server stops ringing');
      await touch();
      expect(reported, ['order'], reason: 'told once');
    });

    testWidgets('a newer order rings at once and counts 15 seconds anew', (
      tester,
    ) async {
      await tester.pumpWidget(const SizedBox());
      NewOrderSound.playAndRepeat();
      await wait(tester, 10);
      expect(played, 1);
      NewOrderSound.playAndRepeat();
      expect(played, 2, reason: 'the new order rings at once');
      await wait(tester, 14);
      expect(played, 2, reason: 'one timer only, counted again');
      await wait(tester, 1);
      expect(played, 3);
      NewOrderSound.stopRepeating();
    });

    test(
      'the server ringing again is not shown twice in the open app',
      () async {
        final received = <ForegroundPush>[];
        final sub = service.onForeground.listen(received.add);
        final repeat = ForegroundPush(
          title: 'طلب جديد',
          body: 'نابلس',
          data: {'type': newOrderPushType, 'orderId': 'o1', 'ringRepeat': '1'},
        );
        NewOrderSound.playAndRepeat();
        service.handleForeground(repeat);
        await Future<void>.delayed(Duration.zero);
        expect(played, 1, reason: 'the app already rings by itself');
        NewOrderSound.stopRepeating();
        service.handleForeground(repeat);
        await Future<void>.delayed(Duration.zero);
        expect(played, 2, reason: 'back in the app, it rings again');
        expect(NewOrderSound.isRepeating, isTrue);
        expect(received, isEmpty, reason: 'never a second notice');
        await sub.cancel();
      },
    );

    test('a tapped new order is opened: it stops ringing', () {
      final reported = <String>[];
      NewOrderSound.seenReporter = reported.add;
      addTearDown(() => NewOrderSound.seenReporter = null);
      NewOrderSound.playAndRepeat();
      service.handleOpened({'type': storeNewOrderPushType, 'orderId': 's1'});
      expect(NewOrderSound.isRepeating, isFalse);
      expect(reported, ['store_order']);
      service.takePendingOpen();
    });
  });

  // Another notice has the short sound, once, without ringing again.
  test('other pushes ring once with the short sound, not again', () async {
    for (final type in ['new_offer', 'offer_accepted', 'order_chat', '']) {
      service.handleForeground(push(type));
    }
    await Future<void>.delayed(Duration.zero);
    expect(notices, 4);
    expect(played, 0);
    expect(NewOrderSound.isRepeating, isFalse);
  });

  // A store hears its new order as a driver does (2026-12-22).
  group("a store's new order", () {
    test('without the live connection its push rings again and again', () {
      service.handleForeground(push(storeNewOrderPushType));
      expect(played, 1);
      expect(NewOrderSound.isRepeating, isTrue);
    });

    test('while it rings already, the push adds nothing', () {
      SocketService.testInstance = _ConnectedSocket();
      addTearDown(() => SocketService.testInstance = null);
      NewOrderSound.playAndRepeat();
      service.handleForeground(push(storeNewOrderPushType));
      expect(played, 1);
      expect(NewOrderSound.isRepeating, isTrue);
    });

    test('silenced, or its live event missed: the push rings once', () {
      SocketService.testInstance = _ConnectedSocket();
      addTearDown(() => SocketService.testInstance = null);
      service.handleForeground(push(storeNewOrderPushType));
      expect(played, 1);
      expect(NewOrderSound.isRepeating, isFalse);
    });
  });

  test(
    "the team's message in the open app rings, and is not shown twice",
    () async {
      final received = <ForegroundPush>[];
      final sub = service.onForeground.listen(received.add);
      service.handleForeground(push('broadcast'));
      await Future<void>.delayed(Duration.zero);
      expect(notices, 1);
      expect(played, 0);
      expect(received, isEmpty);
      await sub.cancel();
    },
  );

  test('a silent location request makes no sound', () {
    service.handleForeground(push(locationRefreshPushType));
    expect(played + notices, 0);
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
    NewOrderSound.noticePlayer = deviceNoticePlayer;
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
    await NewOrderSound.playNotice();
    expect(calls, ['playNewOrder', 'playNotice']);
  });

  group('the Android side matches', () {
    const kotlin = 'android/app/src/main/kotlin/com/swifora/app';
    final activity = File('$kotlin/MainActivity.kt').readAsStringSync();
    final channels = File('$kotlin/NotificationChannels.kt').readAsStringSync();
    final application = File(
      '$kotlin/SwiforaApplication.kt',
    ).readAsStringSync();
    final manifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    final server = File(
      'swifora_backend/src/services/pushNotifications.js',
    ).readAsStringSync();

    test('the channels the server names are the ones created', () {
      String created(String name) =>
          RegExp('const val $name = "([a-z0-9_]+)"').firstMatch(channels)![1]!;
      String sent(String name) => RegExp(
        "const $name = \\{ channelId: '([a-z0-9_]+)'",
      ).firstMatch(server)![1]!;
      expect(created('NEW_ORDER_CHANNEL_ID'), sent('NEW_ORDER_ANDROID'));
      expect(created('ORDER_CHANNEL_ID'), sent('DEFAULT_ANDROID'));
      expect(
        manifest,
        contains('android:value="${created('ORDER_CHANNEL_ID')}"'),
      );
    });

    // 2026-12-22: the channel kept the sound by its number, which changed
    // in an update, and new orders arrived silent.
    test('the sound is named, never by its number in one build', () {
      expect(channels, contains(r'/raw/$sound"'));
      for (final source in [channels, activity, application]) {
        final code = source
            .split('\n')
            .where((line) => !line.trimLeft().startsWith(RegExp(r'\*|/\*|//')))
            .join('\n');
        expect(code, isNot(contains('R.raw')));
      }
    });

    test('the channels are made when the process starts, not the screen', () {
      expect(manifest, contains('android:name=".SwiforaApplication"'));
      expect(application, contains('NotificationChannels.create(this)'));
    });

    test('the open-app call is answered', () {
      expect(activity, contains('SOUND_CHANNEL = "swifora/sound"'));
      expect(activity, contains('"playNewOrder" ->'));
      expect(activity, contains('"playNotice" ->'));
    });

    // An iPhone that does not find the file rings with its own sound.
    test('both sounds are the ones the server names, on both phones', () {
      final project = File(
        'ios/Runner.xcodeproj/project.pbxproj',
      ).readAsStringSync();
      final delegate = File('ios/Runner/AppDelegate.swift').readAsStringSync();
      for (final (constant, name) in [
        ('ORDER_SOUND', 'swifora_order'),
        ('NOTICE_SOUND', 'swifora_notice'),
      ]) {
        expect(channels, contains('const val $constant = "$name"'));
        expect(server, contains("sound: '$name'"));
        expect(server, contains("ios: '$name.wav'"));
        expect(project, contains('/* $name.wav in Resources */,'));
        expect(delegate, contains('AppDelegate.sound("$name")'));
        expect(
          File('ios/Runner/$name.wav').readAsBytesSync(),
          File('android/app/src/main/res/raw/$name.wav').readAsBytesSync(),
        );
      }
      // The app says it has them, or the server names the older one.
      final registration = File(
        'lib/services/push_notification_service.dart',
      ).readAsStringSync();
      expect(registration, contains("'soundSet': 2"));
      expect(server, contains('NEW_SOUND_SET = 2;'));
      // Apps that have not said so yet are still sent this one.
      expect(project, contains('/* new_order.wav in Resources */,'));
    });

    for (final name in ['swifora_order', 'swifora_notice']) {
      test('$name is a short PCM wave kept in release builds', () {
        final bytes = File(
          'android/app/src/main/res/raw/$name.wav',
        ).readAsBytesSync();
        final header = ByteData.sublistView(bytes);
        String ascii(int at) => String.fromCharCodes(bytes.sublist(at, at + 4));
        expect(ascii(0), 'RIFF');
        expect(ascii(8), 'WAVE');
        expect(header.getUint16(20, Endian.little), 1, reason: 'PCM');
        final seconds =
            header.getUint32(40, Endian.little) /
            header.getUint32(28, Endian.little);
        expect(seconds, inInclusiveRange(0.3, 4.0));

        expect(
          File('android/app/src/main/res/raw/keep.xml').readAsStringSync(),
          contains('@raw/$name'),
        );
      });
    }
  });
}

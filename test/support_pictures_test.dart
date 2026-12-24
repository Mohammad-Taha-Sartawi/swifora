// Pictures in the support chat and with a report: picked, sent with what is
// typed, how much of it was sent, a failure that can be tried again, the
// team's picture shown with its words, in both languages, Day and Night.
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/report_screen.dart';
import 'package:swifora/screens/support_chat_screen.dart';
import 'package:swifora/services/report_service.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/services/support_chat_service.dart';
import 'package:swifora/widgets/chat_picture.dart';

import 'ux03_screen_harness.dart';

final _png = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
);

class _Chat extends ChatService {
  _Chat() : super('t');

  List<Map<String, dynamic>> history = [];
  final List<Map<String, Object?>> sent = [];
  final List<String> opened = [];
  Completer<Map<String, dynamic>>? answer;
  void Function(double)? progress;

  @override
  Future<List<Map<String, dynamic>>> getHistory() async => [...history];
  @override
  Future<void> markAdminRead() async {}
  @override
  Future<Uint8List> image(String imageId) async {
    opened.add(imageId);
    return _png;
  }

  @override
  Future<Map<String, dynamic>> sendPicture({
    required Uint8List bytes,
    required String name,
    String text = '',
    void Function(double progress)? onProgress,
  }) {
    sent.add({'name': name, 'text': text, 'size': bytes.length});
    progress = onProgress;
    return (answer = Completer()).future;
  }
}

class _Reports extends ReportService {
  List<Map<String, dynamic>> mine = [];
  final List<Map<String, Object?>> sent = [];

  @override
  Future<List<Map<String, dynamic>>> getMyReports(String token) async => mine;
  @override
  Future<Map<String, dynamic>> submitReport({
    required String token,
    required String reportedPublicId,
    required String reportType,
    required String content,
    Map<String, String> about = const {},
  }) async {
    sent.add({'content': content, 'picture': null});
    return {'success': true};
  }

  @override
  Future<Map<String, dynamic>> submitReportWithPicture({
    required String token,
    required String reportedPublicId,
    required String reportType,
    required String content,
    required ({Uint8List bytes, String name}) picture,
    Map<String, String> about = const {},
  }) async {
    sent.add({'content': content, 'picture': picture.name, 'about': about});
    return {'success': true};
  }
}

void main() {
  late Ux03Harness harness;
  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  Future<PickedChatImage?> gallery(Object source) async =>
      (bytes: _png, name: 'screen.png');

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> show(
    WidgetTester tester,
    Widget screen, {
    ThemeMode mode = ThemeMode.light,
    String language = 'en',
  }) async {
    await tester.pumpWidget(
      harness.app(screen, themeMode: mode, locale: Locale(language)),
    );
    await settle(tester);
  }

  Future<void> attach(WidgetTester tester, String key) async {
    await tester.ensureVisible(find.byKey(Key(key)));
    await tester.tap(find.byKey(Key(key)));
    await settle(tester);
    await tester.tap(find.byKey(const Key('chatPickGallery')));
    await settle(tester);
  }

  test('the words of a line: the caption with a picture, else the text', () {
    expect(supportLineWords({'text': 'hi'}), 'hi');
    expect(
      supportLineWords({'text': 'old app', 'imageId': 'i', 'caption': 'new'}),
      'new',
    );
    expect(supportLineWords({'text': 'old app', 'imageId': 'i'}), '');
  });

  testWidgets('a picture goes with what is typed; its progress; then sent', (
    tester,
  ) async {
    final chat = _Chat();
    await show(
      tester,
      SupportChatScreen(token: 't', service: chat, pickImage: gallery),
    );
    await tester.enterText(find.byType(TextField), 'Look here');
    await attach(tester, 'supportAttach');

    expect(chat.sent, [
      {'name': 'screen.png', 'text': 'Look here', 'size': _png.length},
    ]);
    expect(find.text('Look here'), findsOneWidget, reason: 'out of the box');
    chat.progress!(0.5);
    await tester.pump();
    expect(
      tester
          .widget<LinearProgressIndicator>(
            find.byKey(const Key('supportPictureProgress')),
          )
          .value,
      0.5,
    );
    chat.answer!.complete({
      '_id': 'm1',
      'sender': 'user',
      'text': '📷 Look here',
      'caption': 'Look here',
      'imageId': 'i1',
      'createdAt': '2026-12-24T08:00:00.000Z',
    });
    await settle(tester);
    expect(find.byKey(const Key('supportPictureProgress')), findsNothing);
    expect(find.byKey(const Key('supportImage:i1')), findsOneWidget);
    expect(chat.opened, ['i1']);
    expect(find.text('📷 Look here'), findsNothing);
  });

  testWidgets('refused: why, and the same picture again on a tap', (
    tester,
  ) async {
    final chat = _Chat();
    await show(
      tester,
      SupportChatScreen(token: 't', service: chat, pickImage: gallery),
    );
    await attach(tester, 'supportAttach');
    chat.answer!.completeError(
      const SupportPictureException('الصورة كبيرة: الحد 3 ميغابايت.'),
    );
    await settle(tester);
    expect(find.text('الصورة كبيرة: الحد 3 ميغابايت.'), findsOneWidget);
    await tester.tap(find.text('Not sent — tap to try again'));
    await settle(tester);
    expect(chat.sent.length, 2);
    expect(chat.sent.last['name'], 'screen.png');
    chat.answer!.complete({'_id': 'm2', 'sender': 'user', 'imageId': 'i2'});
    await settle(tester);
    expect(find.text('Not sent — tap to try again'), findsNothing);
    expect(find.byKey(const Key('supportImage:i2')), findsOneWidget);
  });

  testWidgets('the team\'s picture, read or live, without the old app words', (
    tester,
  ) async {
    final chat = _Chat()
      ..history = [
        {
          '_id': 'a',
          'sender': 'admin',
          'text': 'من هون\nوصلتك صورة، حدّث التطبيق لتشوفها',
          'caption': 'من هون',
          'imageId': 'i3',
          'createdAt': '2026-12-24T08:00:00.000Z',
        },
      ];
    for (final mode in [ThemeMode.light, ThemeMode.dark]) {
      await show(
        tester,
        SupportChatScreen(token: 't', service: chat),
        mode: mode,
        language: 'ar',
      );
      expect(find.text('من هون'), findsOneWidget);
      expect(find.byKey(const Key('supportImage:i3')), findsOneWidget);
      expect(find.textContaining('حدّث التطبيق'), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    }
    await show(tester, SupportChatScreen(token: 't', service: chat));
    SocketService.instance.debugReceiveSupportReply({
      '_id': 'b',
      'sender': 'admin',
      'text': 'وصلتك صورة، حدّث التطبيق لتشوفها',
      'imageId': 'i4',
      'createdAt': '2026-12-24T08:01:00.000Z',
    });
    await settle(tester);
    expect(find.byKey(const Key('supportImage:i4')), findsOneWidget);
    expect(find.textContaining('حدّث التطبيق'), findsNothing);
  });

  testWidgets('a report: a picture picked, taken off, picked again and sent', (
    tester,
  ) async {
    final reports = _Reports();
    await show(
      tester,
      ReportScreen(
        token: 't',
        reportType: 'driver',
        title: 'Report',
        service: reports,
        pickImage: gallery,
        about: const {'orderId': 'o1'},
        aboutLabel: 'the driver',
      ),
    );
    await tester.enterText(find.byType(TextFormField), 'Broken');
    await attach(tester, 'reportAddPicture');
    expect(find.byKey(const Key('reportAddPicture')), findsNothing);
    await tester.tap(find.byKey(const Key('reportRemovePicture')));
    await settle(tester);
    await attach(tester, 'reportAddPicture');
    await tester.ensureVisible(find.byType(ElevatedButton));
    await tester.tap(find.byType(ElevatedButton));
    await settle(tester);
    expect(reports.sent, [
      {
        'content': 'Broken',
        'picture': 'screen.png',
        'about': {'orderId': 'o1'},
      },
    ]);
  });

  testWidgets('my reports: their pictures and the reply\'s', (tester) async {
    final reports = _Reports()
      ..mine = [
        {
          'reportedPublicId': '1',
          'content': 'Broken',
          'status': 'in-review',
          'imageId': 'r1',
          'replies': [
            {
              'sender': 'admin',
              'text': 'شوف\nوصلتك صورة، حدّث التطبيق لتشوفها',
              'caption': 'شوف',
              'imageId': 'r2',
            },
            {'sender': 'admin', 'text': 'Words only'},
          ],
        },
      ];
    await show(
      tester,
      ReportScreen(
        token: 't',
        reportType: 'driver',
        title: 'Report',
        service: reports,
      ),
    );
    expect(find.byKey(const Key('reportImage:r1')), findsOneWidget);
    expect(find.byKey(const Key('reportImage:r2')), findsOneWidget);
    expect(find.text('شوف'), findsOneWidget);
    expect(find.text('Words only'), findsOneWidget);
    expect(find.textContaining('حدّث التطبيق'), findsNothing);
  });
}

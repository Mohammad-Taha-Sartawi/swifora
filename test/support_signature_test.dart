// The owner's name inside their support reply («سارة · موظفة دعم») and the
// date and time under every line, sent and received (the owner, 2026-12-16).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/support_chat_screen.dart';
import 'package:swifora/services/date_format.dart';

import 'ux03_screen_harness.dart';

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });

  tearDown(() {
    harness.dispose();
  });

  test('supportSignatureOf reads a whole signature, else null', () {
    expect(
      supportSignatureOf({
        'signature': {'title': 'موظفة', 'name': 'سارة'},
      }),
      {'title': 'موظفة', 'name': 'سارة'},
    );
    expect(supportSignatureOf({'text': 'hi'}), isNull);
    expect(
      supportSignatureOf({
        'signature': {'title': 'موظف', 'name': ' '},
      }),
      isNull,
    );
  });

  testWidgets(
    'the owner name shows inside their reply, every line has its time',
    (tester) async {
      const userAt = '2026-12-16T08:04:00.000Z';
      const ownerAt = '2026-12-16T08:06:00.000Z';
      const staffAt = '2026-12-16T08:07:00.000Z';
      harness.api.supportHistory = [
        {
          '_id': 'm1',
          'sender': 'user',
          'text': 'Where is my order?',
          'createdAt': userAt,
        },
        {
          '_id': 'm2',
          'sender': 'admin',
          'text': 'On its way.',
          'createdAt': ownerAt,
          'signature': {'title': 'موظفة', 'name': 'سارة'},
        },
        {
          '_id': 'm3',
          'sender': 'admin',
          'text': 'Anything else?',
          'createdAt': staffAt,
          'signature': {'title': 'فريق الدعم', 'name': 'ملاك'},
        },
        {
          '_id': 'm4',
          'sender': 'admin',
          'text': 'Old reply.',
          'createdAt': staffAt,
        },
      ];

      await harness.pumpScreen(tester, Ux03Screen.supportChat);
      await tester.pumpAndSettle();

      // The owner's chosen name, a staff member's account name; the user's
      // own line and an old reply without one carry none (English here).
      expect(
        tester.widget<Text>(find.byKey(const Key('supportSignature:1'))).data,
        'سارة · Support (موظفة)',
      );
      expect(
        tester.widget<Text>(find.byKey(const Key('supportSignature:2'))).data,
        'ملاك · Support team',
      );
      expect(find.byKey(const Key('supportSignature:0')), findsNothing);
      expect(find.byKey(const Key('supportSignature:3')), findsNothing);

      // Every line, sent and received, shows its day and time.
      for (final entry in {0: userAt, 1: ownerAt, 2: staffAt}.entries) {
        final time = tester.widget<Text>(
          find.byKey(Key('supportTime:${entry.key}')),
        );
        expect(time.data, formatDisplayDateTime(DateTime.parse(entry.value)));
        expect(time.data, contains('16/12/2026'));
      }
      expect(tester.takeException(), isNull);
    },
  );
}

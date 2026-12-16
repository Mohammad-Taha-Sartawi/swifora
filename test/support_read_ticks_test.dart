// Seen ticks in the support chat, like WhatsApp (the owner, 2026-12-16): under
// the user's own lines, a clock while sending, one tick once it reached the
// support team, two blue ticks once the team saw it (at once, by socket).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/support_chat_screen.dart';
import 'package:swifora/services/socket_service.dart';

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

  test('the state of a line', () {
    expect(
      supportTickState({'text': 'hi', 'pending': true}),
      SupportTickState.sending,
    );
    expect(
      supportTickState({'_id': 'm1', 'read': false}),
      SupportTickState.sent,
    );
    expect(supportTickState({'_id': 'm1'}), SupportTickState.sent);
    expect(
      supportTickState({'_id': 'm1', 'read': true}),
      SupportTickState.seen,
    );
  });

  IconData iconOf(WidgetTester tester, String key) => tester
      .widget<Icon>(
        find.descendant(of: find.byKey(Key(key)), matching: find.byType(Icon)),
      )
      .icon!;

  testWidgets('one tick, two blue ticks once seen; support lines carry none', (
    tester,
  ) async {
    harness.api.supportHistory = [
      {
        '_id': 'm1',
        'sender': 'user',
        'text': 'Seen already',
        'read': true,
        'createdAt': '2026-12-16T08:00:00.000Z',
      },
      {
        '_id': 'm2',
        'sender': 'admin',
        'text': 'Hello',
        'read': true,
        'createdAt': '2026-12-16T08:01:00.000Z',
      },
      {
        '_id': 'm3',
        'sender': 'user',
        'text': 'Not seen yet',
        'read': false,
        'createdAt': '2026-12-16T08:02:00.000Z',
      },
    ];

    await harness.pumpScreen(tester, Ux03Screen.supportChat);
    await tester.pumpAndSettle();

    expect(iconOf(tester, 'supportTicks:0'), Icons.done_all);
    final seen = tester.widget<Icon>(
      find.descendant(
        of: find.byKey(const Key('supportTicks:0')),
        matching: find.byType(Icon),
      ),
    );
    expect(seen.color, SupportTicks.seenBlue);
    expect(find.byKey(const Key('supportTicks:1')), findsNothing);
    expect(iconOf(tester, 'supportTicks:2'), Icons.done);

    // The support team opens the conversation: blue at once.
    SocketService.instance.debugReceiveSupportRead({
      'userId': 'u1',
      'sender': 'user',
    });
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(iconOf(tester, 'supportTicks:2'), Icons.done_all);

    // The other notice (the user saw support lines) changes nothing here.
    SocketService.instance.debugReceiveSupportRead({'sender': 'admin'});
    await tester.pump();
    expect(tester.takeException(), isNull);
  });
}

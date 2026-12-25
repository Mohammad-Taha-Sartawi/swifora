// The owner, 2026-12-24: a group message may carry one picture and one
// button. The button opens what the home can open, and counts as «تم»; a
// message without them looks as before.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/notification_model.dart';
import 'package:swifora/services/app_link_opener.dart';
import 'package:swifora/widgets/ui/broadcast_popup.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _message({
  String image = '',
  String link = '',
  String label = '',
}) => {
  '_id': 'n1',
  'type': 'broadcast',
  'title': 'Eid offer',
  'body': 'Half price today.',
  'read': false,
  'pinned': true,
  'createdAt': '2026-12-24T09:00:00.000Z',
  'image': image,
  'link': link,
  'buttonLabel': label,
};

const _open = Key('broadcastOpenButton');
const _confirm = Key('broadcastConfirmButton');

void main() {
  test('a message from before has no picture and no button', () {
    final old = NotificationModel.fromJson({'_id': 'n1', 'type': 'broadcast'});
    expect([old.image, old.link, old.buttonLabel], ['', '', '']);
  });

  test('what each home can open', () {
    final opened = <String>[];
    final driver = AppLinkOpener(
      screens: {'support': () => opened.add('support')},
      openUrl: (url) async {
        opened.add('$url');
        return true;
      },
    );
    const store = 'store:aaaaaaaaaaaaaaaaaaaaaaaa';
    expect(driver.canOpen('app:support'), isTrue);
    expect(driver.canOpen('app:create_order'), isFalse);
    expect(driver.canOpen(store), isFalse);
    expect(driver.canOpen('http://example.com'), isFalse);
    expect(driver.canOpen('javascript:alert(1)'), isFalse);
    expect(driver.canOpen(''), isFalse);
    driver
      ..open('app:support')
      ..open('https://example.com/a')
      ..open(store)
      ..open('nonsense');
    expect(opened, ['support', 'https://example.com/a']);
  });

  group('on the customer home', () {
    late Ux03Harness harness;
    setUp(() {
      harness = Ux03Harness();
      harness.api.reset();
    });
    tearDown(() => harness.dispose());

    testWidgets('the button waits 5 seconds, counts as confirmed, and opens', (
      tester,
    ) async {
      harness.api.notifications = [
        _message(link: 'app:notifications', label: 'Show me'),
      ];
      await harness.pumpCustomerHome(tester);
      await tester.pump(const Duration(milliseconds: 200));
      OutlinedButton button() =>
          tester.widget<OutlinedButton>(find.byKey(_open));
      expect(find.text('Show me'), findsOneWidget);
      expect(button().onPressed, isNull);
      for (var i = 0; i < broadcastConfirmDelay.inSeconds; i++) {
        await tester.pump(const Duration(seconds: 1));
      }
      expect(button().onPressed, isNotNull);
      await tester.tap(find.byKey(_open));
      await tester.pumpAndSettle();
      expect(harness.api.acknowledgedNotifications, ['n1']);
      expect(find.byKey(_confirm), findsNothing);
      expect(find.text('Mark All as Read'), findsOneWidget);
    });

    testWidgets('a button this app cannot open is not shown; the text is', (
      tester,
    ) async {
      harness.api.notifications = [
        _message(link: 'app:something_new', label: 'Show me'),
      ];
      await harness.pumpCustomerHome(tester);
      await tester.pump(const Duration(milliseconds: 200));
      expect(find.text('Half price today.'), findsOneWidget);
      expect(find.byKey(_open), findsNothing);
      expect(find.byKey(_confirm), findsOneWidget);
    });
  });

  testWidgets('the picture stands over the text; without one, text alone', (
    tester,
  ) async {
    Future<void> show(String image) => tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: BroadcastContent(image: image, body: 'Half price today.'),
        ),
      ),
    );
    await show('');
    expect(find.byType(Image), findsNothing);
    await show('/uploads/ads/a.jpg');
    expect(find.byType(Image), findsOneWidget);
    expect(
      tester.getBottomLeft(find.byType(Image)).dy,
      lessThan(tester.getTopLeft(find.text('Half price today.')).dy),
    );
  });
}

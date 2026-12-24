// The customer and the driver of an order chat in the order's page: a
// button with the unread count on the order's card, text, ready-made
// suggested messages and pictures while the order is under way, and read-only after
// it closes.
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/screens/my_orders_screen.dart';
import 'package:swifora/screens/order_chat_screen.dart';
import 'package:swifora/screens/provider_active_orders_screen.dart';
import 'package:swifora/services/app_features.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/socket_service.dart';
import 'package:swifora/widgets/ui/cannot_deliver_dialog.dart';

import 'ux03_screen_harness.dart';

Map<String, dynamic> _order(String id, String status) => {
  '_id': id,
  'type': 'product',
  'status': status,
  'description': 'Bread and milk',
  'location': 'Main street',
  'phone': '0590000011',
  'createdAt': '2026-11-19T18:00:00.000Z',
  'acceptedAt': '2026-11-19T18:05:00.000Z',
  'estimatedTime': 20,
  'price': 20,
};

Map<String, dynamic> _chat({
  required String role,
  bool open = true,
  List<Map<String, dynamic>>? messages,
}) => {
  'open': open,
  'role': role,
  'status': open ? 'accepted' : 'completed',
  'messages': messages ?? <Map<String, dynamic>>[],
};

void main() {
  late Ux03Harness harness;

  setUp(() {
    harness = Ux03Harness();
    harness.api.reset();
  });
  tearDown(() => harness.dispose());

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> pump(WidgetTester tester, Widget screen) async {
    await tester.pumpWidget(
      harness.app(
        screen,
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    await settle(tester);
  }

  Future<void> tapVisible(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await settle(tester);
    await tester.tap(finder);
    await settle(tester);
  }

  testWidgets('driver: the card shows unread messages and opens the chat', (
    tester,
  ) async {
    harness.api.activeOrders = [_order('a-1', 'accepted')];
    harness.api.chatSummary = {
      'a-1': {'total': 2, 'unread': 1},
    };
    harness.api.chats['a-1'] = _chat(
      role: 'provider',
      messages: [
        {
          '_id': 'm-1',
          'sender': 'customer',
          'text': 'Please bring brown bread',
          'createdAt': '2026-11-19T18:10:00.000Z',
        },
      ],
    );
    await pump(tester, const ProviderActiveOrdersScreen(token: 'test-token'));

    final button = find.byKey(const Key('orderChat:a-1'));
    expect(button, findsOneWidget);
    expect(
      find.descendant(of: button, matching: find.text('1')),
      findsOneWidget,
      reason: 'one unread message',
    );
    await tapVisible(tester, button);

    expect(find.text('Chat with the customer'), findsOneWidget);
    expect(find.text('Please bring brown bread'), findsOneWidget);

    // Free text.
    await tester.enterText(find.byKey(const Key('chatInput')), 'Sure');
    await tester.tap(find.byKey(const Key('chatSend')));
    await settle(tester);
    expect(harness.api.chatSent.map((m) => m['text']), ['Sure']);
    expect(find.text('Sure'), findsOneWidget);

    // A suggestion only fills the box: it is not sent, and can be changed.
    await tester.tap(find.byKey(const Key('quickReply:qr_item_unavailable')));
    await settle(tester);
    expect(harness.api.chatSent, hasLength(1), reason: 'nothing sent yet');
    final input = find.byKey(const Key('chatInput'));
    expect(
      tester.widget<TextField>(input).controller!.text,
      'The item is not available. Do you want a substitute?',
    );
    await tester.enterText(
      input,
      'No brown bread today. Is white bread OK, same price?',
    );
    await tester.tap(find.byKey(const Key('chatSend')));
    await settle(tester);
    expect(harness.api.chatSent.map((m) => m['text']), [
      'Sure',
      'No brown bread today. Is white bread OK, same price?',
    ]);
  });

  // Review finding 16 (2026-12-04): a message that failed to send vanished
  // at the next refresh, and could not be sent again.
  testWidgets('a message that failed stays, and a tap sends it again', (
    tester,
  ) async {
    harness.api.chats['a-1'] = _chat(role: 'provider');
    await pump(
      tester,
      const OrderChatScreen(token: 'test-token', orderId: 'a-1'),
    );

    harness.api.chatSendFails = true;
    await tester.enterText(find.byKey(const Key('chatInput')), 'On my way');
    await tester.tap(find.byKey(const Key('chatSend')));
    await settle(tester);
    expect(harness.api.chatSent, isEmpty);
    expect(find.text('On my way'), findsOneWidget);
    expect(find.text('Not sent — tap to try again'), findsOneWidget);

    // A message from the customer refreshes the chat: the failed one stays.
    final incoming = {
      '_id': 'in-1',
      'sender': 'customer',
      'text': 'Thanks',
      'createdAt': '2026-11-19T18:31:00.000Z',
    };
    (harness.api.chats['a-1']!['messages'] as List).add(incoming);
    SocketService.instance.debugReceiveOrderChatMessage({
      'orderId': 'a-1',
      'message': incoming,
    });
    await settle(tester);
    expect(find.text('Thanks'), findsOneWidget);
    expect(find.text('On my way'), findsOneWidget);
    expect(find.text('Not sent — tap to try again'), findsOneWidget);

    // The team took it out: the open chat changes at once, in its place.
    SocketService.instance.debugReceiveOrderChatMessage({
      'orderId': 'a-1',
      'message': {...incoming, 'text': 'Removed by the team', 'removed': true},
    });
    await settle(tester);
    expect(find.text('Thanks'), findsNothing);
    expect(find.text('Removed by the team'), findsOneWidget);

    harness.api.chatSendFails = false;
    await tapVisible(tester, find.text('Not sent — tap to try again'));
    expect(harness.api.chatSent.map((m) => m['text']), ['On my way']);
    expect(find.text('On my way'), findsOneWidget);
    expect(find.text('Not sent — tap to try again'), findsNothing);
  });

  testWidgets('a picture from the gallery is sent and shown', (tester) async {
    harness.api.chats['a-1'] = _chat(role: 'provider');
    await pump(
      tester,
      OrderChatScreen(
        token: 'test-token',
        orderId: 'a-1',
        pickImage: (source) async {
          expect(source.name, 'gallery');
          return (
            bytes: Uint8List.fromList(List<int>.filled(32, 7)),
            name: 'shelf.jpg',
          );
        },
      ),
    );
    expect(find.text('No messages yet'), findsOneWidget);

    await tester.tap(find.byKey(const Key('chatAttach')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('chatPickGallery')));
    await settle(tester);

    expect(harness.api.chatSent.single['image'], isTrue);
    expect(find.byKey(const Key('chatImage:img-1')), findsOneWidget);
  });

  testWidgets('a closed order: the chat can be read, not written', (
    tester,
  ) async {
    harness.api.chats['c-1'] = _chat(
      role: 'customer',
      open: false,
      messages: [
        {
          '_id': 'm-1',
          'sender': 'provider',
          'text': 'I am at the door',
          'createdAt': '2026-11-19T18:10:00.000Z',
        },
      ],
    );
    await pump(
      tester,
      const OrderChatScreen(token: 'test-token', orderId: 'c-1'),
    );

    expect(find.text('Chat with the driver'), findsOneWidget);
    expect(find.text('I am at the door'), findsOneWidget);
    expect(
      find.text('The order is closed: you can only read this chat.'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('chatInput')), findsNothing);
    expect(find.byKey(const Key('chatAttach')), findsNothing);
  });

  testWidgets('customer: the button on orders under way, and on closed '
      'orders only with a chat', (tester) async {
    harness.api.customerOrders = [
      _order('a-1', 'accepted'),
      _order('done-chat', 'completed'),
      _order('done-quiet', 'completed'),
      _order('p-1', 'pending'),
    ];
    harness.api.chatSummary = {
      'done-chat': {'total': 3, 'unread': 0},
    };
    await pump(tester, const MyOrdersScreen(token: 'test-token'));

    expect(find.byKey(const Key('orderChat:a-1')), findsOneWidget);
    await tester.scrollUntilVisible(
      find.byKey(const Key('orderChat:done-chat')),
      200,
    );
    expect(find.byKey(const Key('orderChat:done-chat')), findsOneWidget);
    expect(find.byKey(const Key('orderChat:done-quiet')), findsNothing);
    expect(find.byKey(const Key('orderChat:p-1')), findsNothing);
  });

  testWidgets('a chat push opens that order\'s chat', (tester) async {
    final page = NotificationRouter.pageFor(
      type: 'order_chat',
      orderId: 'a-1',
      token: 'test-token',
    );
    expect(page, isA<OrderChatScreen>());
    expect((page! as OrderChatScreen).orderId, 'a-1');
  });

  testWidgets('"I can\'t deliver" suggests the chat first', (tester) async {
    await pump(
      tester,
      Builder(
        builder: (context) => TextButton(
          onPressed: () => showCannotDeliverDialog(context, started: false),
          child: const Text('open'),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    expect(find.byKey(const Key('cannotDeliverChatHint')), findsNothing);

    await tester.tap(find.byKey(const Key('returnReason:item_unavailable')));
    await settle(tester);
    expect(find.byKey(const Key('cannotDeliverChatHint')), findsOneWidget);

    await tester.tap(find.byKey(const Key('returnReason:vehicle_breakdown')));
    await settle(tester);
    expect(find.byKey(const Key('cannotDeliverChatHint')), findsNothing);
    // Before the pick-up the customer cannot have refused it yet.
    expect(
      find.byKey(const Key('returnReason:customer_refused')),
      findsNothing,
    );
  });

  testWidgets('after the pick-up the driver can say the customer refused it', (
    tester,
  ) async {
    CannotDeliverAnswer? chosen;
    await pump(
      tester,
      Builder(
        builder: (context) => TextButton(
          onPressed: () async =>
              chosen = await showCannotDeliverDialog(context, started: true),
          child: const Text('open'),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    await tester.tap(find.byKey(const Key('returnReason:customer_refused')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('confirmCannotDeliver')));
    await settle(tester);
    expect(chosen?.reason, 'customer_refused');
  });

  testWidgets('«سبب آخر» asks the driver to write it before sending', (
    tester,
  ) async {
    CannotDeliverAnswer? chosen;
    await pump(
      tester,
      Builder(
        builder: (context) => TextButton(
          onPressed: () async =>
              chosen = await showCannotDeliverDialog(context, started: true),
          child: const Text('open'),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    expect(find.byKey(const Key('returnReasonNote')), findsNothing);
    await tester.ensureVisible(find.byKey(const Key('returnReason:other')));
    await settle(tester);
    await tester.tap(find.byKey(const Key('returnReason:other')));
    await settle(tester);
    expect(find.byKey(const Key('returnReasonNote')), findsOneWidget);

    // Not sent while empty.
    await tester.ensureVisible(find.byKey(const Key('returnReasonNote')));
    await settle(tester);
    final send = find.byKey(const Key('confirmCannotDeliver'));
    expect(tester.widget<ElevatedButton>(send).onPressed, isNull);

    await tester.enterText(
      find.byKey(const Key('returnReasonNote')),
      '  الطريق مسكّر  ',
    );
    await settle(tester);
    await tester.tap(send);
    await settle(tester);
    expect(chosen?.reason, 'other');
    expect(chosen?.note, 'الطريق مسكّر');
  });

  testWidgets('the owner turned the chat off: it is read, his words are where '
      'the box was, and it comes back; pictures alone off: only their button', (
    tester,
  ) async {
    addTearDown(() => AppFeatures.instance.off.value = const {});
    harness.api.activeOrders = [_order('a-1', 'accepted')];
    harness.api.chats['a-1'] = _chat(
      role: 'provider',
      messages: [
        {
          '_id': 'm-1',
          'sender': 'customer',
          'text': 'Please bring brown bread',
          'createdAt': '2026-11-19T18:10:00.000Z',
        },
      ],
    );
    await pump(tester, const ProviderActiveOrdersScreen(token: 'test-token'));
    await tapVisible(tester, find.byKey(const Key('orderChat:a-1')));
    expect(find.byKey(const Key('chatInput')), findsOneWidget);

    AppFeatures.instance.off.value = {AppFeature.chat: 'المحادثة واقفة اليوم'};
    await settle(tester);
    expect(find.byKey(const Key('chatInput')), findsNothing);
    expect(find.text('المحادثة واقفة اليوم'), findsOneWidget);
    expect(find.text('Please bring brown bread'), findsOneWidget);

    AppFeatures.instance.off.value = {AppFeature.pictures: 'بدون صور'};
    await settle(tester);
    expect(find.byKey(const Key('chatInput')), findsOneWidget);
    expect(find.byKey(const Key('chatAttach')), findsNothing);
  });
}

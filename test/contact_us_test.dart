// «تواصل معنا» (the owner, 2026-12-24): what the owner filled in is shown in
// its order and opened by a tap; without a server, what the app comes with
// or the last answer; from the account menu and before signing in.
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/contact_us_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/contact_links_service.dart';
import 'package:swifora/services/legal_defaults.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/brand/swifora_home_chrome.dart';

/// Answers /contact-links; without [answer] there is no such page (an older
/// server).
class _Server implements HttpClientAdapter {
  Object? answer;
  int asked = 0;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    asked += 1;
    expect(options.path, '/contact-links');
    return ResponseBody.fromString(
      jsonEncode(answer ?? {'error': 'Not found'}),
      answer == null ? 404 : 200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

const _filled = {
  'website': 'https://example.test/',
  'whatsapp': '+970590000001',
  'phone': '+970590000002',
  'facebook': 'https://www.facebook.com/example',
  'instagram': '',
  'tiktok': 'http://www.tiktok.com/@example',
  'threads': 'https://www.threads.com/@example',
  'whatsappChannel': 'https://whatsapp.com/channel/EXAMPLE',
  'email': 'help@example.test',
  'later': 'https://example.test/x',
};

Widget _app(
  Widget home, {
  Locale locale = const Locale('ar'),
  ThemeData? theme,
}) => BlocProvider(
  create: (_) => AppBloc(),
  child: MaterialApp(
    theme: theme ?? AppTheme.light,
    locale: locale,
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: home,
  ),
);

List<String> _shownWays(WidgetTester tester) => [
  for (final tile in tester.widgetList<ListTile>(find.byType(ListTile)))
    (tile.key! as ValueKey<String>).value.replaceFirst('contact_', ''),
];

void main() {
  late _Server server;

  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    server = _Server();
    MobileApiClient.testAdapter = server;
  });
  tearDown(() => MobileApiClient.testAdapter = null);

  test('the app comes with the phone and the email of its terms only', () {
    final values = ContactLinks.standard.values;
    expect(values.keys, [
      ContactWay.whatsapp,
      ContactWay.phone,
      ContactWay.email,
    ]);
    for (final value in values.values) {
      expect(LegalDefaults.terms, contains(value));
    }
  });

  test('only an address its way can open is taken from the server', () {
    expect(ContactLinks.tryParse('x'), isNull);
    expect(ContactLinks.tryParse({'error': 'x'}), isNull);
    final links = ContactLinks.tryParse({
      'whatsapp': '12',
      'phone': 5,
      'facebook': 'javascript:alert(1)',
      'email': ' help@example.test ',
    })!;
    expect(links.values, {ContactWay.email: 'help@example.test'});
    expect(
      ContactWay.whatsapp.uri('+970 59-000 0001').toString(),
      'https://wa.me/970590000001',
    );
  });

  testWidgets('the filled ones, in their order, and each opens its own', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(375, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    server.answer = _filled;
    final opened = <String>[];
    await tester.pumpWidget(
      _app(
        ContactUsScreen(
          open: (uri) async {
            opened.add('$uri');
            return true;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    // Instagram is empty, and TikTok's link is not a safe one.
    const shown = [
      'whatsapp',
      'phone',
      'facebook',
      'threads',
      'whatsappChannel',
      'email',
      'website',
    ];
    expect(_shownWays(tester), shown);
    expect(find.text('قناة الواتساب'), findsOneWidget);
    expect(find.text('facebook.com/example'), findsOneWidget);
    for (final way in shown) {
      await tester.tap(find.byKey(Key('contact_$way')));
      await tester.pump();
    }
    expect(opened, [
      'https://wa.me/970590000001',
      'tel:+970590000002',
      'https://www.facebook.com/example',
      'https://www.threads.com/@example',
      'https://whatsapp.com/channel/EXAMPLE',
      'mailto:help@example.test',
      'https://example.test/',
    ]);
  });

  testWidgets('an older server or no internet: what the app comes with, then '
      'the last answer', (tester) async {
    await tester.pumpWidget(_app(const ContactUsScreen()));
    await tester.pumpAndSettle();
    expect(server.asked, 1);
    expect(_shownWays(tester), ['whatsapp', 'phone', 'email']);

    server.answer = {'whatsapp': '', 'phone': '+970590000002'};
    await tester.pumpWidget(_app(ContactUsScreen(key: UniqueKey())));
    await tester.pumpAndSettle();
    expect(_shownWays(tester), ['phone'], reason: 'emptied ones are gone');

    server.answer = null;
    await tester.pumpWidget(_app(ContactUsScreen(key: UniqueKey())));
    await tester.pumpAndSettle();
    expect(_shownWays(tester), ['phone'], reason: 'the last answer is kept');

    server.answer = {'whatsapp': ''};
    await tester.pumpWidget(_app(ContactUsScreen(key: UniqueKey())));
    await tester.pumpAndSettle();
    expect(_shownWays(tester), isEmpty);
    expect(find.textContaining('راسلنا من محادثة الدعم'), findsOneWidget);
  });

  testWidgets('nothing can open it: it is copied, and said (English, night)', (
    tester,
  ) async {
    final copied = <Object?>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') copied.add(call.arguments);
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    server.answer = _filled;
    await tester.pumpWidget(
      _app(
        ContactUsScreen(open: (_) async => throw PlatformException(code: 'x')),
        locale: const Locale('en'),
        theme: AppTheme.dark,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Contact us'), findsOneWidget);
    await tester.tap(find.byKey(const Key('contact_phone')));
    await tester.pumpAndSettle();
    expect(copied, [
      {'text': '+970590000002'},
    ]);
    expect(find.textContaining('we copied it for you'), findsOneWidget);
  });

  testWidgets('the account menu of every role opens it', (tester) async {
    await tester.pumpWidget(
      _app(
        Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => showSwiforaAccountSheet(
                context,
                fullName: 'زبون',
                onProfile: () {},
                onLogout: () async {},
              ),
              child: const Text('menu'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('accountContactUs')));
    await tester.pumpAndSettle();
    expect(find.byType(ContactUsScreen), findsOneWidget);
  });
}

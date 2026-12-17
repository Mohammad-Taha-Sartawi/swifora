// «اطلب تغيير بيانات المتجر» (the owner, 2026-12-17): a store cannot change
// its name, section, place or number itself. In «حسابي» it writes what it
// wants changed and sends it to the team; while it waits it sees «طلبك عند
// الفريق» (and cannot send another), then the team's answer: done, or not
// accepted with the reason, and the button again.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/store_account_screen.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

Widget _app(Widget home, {Locale locale = const Locale('ar')}) => MaterialApp(
  theme: AppTheme.light,
  locale: locale,
  supportedLocales: const [Locale('ar'), Locale('en')],
  localizationsDelegates: const [
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  home: home,
);

const _profile = StoreProfile(
  id: 's1',
  name: 'مطعم الزيتون',
  sectionName: 'مطاعم',
  description: '',
  phone: '0599123456',
  governorate: 'Ramallah',
  area: 'Al-Bireh',
  lat: 31.9,
  lng: 35.2,
  ownerName: 'محمد أحمد',
);

StoreChangeRequest _request(
  String status, {
  String message = 'غيّروا الاسم إلى مطعم الزيتون الأخضر',
  String reason = '',
}) => StoreChangeRequest(
  id: 'r1',
  message: message,
  status: status,
  rejectReason: reason,
  createdAt: DateTime.utc(2026, 12, 17, 10),
);

Future<void> _pump(
  WidgetTester tester, {
  StoreChangeRequest? latest,
  Future<StoreChangeRequest> Function(String message)? ask,
  Locale locale = const Locale('ar'),
}) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    _app(
      StoreAccountScreen(
        user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
        token: 't',
        store: _profile,
        loadChangeRequest: () async => latest,
        askForChange: ask ?? (message) async => _request('pending'),
      ),
      locale: locale,
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, String key) async {
  final finder = find.byKey(Key(key));
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('no request yet: the button replaces the old support note', (
    tester,
  ) async {
    await _pump(tester);
    expect(find.text('تغيير بيانات المتجر'), findsOneWidget);
    expect(find.text('اطلب تغيير بيانات المتجر'), findsOneWidget);
    expect(find.byKey(const Key('storeChangeAnswer')), findsNothing);
    expect(find.byKey(const Key('storeChangePending')), findsNothing);
    expect(find.textContaining('تواصل مع الدعم'), findsNothing);
  });

  testWidgets('the store writes what it wants and sends it; then it waits', (
    tester,
  ) async {
    final sent = <String>[];
    await _pump(
      tester,
      ask: (message) async {
        sent.add(message);
        return _request('pending', message: message);
      },
    );
    await _tap(tester, 'storeChangeAsk');
    expect(find.byKey(const Key('storeChangeSheet')), findsOneWidget);

    // Too short: refused in the sheet, nothing sent.
    await tester.enterText(find.byKey(const Key('storeChangeField')), 'غير');
    await tester.tap(find.byKey(const Key('storeChangeSend')));
    await tester.pumpAndSettle();
    expect(find.text('اكتب 5 أحرف على الأقل.'), findsOneWidget);
    expect(sent, isEmpty);

    await tester.enterText(
      find.byKey(const Key('storeChangeField')),
      '  انتقلنا لشارع   الإرسال، غيّروا العنوان  ',
    );
    await tester.tap(find.byKey(const Key('storeChangeSend')));
    await tester.pumpAndSettle();
    // Spaces tidied, sent once.
    expect(sent, ['انتقلنا لشارع الإرسال، غيّروا العنوان']);
    expect(find.byKey(const Key('storeChangeSheet')), findsNothing);
    expect(find.text('وصل طلبك للفريق، ونردّ عليك بإشعار.'), findsOneWidget);

    // «طلبك عند الفريق» with its words, and no button to send another.
    expect(find.byKey(const Key('storeChangePending')), findsOneWidget);
    expect(find.text('طلبك عند الفريق'), findsOneWidget);
    expect(find.text('انتقلنا لشارع الإرسال، غيّروا العنوان'), findsOneWidget);
    expect(find.byKey(const Key('storeChangeAsk')), findsNothing);
  });

  testWidgets('a waiting request shows as soon as the screen opens', (
    tester,
  ) async {
    await _pump(tester, latest: _request('pending'));
    expect(find.text('طلبك عند الفريق'), findsOneWidget);
    expect(find.text('غيّروا الاسم إلى مطعم الزيتون الأخضر'), findsOneWidget);
    expect(find.textContaining('أُرسل'), findsOneWidget);
    expect(find.byKey(const Key('storeChangeAsk')), findsNothing);
  });

  testWidgets('not accepted: the reason, and the button to ask again', (
    tester,
  ) async {
    await _pump(
      tester,
      latest: _request('rejected', reason: 'الاسم مستخدم لمتجر آخر'),
    );
    expect(
      find.text('لم يُقبل طلبك الأخير: الاسم مستخدم لمتجر آخر'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('storeChangeAsk')), findsOneWidget);
  });

  testWidgets('done: the store is told, and may ask again', (tester) async {
    await _pump(tester, latest: _request('done'));
    expect(find.text('تم تعديل بياناتك حسب طلبك الأخير.'), findsOneWidget);
    expect(find.byKey(const Key('storeChangeAsk')), findsOneWidget);
  });

  testWidgets('a refused send shows why and keeps the button', (tester) async {
    await _pump(
      tester,
      ask: (_) async => throw const StoreRequestException(
        'عندك طلب عند الفريق. استنى الرد عليه قبل ما تبعث طلب جديد.',
        code: 'REQUEST_PENDING',
      ),
    );
    await _tap(tester, 'storeChangeAsk');
    await tester.enterText(
      find.byKey(const Key('storeChangeField')),
      'غيّروا رقم الهاتف',
    );
    await tester.tap(find.byKey(const Key('storeChangeSend')));
    await tester.pumpAndSettle();
    expect(find.textContaining('عندك طلب عند الفريق'), findsOneWidget);
    expect(find.byKey(const Key('storeChangeAsk')), findsOneWidget);
  });

  testWidgets('one tap sends once while it is on its way', (tester) async {
    final reply = Completer<StoreChangeRequest>();
    var calls = 0;
    await _pump(
      tester,
      ask: (_) {
        calls += 1;
        return reply.future;
      },
    );
    await _tap(tester, 'storeChangeAsk');
    await tester.enterText(
      find.byKey(const Key('storeChangeField')),
      'غيّروا القسم إلى حلويات',
    );
    await tester.tap(find.byKey(const Key('storeChangeSend')));
    await tester.pump();
    // The button waits while it is sent.
    final button = tester.widget<ButtonStyleButton>(
      find.byKey(const Key('storeChangeAsk')),
    );
    expect(button.enabled, isFalse);
    reply.complete(_request('pending', message: 'غيّروا القسم إلى حلويات'));
    await tester.pumpAndSettle();
    expect(calls, 1);
    expect(find.text('طلبك عند الفريق'), findsOneWidget);
  });

  testWidgets('English reads it too', (tester) async {
    await _pump(
      tester,
      latest: _request('rejected', reason: 'Name taken'),
      locale: const Locale('en'),
    );
    expect(find.text('Change store details'), findsOneWidget);
    expect(
      find.text('Your last request was not accepted: Name taken'),
      findsOneWidget,
    );
    expect(find.text('Request a change'), findsOneWidget);
  });
}

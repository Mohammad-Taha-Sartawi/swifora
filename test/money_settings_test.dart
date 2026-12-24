// The owner's money settings in the app (2026-12-24): the lowest delivery
// price and the quick price buttons, and how to pay the platform (WhatsApp,
// bank account, wallet). Without a server the app works as before them.
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/offer/offer_bloc.dart';
import 'package:swifora/screens/commission_payment_screen.dart';
import 'package:swifora/screens/store_billing_screen.dart';
import 'package:swifora/screens/submit_offer_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/money_settings_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/price_change.dart';

/// Answers by path; a path without an answer is a server that has none (404).
class _Server implements HttpClientAdapter {
  final Map<String, Object> answers;
  final List<RequestOptions> asked = [];

  _Server(this.answers);

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    asked.add(options);
    final answer = answers[options.path];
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

const _contact = PaymentContact(
  whatsapp: '+970590000001',
  bankName: 'بنك التجربة',
  bankHolder: 'شركة التجربة',
  bankAccount: 'PS00TEST0000001',
  walletName: 'محفظة التجربة',
  walletNumber: '0590000002',
);

class _StoreAccount extends StoreService {
  @override
  Future<StoreBilling> billing(String token) async => const StoreBilling(
    plan: 'subscription',
    subscriptionAmount: 100,
    enabled: true,
    stage: StoreBillingStage.grace,
    owed: 100,
  );
}

void main() {
  late List<String> copied;

  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  setUp(() {
    copied = [];
    TestWidgetsFlutterBinding.ensureInitialized();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
          if (call.method == 'Clipboard.setData') {
            copied.add((call.arguments as Map)['text'] as String);
          }
          return null;
        });
  });
  tearDown(() {
    MobileApiClient.testAdapter = null;
    MoneySettingsService.pricing.value = OfferPricing.standard;
  });

  void tall(WidgetTester tester) {
    // 375 wide: the narrow phone.
    tester.view.physicalSize = const Size(750, 5000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
  }

  group('prices', () {
    test('read from the server; anything else keeps what is known', () async {
      final server = _Server({
        '/money-settings/offer-pricing': {
          'minPrice': 12,
          'quickPrices': [12, 15, 25],
        },
      });
      MobileApiClient.testAdapter = server;
      expect(MoneySettingsService.pricing.value.minPrice, 9);
      expect(MoneySettingsService.pricing.value.quickPrices, [9, 12, 15, 20]);
      await MoneySettingsService().refreshPricing('driver');
      expect(MoneySettingsService.pricing.value.minPrice, 12);
      expect(MoneySettingsService.pricing.value.quickPrices, [12, 15, 25]);
      expect(server.asked.single.headers['Authorization'], 'Bearer driver');

      // An older server, then a strange answer.
      MobileApiClient.testAdapter = _Server({});
      await MoneySettingsService().refreshPricing('driver');
      MobileApiClient.testAdapter = _Server({
        '/money-settings/offer-pricing': {'minPrice': 'x'},
      });
      await MoneySettingsService().refreshPricing('driver');
      expect(MoneySettingsService.pricing.value.minPrice, 12);
      // Without a session nothing is asked.
      await MoneySettingsService().refreshPricing('');
    });

    test('a quick price under the lowest one is never offered', () {
      final read = OfferPricing.tryParse({
        'minPrice': 12,
        'quickPrices': [9, 12, 15, 'x'],
      });
      expect(read!.quickPrices, [12, 15]);
    });

    for (final arabic in [true, false]) {
      testWidgets('the offer form follows them (${arabic ? 'ar' : 'en'})', (
        tester,
      ) async {
        tall(tester);
        MobileApiClient.testAdapter = _Server({
          '/money-settings/offer-pricing': {
            'minPrice': 12,
            'quickPrices': [12, 18],
          },
        });
        await tester.pumpWidget(
          _app(
            BlocProvider(
              create: (_) => OfferBloc(),
              child: const SubmitOfferScreen(token: 't', orderId: 'o1'),
            ),
            locale: Locale(arabic ? 'ar' : 'en'),
            theme: arabic ? AppTheme.light : AppTheme.dark,
          ),
        );
        expect(find.widgetWithText(ChoiceChip, '9.00 ₪'), findsOneWidget);
        for (var i = 0; i < 10; i++) {
          await tester.pump(const Duration(milliseconds: 20));
        }
        expect(find.widgetWithText(ChoiceChip, '9.00 ₪'), findsNothing);
        expect(find.widgetWithText(ChoiceChip, '18.00 ₪'), findsOneWidget);
        expect(
          find.text(
            arabic
                ? 'أقل سعر مسموح: 12.00 ₪'
                : 'Lowest allowed price: 12.00 ₪',
          ),
          findsOneWidget,
        );
        await tester.enterText(find.byType(TextFormField).first, '11');
        tester.state<FormState>(find.byType(Form)).validate();
        await tester.pump();
        expect(
          find.text(
            arabic
                ? 'أقل سعر مسموح هو 12.00 ₪'
                : 'The lowest allowed price is 12.00 ₪',
          ),
          findsOneWidget,
        );
      });
    }

    testWidgets('a price change names the lowest price', (tester) async {
      await tester.pumpWidget(
        _app(
          Builder(
            builder: (context) => TextButton(
              onPressed: () => showPriceChangeDialog(
                context,
                current: 20,
                min: 12,
                max: 100000,
                invalidKey: 'driver_price_change_invalid',
                infoKey: 'driver_offer_price_info',
                sendKey: 'store_price_change_send',
              ),
              child: const Text('open'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField).first, '11');
      await tester.tap(find.text('حفظ السعر'));
      await tester.pump();
      expect(
        find.text('اكتب سعراً بين 12.00 و 100000.00 ₪.'),
        findsOneWidget,
      );
    });
  });

  group('how to pay', () {
    test('read from the server; none when it does not answer', () async {
      MobileApiClient.testAdapter = _Server({
        '/money-settings/payment-contact': {
          'whatsapp': '+970590000001',
          'bank': {'name': 'ب', 'holder': 'ح', 'account': '123456'},
          'wallet': {'name': '', 'number': ''},
        },
      });
      final contact = await MoneySettingsService().paymentContact('t');
      expect(contact!.whatsapp, '+970590000001');
      expect([contact.hasBank, contact.hasWallet], [true, false]);
      MobileApiClient.testAdapter = _Server({});
      expect(await MoneySettingsService().paymentContact('t'), isNull);
    });

    testWidgets('driver: the owner\'s number, bank and wallet, with copy', (
      tester,
    ) async {
      tall(tester);
      await tester.pumpWidget(
        _app(
          CommissionPaymentScreen(
            dueAmount: 20,
            loadContact: () async => _contact,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text(CommissionPaymentScreen.salesWhatsApp), findsNothing);
      expect(find.text('بنك التجربة'), findsOneWidget);
      expect(find.text('صاحب الحساب: شركة التجربة'), findsOneWidget);
      await tester.tap(find.text('نسخ رقم واتساب'));
      final copyButtons = find.byTooltip('نسخ الرقم');
      expect(copyButtons, findsNWidgets(2));
      await tester.tap(copyButtons.first);
      await tester.tap(copyButtons.last);
      await tester.pump();
      expect(copied, ['+970590000001', 'PS00TEST0000001', '0590000002']);
      expect(tester.takeException(), isNull);
      await tester.pumpAndSettle(const Duration(seconds: 5));
    });

    testWidgets('driver: nothing set or no server: the app\'s own number', (
      tester,
    ) async {
      tall(tester);
      for (final contact in [null, const PaymentContact()]) {
        await tester.pumpWidget(
          _app(
            CommissionPaymentScreen(
              key: UniqueKey(),
              dueAmount: 20,
              loadContact: () async => contact,
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(
          find.text(CommissionPaymentScreen.salesWhatsApp),
          findsOneWidget,
        );
        expect(find.byKey(const Key('paymentBank')), findsNothing);
        expect(find.byKey(const Key('paymentWallet')), findsNothing);
      }
    });

    testWidgets('store: the same, in English and at night', (tester) async {
      tall(tester);
      await tester.pumpWidget(
        _app(
          StoreBillingScreen(
            token: 't',
            service: _StoreAccount(),
            loadContact: () async => _contact,
          ),
          locale: const Locale('en'),
          theme: AppTheme.dark,
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(find.text('+970590000001'), findsOneWidget);
      expect(find.text('Account holder: شركة التجربة'), findsOneWidget);
      expect(find.text('0590000002'), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeBillingCopyWhatsApp')));
      await tester.pump();
      expect(copied, ['+970590000001']);
      expect(tester.takeException(), isNull);
      await tester.pumpAndSettle(const Duration(seconds: 5));
    });
  });
}

// The store has what customers and drivers have (the owner, 2026-12-08):
// notifications, support and reports at the top of its home, the bottom
// bar, and "إبلاغ" about an order's customer or driver, the ID filled in.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/bloc/notification/notification_bloc.dart';
import 'package:swifora/models/user_model.dart';
import 'package:swifora/screens/report_screen.dart';
import 'package:swifora/screens/store_home_screen.dart';
import 'package:swifora/screens/store_orders_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/report_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/support_chat_service.dart';
import 'package:swifora/services/theme_service.dart';

class _Stores extends StoreService {
  @override
  Future<StoreProfile> me(String token) async => const StoreProfile(
    id: 's1',
    name: 'مطعم الزيتون',
    sectionName: 'مطاعم',
    description: '',
    phone: '0599123456',
    governorate: 'Ramallah',
    area: 'Al-Bireh',
    lat: 31.9,
    lng: 35.2,
    ownerName: 'محمد',
    open: true,
  );
}

class _Orders extends StoreOrderService {
  _Orders([this.orders = const []]);

  final List<StoreOrderItem> orders;

  @override
  Future<StoreOrderList> storeOrders(String token, StoreOrderTab tab) async =>
      StoreOrderList(
        orders: tab == StoreOrderTab.newOrders ? orders : const [],
        pending: orders.length,
      );
}

class _Support extends ChatService {
  _Support() : super('t');

  @override
  Future<int> getUnreadCount() async => 2;
}

class _Reports extends ReportService {
  final List<Map<String, String>> sent = [];

  @override
  Future<List<Map<String, dynamic>>> getMyReports(String token) async => [];

  @override
  Future<Map<String, dynamic>> submitReport({
    required String token,
    required String reportedPublicId,
    required String reportType,
    required String content,
    Map<String, String> about = const {},
  }) async {
    sent.add({'id': reportedPublicId, 'type': reportType, 'content': content});
    return {'success': true};
  }
}

Widget _app(Widget home) => MultiBlocProvider(
  providers: [
    BlocProvider(create: (_) => AppBloc()),
    BlocProvider(create: (_) => NotificationBloc()),
  ],
  child: MaterialApp(
    theme: AppTheme.light,
    locale: const Locale('ar'),
    supportedLocales: const [Locale('ar'), Locale('en')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: home,
  ),
);

Widget _home({ReportService? reports}) => _app(
  StoreHomeScreen(
    live: false,
    user: UserModel.fromJson({'id': 'u1', 'role': 'store'}),
    token: 't',
    service: _Stores(),
    orderService: _Orders(),
    supportService: _Support(),
    reportService: reports,
  ),
);

void _tall(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 2200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

const _withBoth = StoreOrderItem(
  id: 'o1',
  status: StoreOrderStatus.pending,
  description: 'شاورما عدد 2',
  location: 'البيرة',
  customerName: 'أحمد',
  customerPublicId: '80001',
  driverName: 'خالد',
  driverPublicId: '90001',
);

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  testWidgets('the home has the bar, notifications, support and reports', (
    tester,
  ) async {
    _tall(tester);
    await tester.pumpWidget(_home());
    await tester.pumpAndSettle();
    for (final label in ['الرئيسية', 'الطلبات', 'الإشعارات', 'حسابي']) {
      expect(
        find.descendant(
          of: find.byType(NavigationBar),
          matching: find.text(label),
        ),
        findsOne,
      );
    }
    expect(find.byKey(const Key('storeSupportButton')), findsOne);
    expect(find.byKey(const Key('storeReportButton')), findsOne);
    // Two replies from support not read yet.
    expect(
      find.descendant(
        of: find.byKey(const Key('storeSupportButton')),
        matching: find.text('2'),
      ),
      findsOne,
    );
  });

  testWidgets('"حسابي" offers to delete the store\'s account', (tester) async {
    _tall(tester);
    await tester.pumpWidget(_home());
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(
        of: find.byType(NavigationBar),
        matching: find.text('حسابي'),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('accountDeleteAccount')), findsOne);
  });

  testWidgets('"الطلبات" in the bar opens the store\'s orders', (tester) async {
    _tall(tester);
    await tester.pumpWidget(_home());
    await tester.pumpAndSettle();
    await tester.tap(find.text('الطلبات'));
    await tester.pumpAndSettle();
    expect(find.byType(StoreOrdersScreen), findsOne);
  });

  testWidgets('reporting from the home: a customer or a driver', (
    tester,
  ) async {
    _tall(tester);
    final reports = _Reports();
    await tester.pumpWidget(_home(reports: reports));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeReportButton')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeReportCustomer')), findsOne);
    await tester.tap(find.byKey(const Key('storeReportDriver')));
    await tester.pumpAndSettle();
    final screen = tester.widget<ReportScreen>(find.byType(ReportScreen));
    expect(screen.reportType, 'driver');
    expect(screen.initialPublicId, '');
  });

  testWidgets('"إبلاغ" on an order: the driver\'s ID is filled in and sent', (
    tester,
  ) async {
    _tall(tester);
    final reports = _Reports();
    await tester.pumpWidget(
      _app(
        StoreOrdersScreen(
          token: 't',
          service: _Orders([_withBoth]),
          reportService: reports,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('storeOrderMore-o1')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrderReportCustomer-o1')), findsOne);
    await tester.tap(find.byKey(const Key('storeOrderReportDriver-o1')));
    await tester.pumpAndSettle();
    final screen = tester.widget<ReportScreen>(find.byType(ReportScreen));
    expect(screen.reportType, 'driver');
    expect(find.text('90001'), findsOne);

    await tester.enterText(
      find.byType(TextFormField).last,
      'تأخر كثيراً عن استلام الطلبية',
    );
    await tester.ensureVisible(find.byType(ElevatedButton).first);
    await tester.tap(find.byType(ElevatedButton).first);
    await tester.pumpAndSettle();
    expect(reports.sent, [
      {
        'id': '90001',
        'type': 'driver',
        'content': 'تأخر كثيراً عن استلام الطلبية',
      },
    ]);
  });

  testWidgets('an order without IDs has no report menu', (tester) async {
    await tester.pumpWidget(
      _app(
        StoreOrdersScreen(
          token: 't',
          service: _Orders([
            const StoreOrderItem(
              id: 'o2',
              status: StoreOrderStatus.pending,
              description: 'خبز',
              location: 'البيرة',
            ),
          ]),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrder-o2')), findsOne);
    expect(find.byKey(const Key('storeOrderMore-o2')), findsNothing);
  });
}

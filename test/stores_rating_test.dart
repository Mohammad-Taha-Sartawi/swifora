// Rating a store (docs/stores/requirements.md, item 7): the customer rates
// it 1-5 stars with an optional comment once the order is ready; customers
// see the stars under its name; the store sees its ratings.
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/screens/store_order_screen.dart';
import 'package:swifora/screens/store_ratings_screen.dart';
import 'package:swifora/services/app_features.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/notification_router.dart';
import 'package:swifora/services/order_chat_service.dart';
import 'package:swifora/services/store_order_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/services/theme_service.dart';

StoreOrderItem _ready({
  int? myRating,
  String myComment = '',
  bool canRate = true,
}) => StoreOrderItem(
  id: 'a',
  status: StoreOrderStatus.ready,
  description: 'شاورما',
  goodsPrice: 20,
  orderId: 'o-a',
  storeName: 'مطعم الزيتون',
  myRating: myRating,
  myComment: myComment,
  canRate: canRate,
);

class _FakeOrders extends StoreOrderService {
  _FakeOrders(this.order);

  StoreOrderItem order;
  final List<String> calls = [];

  @override
  Future<StoreOrderItem> one(String token, String id) async => order;

  @override
  Future<StoreOrderItem> rate(
    String token,
    String id, {
    required int rating,
    String comment = '',
  }) async {
    calls.add('rate $id $rating $comment');
    return order = _ready(myRating: rating, myComment: comment, canRate: false);
  }
}

class _NoChat extends OrderChatService {
  _NoChat() : super.store('t');

  @override
  Future<Map<String, ({int total, int unread})>> summary() async => const {};
}

class _FakeStores extends StoreService {
  _FakeStores(this.ratings);

  final StoreRatings ratings;

  @override
  Future<StoreRatings> myRatings(String token) async => ratings;
}

Widget _app(Widget home) => BlocProvider(
  create: (_) => AppBloc(),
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

void _tallView(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  testWidgets('a ready order: the customer rates the store with a comment', (
    tester,
  ) async {
    _tallView(tester);
    final service = _FakeOrders(_ready());
    await tester.pumpWidget(
      _app(
        StoreOrderScreen(
          token: 't',
          orderId: 'a',
          service: service,
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('storeOrderRate')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('ratingStar4')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const Key('ratingCommentField')),
      'طعم ممتاز',
    );
    await tester.tap(find.byKey(const Key('ratingSendButton')));
    await tester.pumpAndSettle();

    expect(service.calls, ['rate a 4 طعم ممتاز']);
    expect(find.byKey(const Key('storeOrderRate')), findsNothing);
    expect(find.byKey(const Key('storeOrderMyRating')), findsOneWidget);
    expect(find.text('طعم ممتاز'), findsOneWidget);
  });

  testWidgets('no rating button before the order is ready', (tester) async {
    _tallView(tester);
    await tester.pumpWidget(
      _app(
        StoreOrderScreen(
          token: 't',
          orderId: 'a',
          service: _FakeOrders(
            const StoreOrderItem(
              id: 'a',
              status: StoreOrderStatus.preparing,
              description: 'شاورما',
              goodsPrice: 20,
            ),
          ),
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrderRate')), findsNothing);
    expect(find.byKey(const Key('storeOrderMyRating')), findsNothing);
  });

  testWidgets('the stars under a store\'s name, or none yet', (tester) async {
    await tester.pumpWidget(
      _app(
        const Scaffold(
          body: Column(
            children: [
              StoreRatingLine(
                rating: StoreRatingSummary(average: 4.5, count: 12),
              ),
              StoreRatingLine(rating: StoreRatingSummary()),
            ],
          ),
        ),
      ),
    );
    expect(find.text('4.5 (12 تقييم)'), findsOneWidget);
    expect(find.text('لا تقييمات بعد'), findsOneWidget);
  });

  testWidgets('the store sees its average, stars and comments', (tester) async {
    _tallView(tester);
    await tester.pumpWidget(
      _app(
        StoreRatingsScreen(
          token: 't',
          service: _FakeStores(
            StoreRatings.fromJson({
              'average': 3.5,
              'count': 2,
              'stars': {'1': 0, '2': 1, '3': 0, '4': 0, '5': 1},
              'ratings': [
                {
                  'id': 'r2',
                  'rating': 2,
                  'comment': '',
                  'customerName': 'سامي',
                },
                {
                  'id': 'r1',
                  'rating': 5,
                  'comment': 'ممتاز وسريع',
                  'customerName': 'منى',
                },
              ],
            }),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('3.5'), findsOneWidget);
    expect(find.text('2 تقييم'), findsOneWidget);
    expect(find.byKey(const Key('storeRating-r1')), findsOneWidget);
    expect(find.text('ممتاز وسريع'), findsOneWidget);
    expect(find.text('منى'), findsOneWidget);
  });

  testWidgets('no ratings yet: it says so', (tester) async {
    await tester.pumpWidget(
      _app(
        StoreRatingsScreen(
          token: 't',
          service: _FakeStores(const StoreRatings()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('لا تقييمات بعد'), findsOneWidget);
  });

  test('a new rating notification opens the store\'s ratings', () {
    expect(
      NotificationRouter.pageFor(
        type: 'store_new_rating',
        orderId: 'a',
        token: 't',
      ),
      isA<StoreRatingsScreen>(),
    );
  });

  test('the server\'s answers', () {
    final order = StoreOrderItem.fromJson({
      'id': 'a',
      'status': 'ready',
      'description': 'x',
      'myRating': {'rating': 4, 'comment': 'جيد'},
      'canRate': false,
    });
    expect(order.myRating, 4);
    expect(order.myComment, 'جيد');
    expect(order.canRate, isFalse);
    final store = ShopStore.fromJson({
      'id': 's',
      'name': 'م',
      'rating': {'average': 4.2, 'count': 7},
    });
    expect(store.rating.average, 4.2);
    expect(store.rating.count, 7);
    expect(ShopStore.fromJson({'id': 's', 'name': 'م'}).rating.count, 0);
  });

  testWidgets('the owner turned ratings off: no button', (tester) async {
    _tallView(tester);
    addTearDown(() => AppFeatures.instance.off.value = const {});
    AppFeatures.instance.off.value = {AppFeature.ratings: 'بدون تقييم'};
    await tester.pumpWidget(
      _app(
        StoreOrderScreen(
          token: 't',
          orderId: 'a',
          service: _FakeOrders(_ready()),
          chatService: _NoChat(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrderRate')), findsNothing);
    AppFeatures.instance.off.value = const {};
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('storeOrderRate')), findsOneWidget);
  });
}

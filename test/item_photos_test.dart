// Up to 3 pictures an item (the owner, 2026-12-20): the store's form shows
// 3 boxes in the app's colours («الرئيسية» on the first, «بالمراجعة» while
// one waits, «أضف صورة» while there is room), a tap makes a picture the
// main one, ✕ removes one, and on save the server gets the same order; the
// customer flips between the pictures («1 / 3», dots, small pictures) and
// opens them big.
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/bloc/app/app_bloc.dart';
import 'package:swifora/screens/store_item_form_screen.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/theme_service.dart';
import 'package:swifora/widgets/store_item_gallery.dart';

const _a = StoreReviewedImage(url: 'http://x/a.jpg');
const _b = StoreReviewedImage(
  url: 'http://x/a0.jpg',
  pendingUrl: 'http://x/b.jpg',
);

/// The server's pictures of one item, as it keeps them.
class _Server extends StoreCatalogService {
  _Server(this.pictures);

  List<StoreReviewedImage> pictures;
  final List<String> calls = [];
  var _sent = 0;

  StoreCatalogItem _out(String id) => StoreCatalogItem(
    id: id,
    categoryId: 'c1',
    name: 'شاورما',
    price: 18,
    image: pictures.isEmpty ? const StoreReviewedImage() : pictures.first,
    moreImages: pictures.skip(1).toList(),
  );

  @override
  Future<StoreCatalogItem> editItem(
    String token,
    String id,
    StoreItemDraft draft,
  ) async => _out(id);

  @override
  Future<StoreCatalogItem> setItemImage(
    String token,
    String id,
    StorePickedImage picture, {
    int slot = 0,
  }) async {
    calls.add('image $slot');
    _sent++;
    final sent = StoreReviewedImage(pendingUrl: 'http://x/new$_sent.jpg');
    if (slot < pictures.length) {
      pictures[slot] = sent;
    } else {
      pictures.add(sent);
    }
    return _out(id);
  }

  @override
  Future<StoreCatalogItem> removeItemImage(
    String token,
    String id, {
    int slot = 0,
  }) async {
    calls.add('remove $slot');
    pictures.removeAt(slot);
    return _out(id);
  }

  @override
  Future<StoreCatalogItem> makeMainItemImage(
    String token,
    String id,
    int slot,
  ) async {
    calls.add('main $slot');
    final main = pictures[0];
    pictures[0] = pictures[slot];
    pictures[slot] = main;
    return _out(id);
  }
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

final _picture = (bytes: Uint8List.fromList([0xff, 0xd8, 0xff]), name: 'p.jpg');

void main() {
  setUpAll(() => ApiConfig.initForTesting('http://127.0.0.1:1'));

  group('reading the server', () {
    test('the store: the main picture and the others', () {
      final item = StoreCatalogItem.fromJson({
        'id': 'i1',
        'categoryId': 'c1',
        'name': 'شاورما',
        'price': 18,
        'image': {'url': '/uploads/stores/a.jpg'},
        'moreImages': [
          {'pendingUrl': '/uploads/stores/b.jpg'},
          {'url': '/uploads/stores/c.jpg', 'rejectReason': 'مش للصنف'},
        ],
      });
      expect(item.pictures.map((p) => p.shown), [
        'http://127.0.0.1:1/uploads/stores/a.jpg',
        'http://127.0.0.1:1/uploads/stores/b.jpg',
        'http://127.0.0.1:1/uploads/stores/c.jpg',
      ]);
      expect(item.moreImages.last.rejectReason, 'مش للصنف');
    });

    test('the customer: up to 3 approved, or the one from an older server', () {
      final three = StoreCatalogItem.fromCustomerJson({
        'id': 'i1',
        'name': 'شاورما',
        'price': 18,
        'available': true,
        'imageUrl': '/uploads/stores/a.jpg',
        'imageUrls': ['/uploads/stores/a.jpg', '/uploads/stores/b.jpg'],
      });
      expect(three.pictures.map((p) => p.url), [
        'http://127.0.0.1:1/uploads/stores/a.jpg',
        'http://127.0.0.1:1/uploads/stores/b.jpg',
      ]);
      final older = StoreCatalogItem.fromCustomerJson({
        'id': 'i1',
        'name': 'شاورما',
        'price': 18,
        'available': true,
        'imageUrl': '/uploads/stores/a.jpg',
      });
      expect(
        older.pictures.single.url,
        'http://127.0.0.1:1/uploads/stores/a.jpg',
      );
      final none = StoreCatalogItem.fromCustomerJson({
        'id': 'i1',
        'name': 'شاورما',
        'price': 18,
        'imageUrl': '',
      });
      expect(none.pictures, isEmpty);
    });
  });

  group('the store\'s form', () {
    Future<_Server> open(
      WidgetTester tester,
      List<StoreReviewedImage> pictures,
    ) async {
      tester.view.physicalSize = const Size(900, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final server = _Server([...pictures]);
      await tester.pumpWidget(
        _app(
          StoreItemFormScreen(
            token: 't',
            categories: const [StoreCatalogCategory(id: 'c1', name: 'وجبات')],
            service: server,
            item: StoreCatalogItem(
              id: 'i1',
              categoryId: 'c1',
              name: 'شاورما',
              price: 18,
              image: pictures.isEmpty
                  ? const StoreReviewedImage()
                  : pictures.first,
              moreImages: pictures.skip(1).toList(),
            ),
            pickImage: (_) async => _picture,
          ),
        ),
      );
      await tester.pumpAndSettle();
      return server;
    }

    Future<void> addOne(WidgetTester tester) async {
      await tester.tap(find.byKey(const Key('storeItemPhotoAdd')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('storePictureGallery')));
      await tester.pumpAndSettle();
    }

    testWidgets('3 boxes at most: «الرئيسية», «بالمراجعة», then no more room', (
      tester,
    ) async {
      await open(tester, [_a, _b]);
      expect(find.byKey(const Key('storeItemPhoto:0')), findsOneWidget);
      expect(find.byKey(const Key('storeItemPhoto:1')), findsOneWidget);
      expect(find.byKey(const Key('storeItemPhotoMain')), findsOneWidget);
      expect(find.text('الرئيسية'), findsOneWidget);
      expect(find.text('بالمراجعة'), findsOneWidget);
      expect(
        find.text('2 من 3 · اضغط على صورة لتخليها الرئيسية'),
        findsOneWidget,
      );
      expect(find.byKey(const Key('storeItemPhotoAdd')), findsOneWidget);

      await addOne(tester);
      expect(find.byKey(const Key('storeItemPhoto:2')), findsOneWidget);
      // No 4th.
      expect(find.byKey(const Key('storeItemPhotoAdd')), findsNothing);
      expect(find.text('تُرسل للمراجعة عند الحفظ'), findsOneWidget);
    });

    testWidgets('a new one made the main one, another removed: the server '
        'gets the same order on save', (tester) async {
      final server = await open(tester, [_a, _b]);
      await addOne(tester);
      // The new one is the main one: it swaps places with «a».
      await tester.tap(find.byKey(const Key('storeItemPhoto:2')));
      await tester.pumpAndSettle();
      // «b» goes.
      await tester.tap(find.byKey(const Key('storeItemPhotoRemove:1')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeItemPhoto:2')), findsNothing);

      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      expect(server.calls, ['remove 1', 'image 1', 'main 1']);
      expect(server.pictures.map((p) => p.shown), [
        'http://x/new1.jpg',
        'http://x/a.jpg',
      ]);
    });

    testWidgets('nothing changed: nothing sent', (tester) async {
      final server = await open(tester, [_a, _b]);
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      expect(server.calls, isEmpty);
    });

    testWidgets('an item without pictures: the first one sent is the main', (
      tester,
    ) async {
      final server = await open(tester, []);
      expect(find.byKey(const Key('storeItemPhoto:0')), findsNothing);
      await addOne(tester);
      await addOne(tester);
      expect(find.byKey(const Key('storeItemPhotoMain')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeItemSave')));
      await tester.pumpAndSettle();
      expect(server.calls, ['image 0', 'image 1']);
    });
  });

  group('the customer', () {
    testWidgets('flips between the pictures and opens them big', (
      tester,
    ) async {
      await tester.pumpWidget(
        _app(
          const Scaffold(
            body: StoreItemGallery(
              urls: ['http://x/a.jpg', 'http://x/b.jpg', 'http://x/c.jpg'],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      Text count() => tester.widget<Text>(
        find.descendant(
          of: find.byKey(const Key('storeItemGalleryCount')),
          matching: find.byType(Text),
        ),
      );
      expect(count().data, '1 / 3');
      expect(find.byKey(const Key('storeItemGalleryDot:2')), findsOneWidget);

      await tester.tap(find.byKey(const Key('storeItemGalleryThumb:2')));
      await tester.pumpAndSettle();
      expect(count().data, '3 / 3');

      await tester.drag(find.byType(PageView), const Offset(-500, 0));
      await tester.pumpAndSettle();
      expect(count().data, isNot('3 / 3'));

      await tester.tap(find.byKey(const Key('storeItemGalleryPage:1')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeItemGalleryFull')), findsOneWidget);
      await tester.tap(find.byKey(const Key('storeItemGalleryClose')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeItemGalleryFull')), findsNothing);
    });

    testWidgets('one picture: no count, no dots', (tester) async {
      await tester.pumpWidget(
        _app(const Scaffold(body: StoreItemGallery(urls: ['http://x/a.jpg']))),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('storeItemGallery')), findsOneWidget);
      expect(find.byKey(const Key('storeItemGalleryCount')), findsNothing);
      expect(find.byKey(const Key('storeItemGalleryDot:0')), findsNothing);
    });
  });
}

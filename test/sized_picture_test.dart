// Pictures are decoded at the size they are shown at, and the store's page
// builds only the items on the screen (audit 2026-12-23).
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:swifora/screens/shop_store_screen.dart';
import 'package:swifora/services/store_catalog_service.dart';
import 'package:swifora/services/store_service.dart';
import 'package:swifora/widgets/store_menu_parts.dart';
import 'package:swifora/widgets/ui/sized_picture.dart';

import 'ux03_screen_harness.dart';

Future<Uint8List> _png(int width, int height) async {
  final recorder = ui.PictureRecorder();
  Canvas(recorder).drawRect(
    Rect.fromLTWH(0, 0, width.toDouble(), height.toDouble()),
    Paint()..color = const Color(0xFF336699),
  );
  final image = await recorder.endRecording().toImage(width, height);
  final data = await image.toByteData(format: ui.ImageByteFormat.png);
  return data!.buffer.asUint8List();
}

class _Catalog extends StoreCatalogService {
  @override
  Future<List<StoreCatalogCategory>> menu(String token, String storeId) async =>
      [
        StoreCatalogCategory(
          id: 'c1',
          name: 'Food',
          items: [
            for (var i = 0; i < 80; i++)
              StoreCatalogItem(
                id: 'i$i',
                categoryId: 'c1',
                name: 'Item $i',
                price: 10,
              ),
          ],
        ),
      ];
}

const _store = ShopStore(
  id: 's1',
  name: 'Store',
  sectionName: 'Food',
  open: true,
  hasCatalog: true,
);

class _Stores extends StoreService {
  @override
  Future<ShopStore> store(String token, String id) async => _store;
}

void main() {
  /// The size [bytes] is decoded at when shown in a [box].
  Future<Size> decoded(
    WidgetTester tester,
    Uint8List bytes,
    Size box, {
    bool anyHeight = false,
  }) async {
    late ImageProvider provider;
    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(devicePixelRatio: 2),
        child: Builder(
          builder: (context) {
            provider = sizedPicture(
              context,
              MemoryImage(bytes),
              width: box.width,
              height: anyHeight ? null : box.height,
            );
            return const SizedBox();
          },
        ),
      ),
    );
    final size = await tester.runAsync(() async {
      final stream = provider.resolve(ImageConfiguration.empty);
      Size? size;
      final listener = ImageStreamListener((info, _) {
        size = Size(info.image.width.toDouble(), info.image.height.toDouble());
      });
      stream.addListener(listener);
      for (var i = 0; i < 200 && size == null; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
      stream.removeListener(listener);
      return size;
    });
    return size!;
  }

  testWidgets('a big photo in a small box is decoded small, still covering '
      'it, in its own shape', (tester) async {
    final wide = (await tester.runAsync(() => _png(1600, 400)))!;
    // 76 x 76 at 2x: 152 high, 608 wide.
    expect(
      await decoded(tester, wide, const Size(76, 76)),
      const Size(608, 152),
    );
    final tall = (await tester.runAsync(() => _png(400, 1600)))!;
    expect(
      await decoded(tester, tall, const Size(76, 76)),
      const Size(152, 608),
    );
    // A chat photo: as wide as its bubble, as tall as it comes.
    expect(
      await decoded(tester, tall, const Size(100, 0), anyHeight: true),
      const Size(200, 800),
    );
  });

  testWidgets('a small picture is never made larger', (tester) async {
    final small = (await tester.runAsync(() => _png(40, 30)))!;
    expect(
      await decoded(tester, small, const Size(76, 76)),
      const Size(40, 30),
    );
  });

  testWidgets('a long list builds only what is on the screen', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final harness = Ux03Harness();
    addTearDown(harness.dispose);
    await tester.pumpWidget(
      harness.app(
        ShopStoreScreen(
          token: 't',
          store: _store,
          service: _Stores(),
          catalogService: _Catalog(),
        ),
        themeMode: ThemeMode.light,
        locale: const Locale('en'),
      ),
    );
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    final built = find.byType(StoreMenuItemTile).evaluate().length;
    expect(built, greaterThan(0));
    expect(built, lessThan(20));
    // The last one is still there, further down, and can be ordered.
    await tester.scrollUntilVisible(
      find.byKey(const Key('storeMenuItem-i79')),
      900,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.byKey(const Key('storeMenuAddOne-i79')));
    await tester.pump();
    expect(find.byKey(const Key('storeMenuCount-i79')), findsOneWidget);
  });
}

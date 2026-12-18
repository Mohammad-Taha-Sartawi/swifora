// The tour lights the button it explains and dims the rest (the owner,
// 2026-12-18: the button stayed as dim as the screen). Read from the
// painted pixels: the button's middle keeps its colour, a corner is dark.
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/widgets/ui/app_tour.dart';

const _red = Color(0xFFE53935);

void main() {
  testWidgets('the explained button is lit; the rest is dimmed', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(400, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final boundary = GlobalKey();
    late BuildContext screen;
    await tester.pumpWidget(
      RepaintBoundary(
        key: boundary,
        child: MaterialApp(
          home: Scaffold(
            backgroundColor: Colors.white,
            body: Builder(
              builder: (context) {
                screen = context;
                return Padding(
                  padding: const EdgeInsets.only(top: 100, left: 100),
                  child: Container(
                    key: const Key('lit'),
                    width: 200,
                    height: 80,
                    color: _red,
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
    AppTour.show(
      screen,
      steps: const [
        AppTourStep(
          target: Key('lit'),
          titleAr: 'زر',
          titleEn: 'Button',
          bodyAr: 'شرح',
          bodyEn: 'About',
        ),
      ],
    );
    await tester.pumpAndSettle();

    final image = (await tester.runAsync(() async {
      final render =
          boundary.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      return render.toImage();
    }))!;
    final bytes = (await tester.runAsync(
      () => image.toByteData(format: ui.ImageByteFormat.rawRgba),
    ))!;
    Color at(int x, int y) {
      final i = (y * image.width + x) * 4;
      return Color.fromARGB(
        bytes.getUint8(i + 3),
        bytes.getUint8(i),
        bytes.getUint8(i + 1),
        bytes.getUint8(i + 2),
      );
    }

    // The button's middle (left 100 + 100, top 100 + 40): still red.
    final middle = at(200, 140);
    expect((middle.r * 255).round(), greaterThan(200));
    expect((middle.g * 255).round(), lessThan(90));
    // A corner of the white screen far from it: dimmed dark.
    final corner = at(10, 790);
    expect((corner.r * 255).round(), lessThan(110));
    expect((corner.g * 255).round(), lessThan(110));
  });
}

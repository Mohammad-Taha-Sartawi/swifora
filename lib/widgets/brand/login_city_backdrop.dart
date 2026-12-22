import 'package:flutter/material.dart';

/// The top of the login screen (owner's pick «ب1», 2026-12-22): a soft
/// city with a dashed delivery road ending at a map pin. Warm gold in the
/// day, a navy city with a teal road at night. Drawn, so it costs no
/// picture file and stays sharp on every phone.
class LoginCityBackdrop extends StatelessWidget {
  /// A quieter city, under a title (the sign-up steps).
  final bool faded;

  const LoginCityBackdrop({super.key, this.faded = false});

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return ExcludeSemantics(
      child: CustomPaint(
        painter: LoginCityPainter(
          dark ? CityColors.night : CityColors.day,
          cityOpacity: faded ? 0.5 : 1,
        ),
        child: const SizedBox.expand(),
      ),
    );
  }
}

/// The colours of one mode, from the approved Day / Night palettes.
@immutable
class CityColors {
  final Color skyTop;
  final Color skyBottom;
  final Color page;
  final Color building;
  final Color buildingAlt;
  final Color window;
  final double windowOpacity;
  final Color road;

  const CityColors({
    required this.skyTop,
    required this.skyBottom,
    required this.page,
    required this.building,
    required this.buildingAlt,
    required this.window,
    required this.windowOpacity,
    required this.road,
  });

  static const day = CityColors(
    skyTop: Color(0xFFFFFFFF),
    skyBottom: Color(0xFFFBF2E2),
    page: Color(0xFFFDFDFD),
    building: Color(0xFFF3E3C4),
    buildingAlt: Color(0xFFEBD3A6),
    window: Color(0xFFFBF0DC),
    windowOpacity: 1,
    road: Color(0xFFC98A2E),
  );

  static const night = CityColors(
    skyTop: Color(0xFF061624),
    skyBottom: Color(0xFF0B2436),
    page: Color(0xFF061624),
    building: Color(0xFF0F2D41),
    buildingAlt: Color(0xFF143A52),
    window: Color(0xFFE9B35B),
    windowOpacity: 0.7,
    road: Color(0xFF0BCBD0),
  );
}

class LoginCityPainter extends CustomPainter {
  final CityColors colors;
  final double cityOpacity;

  const LoginCityPainter(this.colors, {this.cityOpacity = 1});

  /// Buildings on a 390 × 140 strip: x, height, width.
  static const _buildings = <List<double>>[
    [0, 70, 40],
    [34, 110, 30],
    [60, 84, 44],
    [98, 126, 26],
    [122, 96, 38],
    [256, 92, 36],
    [288, 130, 28],
    [314, 80, 42],
    [352, 112, 38],
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final whole = Offset.zero & size;
    // Sky that fades into the page, so no edge shows beside the card.
    canvas.drawRect(
      whole,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [colors.skyTop, colors.skyBottom, colors.page],
          stops: const [0, 0.72, 1],
        ).createShader(whole),
    );

    // The city strip sits 34 px above the bottom, stretched to the width.
    const stripHeight = 140.0;
    final top = size.height - 34 - stripHeight;
    final scale = size.width / 390;
    if (cityOpacity < 1) {
      canvas.saveLayer(
        whole,
        Paint()..color = Color.fromRGBO(0, 0, 0, cityOpacity),
      );
    } else {
      canvas.save();
    }
    canvas.translate(0, top);
    canvas.scale(scale, 1);

    final window = Paint()
      ..color = colors.window.withValues(alpha: colors.windowOpacity);
    for (var i = 0; i < _buildings.length; i++) {
      final [x, h, w] = _buildings[i];
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(x, stripHeight - h, w, h),
          const Radius.circular(3),
        ),
        Paint()..color = i.isOdd ? colors.buildingAlt : colors.building,
      );
      for (var row = 0; row < 3; row++) {
        final y = stripHeight - h + 10 + row * 18;
        if (y + 7 > stripHeight) break;
        for (final wx in [x + 7, x + w - 12]) {
          canvas.drawRRect(
            RRect.fromRectAndRadius(
              Rect.fromLTWH(wx, y, 5, 7),
              const Radius.circular(1),
            ),
            window,
          );
        }
      }
    }

    // The dashed road, ending at the pin.
    final road = Path()
      ..moveTo(20, 132)
      ..cubicTo(90, 112, 150, 136, 210, 118)
      ..cubicTo(270, 100, 320, 96, 356, 70);
    final dash = Paint()
      ..color = colors.road
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round;
    for (final metric in road.computeMetrics()) {
      for (var d = 0.0; d < metric.length; d += 13) {
        canvas.drawPath(metric.extractPath(d, d + 6), dash);
      }
    }
    // The pin would sit behind the logo of the sign-up title.
    if (cityOpacity == 1) {
      final pin = Path()
        ..moveTo(356, 79)
        ..cubicTo(356, 79, 343, 66, 343, 57)
        ..cubicTo(343, 50, 348, 44, 356, 44)
        ..cubicTo(364, 44, 369, 50, 369, 57)
        ..cubicTo(369, 66, 356, 79, 356, 79)
        ..close();
      canvas.drawPath(pin, Paint()..color = colors.road);
      canvas.drawCircle(
        const Offset(356, 57),
        4.5,
        Paint()..color = colors.skyBottom,
      );
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(LoginCityPainter oldDelegate) =>
      oldDelegate.colors != colors || oldDelegate.cityOpacity != cityOpacity;
}

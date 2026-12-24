// «ميزات التطبيق» (the owner, 2026-12-24): what the owner turns off goes from
// the screens at once and comes back by itself.
import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/app_features.dart';
import 'package:swifora/widgets/ui/feature_on.dart';

void main() {
  tearDown(() {
    AppFeatures.instance.off.value = const {};
    AppFeatures.instance.stopWaiting();
  });

  test('what the server says is off, in its words; names it does not know '
      'are left alone', () {
    final features = AppFeatures(fetch: () async => null);
    features.apply({
      'off': {'chat': 'المحادثة واقفة', 'somethingNew': 'x'},
      'changesAt': null,
    });
    expect(features.off.value, {AppFeature.chat: 'المحادثة واقفة'});
    expect(features.isOn(AppFeature.ratings), isTrue);
    features.apply({'off': <String, String>{}});
    expect(features.off.value, isEmpty);
  });

  test(
    'no answer, an older server or a strange one: nothing changes',
    () async {
      var answer = <Object?>[
        'no',
        null,
        {'error': 'x'},
      ].iterator;
      final features = AppFeatures(
        fetch: () async {
          if (answer.moveNext()) return answer.current;
          throw DioException(requestOptions: RequestOptions());
        },
      );
      features.off.value = {AppFeature.deals: 'م'};
      for (var i = 0; i < 4; i++) {
        await features.refresh();
      }
      expect(features.off.value, {AppFeature.deals: 'م'});
    },
  );

  test('a change while it is asking: it asks once more', () async {
    var asked = 0;
    final first = Completer<Object?>();
    final features = AppFeatures(
      fetch: () {
        asked++;
        return asked == 1 ? first.future : Future.value({'off': {}});
      },
    );
    final running = features.refresh();
    unawaited(features.refresh());
    unawaited(features.refresh());
    first.complete({
      'off': {'chat': 'م'},
    });
    await running;
    await pumpEventQueue();
    expect(asked, 2);
    expect(features.off.value, isEmpty);
  });

  testWidgets('it ends at its time: asked again without the owner', (
    tester,
  ) async {
    var asked = 0;
    final features = AppFeatures(
      fetch: () async {
        asked++;
        return {'off': <String, String>{}};
      },
    );
    features.apply({
      'off': {'deals': 'م'},
      'changesAt': DateTime.now()
          .add(const Duration(minutes: 10))
          .toUtc()
          .toIso8601String(),
    });
    await tester.pump(const Duration(minutes: 9));
    expect(asked, 0);
    await tester.pump(const Duration(minutes: 2));
    await tester.pump();
    expect(asked, 1);
    expect(features.off.value, isEmpty);
  });

  testWidgets('a button goes and comes back on an open screen', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Column(
          children: [
            FeatureOn(AppFeature.favorites, child: Text('heart')),
            FeatureOn(AppFeature.chat, whenOff: _words, child: Text('box')),
          ],
        ),
      ),
    );
    expect(find.text('heart'), findsOneWidget);
    AppFeatures.instance.off.value = {
      AppFeature.favorites: 'f',
      AppFeature.chat: 'المحادثة واقفة',
    };
    await tester.pump();
    expect(find.text('heart'), findsNothing);
    expect(find.text('box'), findsNothing);
    expect(find.text('المحادثة واقفة'), findsOneWidget);
    AppFeatures.instance.off.value = const {};
    await tester.pump();
    expect(find.text('heart'), findsOneWidget);
    expect(find.text('box'), findsOneWidget);
  });
}

Widget _words(BuildContext context, String message) => Text(message);

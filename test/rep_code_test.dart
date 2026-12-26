// A rep's code as it is typed or pasted, and what is known of it: asked once
// it is whole, again when the governorate changes, and never an answer about
// an earlier code.
import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/api_config.dart';
import 'package:swifora/services/error_text.dart';
import 'package:swifora/services/mobile_api_client.dart';
import 'package:swifora/services/rep_code.dart';

import 'rep_code_test_kit.dart';

TextEditingValue _at(String text, [int? caret]) => TextEditingValue(
  text: text,
  selection: TextSelection.collapsed(offset: caret ?? text.length),
);

void main() {
  group('the code in a text', () {
    for (final (text, code) in [
      (goodCode, 'K7QXM4RT9WHDP3VC'),
      ('k7qx m4rt 9whd p3vc', 'K7QXM4RT9WHDP3VC'),
      ('  k7qxm4rt9whdp3vc\n', 'K7QXM4RT9WHDP3VC'),
      ('K7QX–M4RT–9WHD–P3VC', 'K7QXM4RT9WHDP3VC'),
      ('\u200fK7QX-M4RT-\u20669WHD-P3VC\u2069', 'K7QXM4RT9WHDP3VC'),
      ('كودك: K7QX-M4RT-9WHD-P3VC سجّل فيه', 'K7QXM4RT9WHDP3VC'),
      ('Code K7QX-M4RT-9WHD-P3VC for Swifora', 'K7QXM4RT9WHDP3VC'),
      ('K7QX-M٤RT-٩WHD-P٣VC', 'K7QXM4RT9WHDP3VC'),
      ('K7QX', 'K7QX'),
      ('مرحبا', ''),
      ('', ''),
    ]) {
      test('«$text»', () => expect(RepCode.of(text), code));
    }
  });

  group('what was copied', () {
    for (final (text, code) in <(String, String?)>[
      ('كودي بسويفورا Swifora: K7QX M4RT 9WHD P3VC', 'K7QXM4RT9WHDP3VC'),
      ('Swifora code K7QX M4RT 9WHD P3VC', 'K7QXM4RT9WHDP3VC'),
      ('Your code: k7qx - m4rt - 9whd - p3vc. Welcome', 'K7QXM4RT9WHDP3VC'),
      ('K7QXM4RT\n9WHDP3VC', 'K7QXM4RT9WHDP3VC'),
      ('$goodCode\nhttps://api.swifora.com/rep/x1', 'K7QXM4RT9WHDP3VC'),
      // One that is not right is still a code, and the server says so.
      ('K7QX-M4RT-9WHD-P3V0', 'K7QXM4RT9WHDP3V0'),
      ('https://api.swifora.com/rep/Zk3vT9wQxR7mB2nC5hJ8kP4d', null),
      ('https://api.swifora.com/rep/abcdefghjkmnpqrs', null),
      ('https://api.swifora.com/rep/x-K7QX-M4RT-9WHD-P3VC', null),
      ('https://play.google.com/store/apps/details?id=com.swifora.app', null),
      ('api.swifora.com/rep/abcdefghjkmnpqrs', null),
      ('hello my dear friend', null),
      ('K7QX M4RT', null),
      ('', null),
    ]) {
      test('«$text»', () => expect(RepCode.copied(text), code));
    }
  });

  group('typing', () {
    const formatter = RepCodeFormatter();
    test('a link pasted into the field is not made a code', () {
      final typed = _at('K7QX-M');
      for (final link in [
        'https://api.swifora.com/rep/abcdefghjkmnpqrs',
        'https://play.google.com/store/apps/details?id=com.swifora.app',
      ]) {
        expect(
          formatter.formatEditUpdate(TextEditingValue.empty, _at(link)).text,
          '',
        );
        expect(formatter.formatEditUpdate(typed, _at('K7QX-M$link')), typed);
      }
      final message = _at('كودي بسويفورا Swifora: K7QX M4RT 9WHD P3VC');
      expect(formatter.formatEditUpdate(typed, message).text, goodCode);
    });

    test('groups of four, in capitals', () {
      var value = TextEditingValue.empty;
      for (final letter in 'k7qxm4rt9whdp3vc'.split('')) {
        value = formatter.formatEditUpdate(value, _at(value.text + letter));
        expect(value.selection.extentOffset, value.text.length);
      }
      expect(value.text, goodCode);
    });

    test('a letter more than sixteen changes nothing', () {
      final full = _at(goodCode, 3);
      final now = _at('K7QAX-M4RT-9WHD-P3VC', 4);
      expect(formatter.formatEditUpdate(full, now), full);
    });

    test('correcting in the middle keeps the cursor there', () {
      final value = formatter.formatEditUpdate(
        _at('K7QX-M4RT', 7),
        _at('K7QX-MRT', 6),
      );
      expect(value.text, 'K7QX-MRT');
      expect(value.selection.extentOffset, 6);
    });

    test('rubbing out goes over the dash', () {
      final value = formatter.formatEditUpdate(
        _at('K7QX-M', 5),
        _at('K7QXM', 4),
      );
      expect(value.text, 'K7QX-M');
      expect(value.selection.extentOffset, 4);
    });

    test('a new code over the old one', () {
      final value = formatter.formatEditUpdate(_at(goodCode), _at(nablusCode));
      expect(value.text, nablusCode);
    });
  });

  group('what is known of it', () {
    late RepServer server;
    late RepCodeDraft draft;
    setUp(() {
      ApiConfig.initForTesting('http://127.0.0.1:1');
      ErrorText.languageCode = 'ar';
      MobileApiClient.testAdapter = server = RepServer();
      draft = RepCodeDraft();
    });
    tearDown(() => MobileApiClient.testAdapter = null);
    Future<void> settle() async {
      // Until the answer is in; a held one keeps «checking».
      for (var i = 0; i < 100; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 20));
        final held = server.hold?.isCompleted == false;
        if (held && server.asked.isNotEmpty) return;
        if (i > 1 && draft.state != RepCodeState.checking) return;
      }
    }

    test('asked once, when it is whole and the place is known', () async {
      draft.write('K7QX-M4RT');
      expect(draft.state, RepCodeState.partial);
      expect(draft.toSend, '');
      draft.write(goodCode);
      expect(draft.state, RepCodeState.needsPlace);
      expect(server.asked, isEmpty);
      draft.placeIs('رام الله والبيرة');
      expect(draft.state, RepCodeState.checking);
      expect(draft.holdsUp, isFalse);
      // The same again, and a moved cursor, ask nothing.
      draft
        ..write(goodCode)
        ..placeIs('رام الله والبيرة');
      draft.field.selection = const TextSelection.collapsed(offset: 2);
      await settle();
      expect(draft.state, RepCodeState.right);
      expect(draft.governorate, 'رام الله والبيرة');
      expect(draft.toSend, 'K7QXM4RT9WHDP3VC');
      expect(server.asked, hasLength(1));
      draft.dispose();
    });

    test('another governorate asks again, there and back', () async {
      draft
        ..placeIs('رام الله والبيرة')
        ..write(goodCode);
      await settle();
      draft.placeIs('نابلس');
      await settle();
      expect(draft.state, RepCodeState.wrong);
      expect(draft.holdsUp, isTrue);
      expect(draft.problem, 'REP_CODE_OTHER_GOVERNORATE');
      expect(draft.governorate, 'رام الله والبيرة');
      draft.placeIs('رام الله والبيرة');
      await settle();
      expect(draft.state, RepCodeState.right);
      draft.dispose();
    });

    test('a late answer about an earlier code is dropped', () async {
      final late = server.hold = Completer();
      draft
        ..placeIs('رام الله والبيرة')
        ..write('AAAA-AAAA-AAAA-AAAA');
      await settle();
      server.hold = null;
      draft.write(goodCode);
      await settle();
      expect(draft.state, RepCodeState.right);
      late.complete();
      await settle();
      expect(draft.state, RepCodeState.right);
      draft.clear();
      expect(draft.state, RepCodeState.empty);
      draft.dispose();
    });

    for (final (mood, state) in [
      (RepServerMood.offline, RepCodeState.unknown),
      (RepServerMood.tooMany, RepCodeState.unknown),
      (RepServerMood.older, RepCodeState.unsupported),
    ]) {
      test('${mood.name}: it holds nothing up and goes along', () async {
        server.mood = mood;
        draft
          ..placeIs('رام الله والبيرة')
          ..write(goodCode);
        await settle();
        expect(draft.state, state);
        expect(draft.holdsUp, isFalse);
        expect(draft.toSend, isNotEmpty);
        server.mood = RepServerMood.answers;
        draft.askAgain();
        await settle();
        expect(draft.state, RepCodeState.right);
        draft.dispose();
      });
    }

    test('an answer after the page is gone', () async {
      draft
        ..placeIs('نابلس')
        ..write(goodCode)
        ..dispose();
      await settle();
    });
  });

  test('a refusal names the governorate in both languages', () {
    addTearDown(() => ErrorText.languageCode = 'ar');
    const other = {
      'code': 'REP_CODE_OTHER_GOVERNORATE',
      'governorate': 'القدس',
    };
    const plain = {'code': 'REP_CODE_OTHER_GOVERNORATE'};
    const locked = {'code': 'GOVERNORATE_LOCKED', 'error': 'احكي مع الدعم'};
    ErrorText.languageCode = 'ar';
    expect(ErrorText.forResponse(400, other), contains('لمحافظة القدس.'));
    expect(ErrorText.forResponse(400, plain), contains('لمحافظة ثانية.'));
    expect(ErrorText.forResponse(409, locked), 'احكي مع الدعم');
    ErrorText.languageCode = 'en';
    expect(ErrorText.forResponse(400, other), contains('for Jerusalem.'));
    expect(ErrorText.forResponse(400, plain), contains('another governorate.'));
    expect(ErrorText.forResponse(409, locked), contains('Talk to support'));
  });
}

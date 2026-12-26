import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'api_config.dart';
import 'mobile_api_client.dart';

/// A rep's code (the owner, 2026-12-25): 16 letters and digits, shown in
/// groups of four, «K7QX-M4RT-9WHD-P3VC». Small letters, spaces, any dash and
/// Arabic digits are taken as they come.
abstract final class RepCode {
  static const length = 16;

  /// The code alone inside a copied message.
  static final _inside = RegExp(
    r'(?<![A-Z0-9])([A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}|[A-Z0-9]{16})(?![A-Z0-9])',
  );

  /// Words of four of a code's letters (services/repCodes.js ALPHABET) one
  /// after the other: four of them are a code copied with spaces.
  static final _groups = RegExp(
    r'(?<![A-Z0-9])[A-HJKMNP-Z2-9]{4}(?:[\s\-]+[A-HJKMNP-Z2-9]{4})*(?![A-Z0-9])',
  );

  /// A link, the rep's page or the app's: its letters are no code.
  static final _links = RegExp(r'\S*(?:://|WWW\.|\.[A-Z]{2,}/)\S*');

  /// The whole code standing in [text] by itself, or null.
  static String? _whole(String text) {
    final words = _latin(text).replaceAll(_links, ' ');
    final joined = _inside.firstMatch(words)?.group(1);
    if (joined != null) return letters(joined);
    for (final run in _groups.allMatches(words)) {
      final code = letters(run.group(0)!);
      if (code.length == length) return code;
    }
    return null;
  }

  /// The code in what was copied, or null: letters of other words are never
  /// put together into one.
  static String? copied(String text) {
    final whole = _whole(text);
    if (whole != null) return whole;
    final code = letters(text);
    // Broken anywhere, with nothing beside it.
    return code.length == length &&
            RegExp(r'^[A-HJKMNP-Z2-9\s\-_.]*$').hasMatch(_latin(text))
        ? code
        : null;
  }

  /// Everything a code may be made of in [text], in capitals.
  static String letters(String text) =>
      _latin(text).replaceAll(RegExp(r'[^A-Z0-9]'), '');

  /// The code in [text], or as much of one as is there.
  static String of(String text) {
    final code = _whole(text) ?? letters(text);
    return code.length > length ? code.substring(0, length) : code;
  }

  static String shown(String code) => [
    for (var i = 0; i < code.length; i += 4)
      code.substring(i, i + 4 > code.length ? code.length : i + 4),
  ].join('-');

  /// Capitals, Latin digits, one kind of dash, and no direction marks (a copy
  /// from an Arabic message brings them).
  static String _latin(String text) => String.fromCharCodes([
    for (final rune in text.runes)
      if (rune >= 0x660 && rune <= 0x669)
        rune - 0x660 + 0x30
      else if (rune >= 0x6F0 && rune <= 0x6F9)
        rune - 0x6F0 + 0x30
      else if (rune >= 0x2010 && rune <= 0x2015 || rune == 0x2212)
        0x2D
      else if (!_marks.contains(rune))
        rune,
  ]).toUpperCase();

  static const _marks = {
    0x200E, 0x200F, 0x202A, 0x202B, 0x202C, 0x202D, 0x202E, //
    0x2066, 0x2067, 0x2068, 0x2069,
  };
}

/// Writes the code in its groups as it is typed.
class RepCodeFormatter extends TextInputFormatter {
  const RepCodeFormatter();

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue old,
    TextEditingValue now,
  ) {
    final typed = RepCode.letters(now.text);
    // Full: one more letter does not push the last one out. And a link or a
    // message pasted without a code in it leaves the field as it was.
    if (typed.length > RepCode.length && RepCode.copied(now.text) == null) {
      return old;
    }
    final code = RepCode.of(now.text);
    final text = RepCode.shown(code);
    final caret = now.selection.extentOffset;
    var before = code.length;
    if (caret >= 0 && typed == code) {
      before = RepCode.letters(now.text.substring(0, caret)).length;
    }
    return TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(
        offset: before == 0 ? 0 : before + (before - 1) ~/ 4,
      ),
    );
  }
}

/// What is known of the code in the field. Only [partial] and [wrong] hold
/// the sign-up up: the code is optional, and the server asks again anyway.
enum RepCodeState {
  empty,

  /// Fewer than 16 letters so far.
  partial,

  /// Whole, and no governorate chosen yet.
  needsPlace,
  checking,
  right,
  wrong,

  /// No internet, or too many tries: not known now.
  unknown,

  /// An older server, that knows no codes.
  unsupported,
}

/// The server's answer about a code for a governorate.
typedef RepCodeAnswer = ({
  RepCodeState state,
  String problem,
  String governorate,
});

/// POST /reps/check.
Future<RepCodeAnswer> askRepCode(String code, String governorate) async {
  const unknown = (state: RepCodeState.unknown, problem: '', governorate: '');
  try {
    final response = await MobileApiClient.create(
      baseUrl: ApiConfig.apiUrl,
      connectTimeout: const Duration(seconds: 8),
      receiveTimeout: const Duration(seconds: 8),
    ).post('/reps/check', data: {'code': code, 'governorate': governorate});
    final data = response.data;
    if (data is! Map || data['ok'] != true) return unknown;
    return (
      state: RepCodeState.right,
      problem: '',
      governorate: '${data['governorate'] ?? ''}',
    );
  } on DioException catch (error) {
    final data = error.response?.data;
    final problem = data is Map ? '${data['code'] ?? ''}' : '';
    if (RepCodeDraft.isRefusal(problem)) {
      return (
        state: RepCodeState.wrong,
        problem: problem,
        governorate: '${(data as Map)['governorate'] ?? ''}',
      );
    }
    if (error.response?.statusCode == 404) {
      return (state: RepCodeState.unsupported, problem: '', governorate: '');
    }
    return unknown;
  } catch (_) {
    return unknown;
  }
}

/// The optional code of a driver's or a store's sign-up, and what the server
/// said about it. It outlives the step it is typed in, so going back and
/// forward keeps it, and so does going on to Google or Apple.
class RepCodeDraft extends ChangeNotifier {
  RepCodeDraft() {
    field.addListener(_onField);
  }

  final field = TextEditingController();

  String _code = '';
  String _place = '';
  RepCodeState _state = RepCodeState.empty;
  int _asked = 0;
  bool _closed = false;

  RepCodeState get state => _state;

  /// The server's code for what is wrong (`REP_CODE_…`), or ''.
  String problem = '';

  /// The governorate the code is for, in Arabic as the server names it.
  String governorate = '';

  /// What goes with the sign-up; '' without a whole code.
  String get toSend => _code.length == RepCode.length ? _code : '';

  /// Whether it has to be corrected or cleared first.
  bool get holdsUp =>
      _state == RepCodeState.wrong || _state == RepCodeState.partial;

  /// Whether a refused sign-up was refused for its code.
  static bool isRefusal(String? code) => code?.startsWith('REP_CODE_') ?? false;

  void _onField() {
    // A moved cursor is not a change.
    final code = RepCode.of(field.text);
    if (code == _code) return;
    _code = code;
    _look();
  }

  /// The governorate chosen in the form, '' for none. The same one again only
  /// asks again when the last try got no answer.
  void placeIs(String place) {
    if (place == _place && _state != RepCodeState.unknown) return;
    _place = place;
    _look();
  }

  void askAgain() => _look();

  void write(String code) => field.text = RepCode.shown(RepCode.of(code));

  void clear() => field.clear();

  /// The sign-up itself was refused for the code, which is for [governorate]
  /// when the server named it.
  void refuse(String code, {String governorate = ''}) {
    _asked++;
    _set(RepCodeState.wrong, problem: code, governorate: governorate);
  }

  void _look() {
    // An answer still on its way is about another code or place.
    final turn = ++_asked;
    if (_code.isEmpty) return _set(RepCodeState.empty);
    if (_code.length < RepCode.length) return _set(RepCodeState.partial);
    if (_place.isEmpty) return _set(RepCodeState.needsPlace);
    _set(RepCodeState.checking);
    unawaited(
      askRepCode(_code, _place).then((answer) {
        if (_closed || turn != _asked) return;
        _set(
          answer.state,
          problem: answer.problem,
          governorate: answer.governorate,
        );
      }),
    );
  }

  void _set(
    RepCodeState state, {
    String problem = '',
    String governorate = '',
  }) {
    _state = state;
    this.problem = problem;
    this.governorate = governorate;
    if (!_closed) notifyListeners();
  }

  @override
  void dispose() {
    _closed = true;
    field.dispose();
    super.dispose();
  }
}

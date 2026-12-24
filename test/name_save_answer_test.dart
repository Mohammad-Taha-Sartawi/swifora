import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/name_save_answer.dart';

void main() {
  test('a saved name is not waiting: customers, and servers from before', () {
    for (final body in [
      {'message': 'ok', 'fullName': 'جديد'},
      {'message': 'ok'},
      null,
      'ok',
    ]) {
      expect(NameSaveAnswer.of(body).waitsForApproval, isFalse);
    }
  });

  test("a driver's new name waits, and the old one stays on the screen", () {
    final answer = NameSaveAnswer.of({
      'code': 'NAME_WAITS_APPROVAL',
      'fullName': 'قديم',
    });
    expect(answer.waitsForApproval, isTrue);
    expect(answer.shownName, 'قديم');
  });
}

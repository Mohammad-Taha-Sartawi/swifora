import 'package:flutter_test/flutter_test.dart';
import 'package:swifora/services/localization_service.dart';

// Deleted accounts are kept three months on the dashboard, then removed
// (owner decision 2026-12-04): the deletion request screen says so.
void main() {
  for (final key in [
    'delete_account_explain_driver',
    'delete_account_explain_customer',
  ]) {
    test('$key says the data is kept 3 months, then deleted', () {
      final arabic = AppLocalization.getForLanguage('ar', key);
      final english = AppLocalization.getForLanguage('en', key);

      expect(arabic, contains('تُحفظ بياناتك 3 أشهر بعد الحذف'));
      expect(arabic, contains('ثم تُحذف نهائياً'));
      expect(english, contains('kept for 3 months'));
      expect(english, contains('then deleted for good'));
    });
  }
}

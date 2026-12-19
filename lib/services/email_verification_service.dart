import 'package:dio/dio.dart';

import 'error_text.dart';
import 'mobile_api_client.dart';

/// What asking for a new confirmation email gave.
class EmailVerificationResult {
  /// A new email with a new link went out.
  final bool sent;

  /// The email was confirmed already: nothing to send.
  final bool alreadyVerified;

  /// Over a limit (once a minute, five a day): seconds to wait. 0 otherwise.
  final int retryAfterSeconds;

  /// What to tell the user when nothing was sent.
  final String error;

  const EmailVerificationResult({
    this.sent = false,
    this.alreadyVerified = false,
    this.retryAfterSeconds = 0,
    this.error = '',
  });
}

/// Confirming a new account's email (the server's
/// services/emailVerification.js): the link in the email confirms it; until
/// then the account may only browse. This asks for a new email and checks
/// whether the link was opened.
class EmailVerificationService {
  final Dio _dio;

  EmailVerificationService({Dio? dio}) : _dio = dio ?? MobileApiClient.create();

  /// A new link to the signed-in account's email.
  Future<EmailVerificationResult> resend(String token) => _ask(
    () => _dio.post(
      '/auth/email-verification/resend',
      options: Options(headers: {'Authorization': 'Bearer $token'}),
    ),
  );

  /// The same for a driver's or store's sign-up still under review (it
  /// cannot sign in yet, so it proves itself with its password).
  Future<EmailVerificationResult> resendPending({
    required String email,
    required String password,
    required String role,
  }) => _ask(
    () => _dio.post(
      '/auth/email-verification/resend-pending',
      data: {'email': email, 'password': password, 'role': role},
    ),
  );

  /// Whether the signed-in account still has to open the link (or, an old
  /// account, is still asked to); null when the server could not be asked.
  Future<bool?> stillPending(String token) async {
    try {
      final response = await _dio.get(
        '/auth/me',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final data = response.data;
      final user = data is Map ? data['user'] : null;
      if (user is! Map) return null;
      return user['emailVerificationPending'] == true ||
          user['emailConfirmationSuggested'] == true;
    } catch (_) {
      return null;
    }
  }

  Future<EmailVerificationResult> _ask(
    Future<Response<dynamic>> Function() send,
  ) async {
    try {
      final response = await send();
      final data = response.data;
      if (data is Map && data['alreadyVerified'] == true) {
        return const EmailVerificationResult(alreadyVerified: true);
      }
      return const EmailVerificationResult(sent: true);
    } on DioException catch (error) {
      final data = error.response?.data;
      final wait = data is Map ? data['retryAfterSeconds'] : null;
      return EmailVerificationResult(
        retryAfterSeconds: wait is num ? wait.ceil() : 0,
        error: ErrorText.forDio(error),
      );
    } catch (error) {
      return EmailVerificationResult(error: ErrorText.of(error));
    }
  }
}
